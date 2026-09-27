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
import {continentForCountry, geoIpFromHeaders} from "./shared/geoip";

// Exactly what the upstream nginx (geoip2 module) sends us.
const realHeaders = {
    "x-geoip2-asn": "1136",
    "x-geoip2-city": "Borne",
    "x-geoip2-city-country-code": "NL",
    "x-geoip2-city-country-name": "The Netherlands",
    "x-geoip2-latitude": "52.30570",
    "x-geoip2-longitude": "6.76620",
    "x-geoip2-org": "KPN B.V.",
    "x-geoip2-postal-code": "7623",
    "x-geoip2-region-code": "OV",
    "x-geoip2-region-name": "Overijssel",
    "x-geoip2-time-zone": "Europe/Amsterdam"
};

describe("geoip from proxy headers", () => {
    test("reads the real-world header set", () => {
        expect(geoIpFromHeaders(realHeaders)).toEqual({
            asn: "1136",
            org: "KPN B.V.",
            city: "Borne",
            countryCode: "NL",
            countryName: "The Netherlands",
            continentCode: "eu", // derived: nginx sends no continent header
            regionCode: "OV",
            regionName: "Overijssel",
            postalCode: "7623",
            latitude: "52.30570",
            longitude: "6.76620",
            timeZone: "Europe/Amsterdam"
        });
    });

    test("no headers at all means everything is undefined", () => {
        const geoIp = geoIpFromHeaders({});
        expect(geoIp.countryCode).toBeUndefined();
        expect(geoIp.continentCode).toBeUndefined();
        expect(geoIp.org).toBeUndefined();
    });

    test("empty and placeholder header values are treated as absent", () => {
        const geoIp = geoIpFromHeaders({"x-geoip2-city-country-code": "", "x-geoip2-org": "  ", "x-geoip2-city": "-"});
        expect(geoIp.countryCode).toBeUndefined();
        expect(geoIp.org).toBeUndefined();
        expect(geoIp.city).toBeUndefined();
    });

    test("an explicit continent header wins over the derived one", () => {
        expect(geoIpFromHeaders({
            "x-geoip2-city-country-code": "NL",
            "x-geoip2-continent-code": "XX"
        }).continentCode).toEqual("XX");
    });

    test("header values are trimmed, stripped of control chars and length-capped", () => {
        const geoIp = geoIpFromHeaders({
            "x-geoip2-org": " Evil\nCorp\r\n ",
            "x-geoip2-city": "x".repeat(300)
        });
        expect(geoIp.org).toEqual("EvilCorp");
        expect(geoIp.city).toEqual("x".repeat(100));
    });

    test("a repeated header uses the last value", () => {
        expect(geoIpFromHeaders({"x-geoip2-city-country-code": ["NL", "US"]}).countryCode).toEqual("US");
    });
});

describe("continent lookup", () => {
    test.each([["nl", "eu"], ["NL", "eu"], ["us", "na"], ["br", "sa"], ["jp", "as"], ["za", "af"], ["au", "oc"], ["aq", "an"]])
    ("%s is in %s", (country, continent) => {
        expect(continentForCountry(country)).toEqual(continent);
    });

    test.each(["zz", "", undefined])("has no continent for %s", (country) => {
        expect(continentForCountry(country)).toBeUndefined();
    });
});
