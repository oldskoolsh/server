/*
 * Copyright 2020-2021 Ricardo Pardini
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// This server is sometimes exposed to the internet, where malicious bots find it.
// Everything they could possibly ask for is in here: the only repo we serve, the only
// sources we serve it to, and the tarpit ("bog") that answers everyone else.

import {NextFunction, Request, Response} from "express";
import ipaddr from "ipaddr.js";
import logger from "../shared/Logger";

// The one and only owner/repo/commitish this server serves. Every route is built from these.
export const ALLOWED_OWNER = "rpardini";
export const ALLOWED_REPO = "oldskool-rpardini";
export const ALLOWED_COMMITISH = "master";

// Legitimate paths that carry no owner/repo/commitish.
export const ALLOWED_BARE_PATHS: string[] = ["/schema", "/metrics"];

// Only this proxy may set X-Forwarded-For; from anywhere else req.ip is the socket
// address, so the source-IP allowlist below cannot be spoofed by a header.
// Local LAN and tailscale (k8s -> tailscale -> this mac)
export const TRUSTED_PROXIES: string[] = ["192.168.66.0/24", "100.64.0.0/10"];

// "Local LAN": loopback, RFC1918, link-local, Tailscale CGNAT, IPv6 loopback/ULA/link-local.
const LOCAL_CIDRS: string[] = [
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10",
    "::1/128", "fc00::/7", "fe80::/10"
];

// Pre-approved external IPs/CIDRs. ADD YOUR CLOUD VMs HERE: while this is empty, only
// LAN/tailnet clients can fetch cloud-init from this server.
export const APPROVED_EXTERNAL_CIDRS: string[] = [
    "2a02:a466:4d7a::/48", "195.240.102.13/32", // Kraton thuis KPN,
    "2603:c025:4000:93ff:e234:f74a:2025:4f1/128", "134.65.27.92/32", // Yttrium
    "193.123.111.242/32", // Uranium
    "2603:c025:4001:f7ca:cafe:babe:b00b:dead/128", "134.65.245.105/32", // Strontium
    "152.70.55.43/32", // Obsidian
    "158.101.207.63/32", // Steel

    "2804:7f0:6982::/48", // Maresias TEMP @TODO changes
    "2603:c022:c00c:9900:0:46e0:d96b:61ef/128", // Obsidian via ipv6
    "2603:c022:c001:7800:0:a85c:8bfb:707/128", // Steel via ipv6
];

export const BOG_DELAY_MS = 30_000;   // how long a bogged client is held before the bare 404
export const BOG_JITTER_MS = 5_000;   // random extra hold, so the delay is not a fingerprint
export const BOG_MAX_CONCURRENT = 64; // above this many held requests, answer immediately instead

type ParsedCIDR = [ipaddr.IPv4 | ipaddr.IPv6, number];

function parseCIDRs(cidrs: string[]): ParsedCIDR[] {
    const parsed: ParsedCIDR[] = [];
    for (const cidr of cidrs) {
        try {
            parsed.push(ipaddr.parseCIDR(cidr));
        } catch (e) {
            logger.err(`Ignoring invalid CIDR in allowlist: ${cidr}`);
        }
    }
    return parsed;
}

// Parsed once, at startup.
const allowedCIDRs: ParsedCIDR[] = parseCIDRs(LOCAL_CIDRS.concat(APPROVED_EXTERNAL_CIDRS));
const trustedProxyCIDRs: ParsedCIDR[] = parseCIDRs(TRUSTED_PROXIES);

function matchesAnyCIDR(ip: string | undefined, cidrs: ParsedCIDR[]): boolean {
    if (!ip) return false;
    let addr: ipaddr.IPv4 | ipaddr.IPv6;
    try {
        // process() unwraps IPv4-mapped IPv6 (::ffff:1.2.3.4) into plain IPv4.
        addr = ipaddr.process(ip);
    } catch (e) {
        return false;
    }
    return cidrs.some(([range, bits]) => {
        if (range.kind() !== addr.kind()) return false; // ipaddr throws when kinds differ
        return (addr.kind() === "ipv4")
            ? (addr as ipaddr.IPv4).match(range as ipaddr.IPv4, bits)
            : (addr as ipaddr.IPv6).match(range as ipaddr.IPv6, bits);
    });
}

export function isAllowedIp(ip: string | undefined): boolean {
    return matchesAnyCIDR(ip, allowedCIDRs);
}

// Is this the actual socket peer one of our own proxies? Only then do we believe the
// headers it adds (X-Forwarded-For, X-geoip2-*); anyone can make those up.
export function isTrustedProxy(ip: string | undefined): boolean {
    return matchesAnyCIDR(ip, trustedProxyCIDRs);
}

export function isAllowedPath(pathname: string): boolean {
    if (ALLOWED_BARE_PATHS.includes(pathname)) return true;

    const segments = pathname.split("/"); // "/a/b/c" -> ["", "a", "b", "c"]
    if (segments.length < 4) return false;

    let owner: string, repo: string, commitish: string;
    try {
        [owner, repo, commitish] = [decodeURIComponent(segments[1]), decodeURIComponent(segments[2]), decodeURIComponent(segments[3])];
    } catch (e) {
        return false; // malformed percent-escape; a bog is exactly what that deserves
    }

    return owner === ALLOWED_OWNER && repo === ALLOWED_REPO && commitish === ALLOWED_COMMITISH;
}

let bogsInFlight = 0;

// The response every unwelcome request gets: 404, no body, no headers that say anything.
function answerBare404(res: Response) {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(404, {"content-length": "0", "connection": "close"});
    res.end();
}

// Slow the bots down: hold the request for a long while, then answer with nothing at all.
// The reason is logged for us; the client learns nothing. Never calls next().
export function bog(req: Request, res: Response, reason: string): void {
    logger.warn(`Bogged (${reason}): ip=${req.ip} ${req.method} ${req.originalUrl} ua=${req.headers["user-agent"] ?? "-"}`);

    if (bogsInFlight >= BOG_MAX_CONCURRENT) {
        // Too many held sockets already; don't let the bots tarpit us instead.
        answerBare404(res);
        return;
    }

    bogsInFlight++;
    let timer: NodeJS.Timeout;
    let released = false;
    const release = () => {
        if (released) return;
        released = true;
        bogsInFlight--;
        clearTimeout(timer);
    };

    timer = setTimeout(() => {
        release();
        answerBare404(res);
    }, BOG_DELAY_MS + Math.floor(Math.random() * BOG_JITTER_MS));

    // Client hung up mid-hold: drop the timer and free the slot.
    res.on("close", release);
}

// The gate. Registered before anything expensive, so rejected requests cost us nothing.
export function securityGate(req: Request, res: Response, next: NextFunction): void {
    if (!isAllowedIp(req.ip)) {
        bog(req, res, "source IP not allowed");
        return;
    }
    if (!isAllowedPath(req.path)) {
        bog(req, res, "path is not the allowed owner/repo/commitish");
        return;
    }
    next();
}

// Terminal handler: an allowed client asking for a path no route serves.
// Answered at once, never bogged: past the gate these are our own machines, and they
// legitimately probe for optional files (cloud-init NoCloud asks for "network-config",
// and retries a slow answer over and over, stalling the boot by minutes).
export function notFound(req: Request, res: Response): void {
    // handle() calls next() after writing, so successfully served requests land here too.
    if (res.headersSent || res.writableEnded) return;
    logger.info(`Not found: ip=${req.ip} ${req.method} ${req.originalUrl} ua=${req.headers["user-agent"] ?? "-"}`);
    answerBare404(res);
}
