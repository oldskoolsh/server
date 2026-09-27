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

// GeoIP info comes from the upstream reverse proxy (nginx with the geoip2 module), which
// sends it as X-geoip2-* request headers. We used to open MaxMind .mmdb files locally;
// we don't, anymore -- no databases to ship, keep updated, or look up per request.

import {IncomingHttpHeaders} from "http";

export interface GeoIpInfo {
    asn?: string;           // X-geoip2-asn, e.g. "1136"
    org?: string;           // X-geoip2-org, e.g. "KPN B.V."
    city?: string;          // X-geoip2-city, e.g. "Borne"
    countryCode?: string;   // X-geoip2-city-country-code, e.g. "NL"
    countryName?: string;   // X-geoip2-city-country-name, e.g. "The Netherlands"
    continentCode?: string; // X-geoip2-continent-code if the proxy sends it, else derived from countryCode
    regionCode?: string;    // X-geoip2-region-code, e.g. "OV"
    regionName?: string;    // X-geoip2-region-name, e.g. "Overijssel"
    postalCode?: string;    // X-geoip2-postal-code, e.g. "7623"
    latitude?: string;      // X-geoip2-latitude, e.g. "52.30570"
    longitude?: string;     // X-geoip2-longitude, e.g. "6.76620"
    timeZone?: string;      // X-geoip2-time-zone, e.g. "Europe/Amsterdam"
}

// What we know about a client whose request did not come with (trustworthy) geoip headers.
export const UNKNOWN_GEOIP: GeoIpInfo = {};

// ISO 3166-1 alpha-2 -> continent, best-effort; only used when the proxy sends no
// X-geoip2-continent-code (nginx's geoip2 module can send one: $geoip2_continent_code).
const COUNTRIES_BY_CONTINENT: { [continent: string]: string } = {
    af: "ao bf bi bj bw cd cf cg ci cm cv dj dz eg eh er et ga gh gm gn gq gw ke km lr ls ly ma mg ml mr mu mw mz na ne ng re rw sc sd sh sl sn so ss st sz td tg tn tz ug yt za zm zw",
    an: "aq bv gs hm tf",
    as: "ae af am az bd bh bn bt cc cn cx cy ge hk id il in io iq ir jo jp kg kh kp kr kw kz la lb lk mm mn mo mv my np om ph pk ps qa sa sg sy th tj tm tl tr tw uz vn ye",
    eu: "ad al at ax ba be bg by ch cz de dk ee es fi fo fr gb gg gi gr hr hu ie im is it je li lt lu lv mc md me mk mt nl no pl pt ro rs ru se si sj sk sm ua va xk",
    na: "ag ai aw bb bl bm bq bs bz ca cr cu cw dm do gd gl gp gt hn ht jm kn ky lc mf mq ms mx ni pa pm pr sv sx tc tt us vc vg vi",
    oc: "as au ck fj fm gu ki mh mp nc nf nr nu nz pf pg pn pw sb tk to tv um vu wf ws",
    sa: "ar bo br cl co ec fk gf gy pe py sr uy ve"
};

const CONTINENT_BY_COUNTRY: Map<string, string> = new Map<string, string>();
for (const continent of Object.keys(COUNTRIES_BY_CONTINENT)) {
    for (const country of COUNTRIES_BY_CONTINENT[continent].split(" ")) {
        CONTINENT_BY_COUNTRY.set(country, continent);
    }
}

export function continentForCountry(countryCode: string | undefined): string | undefined {
    if (!countryCode) return undefined;
    return CONTINENT_BY_COUNTRY.get(countryCode.toLowerCase());
}

// Headers are strings from the outside world; they end up in rendered scripts and YAML,
// so keep them short, single-line and printable. Empty/missing becomes undefined.
function cleanHeader(value: string | string[] | undefined): string | undefined {
    if (value === undefined) return undefined;
    let str: string = (value instanceof Array) ? (value[value.length - 1] ?? "") : value;
    str = str.replace(/[^\x20-\x7E]/g, "").trim().slice(0, 100).trim();
    if (str === "" || str === "-") return undefined;
    return str;
}

export function geoIpFromHeaders(headers: IncomingHttpHeaders): GeoIpInfo {
    const countryCode = cleanHeader(headers["x-geoip2-city-country-code"]);
    return {
        asn: cleanHeader(headers["x-geoip2-asn"]),
        org: cleanHeader(headers["x-geoip2-org"]),
        city: cleanHeader(headers["x-geoip2-city"]),
        countryCode: countryCode,
        countryName: cleanHeader(headers["x-geoip2-city-country-name"]),
        continentCode: cleanHeader(headers["x-geoip2-continent-code"]) ?? continentForCountry(countryCode),
        regionCode: cleanHeader(headers["x-geoip2-region-code"]),
        regionName: cleanHeader(headers["x-geoip2-region-name"]),
        postalCode: cleanHeader(headers["x-geoip2-postal-code"]),
        latitude: cleanHeader(headers["x-geoip2-latitude"]),
        longitude: cleanHeader(headers["x-geoip2-longitude"]),
        timeZone: cleanHeader(headers["x-geoip2-time-zone"])
    };
}
