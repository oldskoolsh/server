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

import {describe, expect, test} from '@jest/globals';
import {isAllowedIp, isAllowedPath, isTrustedProxy} from "./express/security";

describe("source IP allowlist", () => {
    test.each([
        "127.0.0.1",
        "::1",
        "::ffff:192.168.1.5", // IPv4-mapped IPv6, as seen on dual-stack sockets
        "192.168.66.10",
        "10.1.2.3",
        "172.20.0.1",
        "169.254.1.1",
        "100.118.142.72", // tailnet
        "fd00::1",
        "fe80::1",
    ])("allows %s", (ip) => {
        expect(isAllowedIp(ip)).toBe(true);
    });

    test.each([
        "8.8.8.8",
        "1.1.1.1",
        "2606:4700::1",
        "172.32.0.1", // just outside 172.16/12
        "100.128.0.1", // just outside the CGNAT range
        "192.167.255.255",
        "not-an-ip",
        "",
    ])("bogs %s", (ip) => {
        expect(isAllowedIp(ip)).toBe(false);
    });

    test("bogs a missing IP", () => {
        expect(isAllowedIp(undefined)).toBe(false);
    });
});

describe("path allowlist", () => {
    test.each([
        "/rpardini/oldskool-rpardini/master",
        "/rpardini/oldskool-rpardini/master/k8s",
        "/rpardini/oldskool-rpardini/master/k8s/launchers",
        "/rpardini/oldskool-rpardini/master/k8s/params/a=b/dsnocloud/user-data",
        "/rpardini/oldskool-rpardini/master/_/some/asset.sh",
        "/schema",
        "/metrics",
    ])("allows %s", (path) => {
        expect(isAllowedPath(path)).toBe(true);
    });

    test.each([
        "/",
        "/wp-login.php",
        "/.env",
        "/rpardini",
        "/rpardini/oldskool-rpardini",
        "/rpardini/oldskool-rpardini/main", // wrong commitish
        "/rpardini/oldskool-rpardini/HEAD",
        "/rpardini/other-repo/master", // wrong repo
        "/someone/oldskool-rpardini/master", // wrong owner
        "/RPARDINI/oldskool-rpardini/master", // case matters
        "/rpardini/oldskool-rpardini/master2",
        "/%ZZ/oldskool-rpardini/master", // malformed percent-escape
        "/schema/../metrics",
        "/metrics/",
    ])("bogs %s", (path) => {
        expect(isAllowedPath(path)).toBe(false);
    });

    test("allows the percent-encoded form of the allowed triple", () => {
        expect(isAllowedPath("/rpardini/oldskool%2Drpardini/master")).toBe(true);
    });
});

describe("trusted proxy", () => {
    // The LAN proxy, and the tailnet the k8s ingress reaches us over.
    test.each(["192.168.66.1", "192.168.66.254", "::ffff:192.168.66.10", "100.64.28.69"])("trusts %s", (ip) => {
        expect(isTrustedProxy(ip)).toBe(true);
    });

    // Being allowed to ask is not the same as being believed about X-Forwarded-For / X-geoip2-*.
    test.each(["127.0.0.1", "::1", "192.168.67.1", "10.0.0.1", "8.8.8.8", "nonsense", ""])
    ("does not trust %s", (ip) => {
        expect(isTrustedProxy(ip)).toBe(false);
    });

    test("does not trust a missing IP", () => {
        expect(isTrustedProxy(undefined)).toBe(false);
    });
});
