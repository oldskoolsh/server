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

import {OldSkoolBase} from "./base";
import {Express} from "express";
import {RepoResolver} from "../repo/resolver";
import {RenderingContext} from "../repo/context";
import {ALLOWED_COMMITISH, ALLOWED_OWNER, ALLOWED_REPO, isTrustedProxy} from "./security";
import {geoIpFromHeaders, GeoIpInfo, UNKNOWN_GEOIP} from "../shared/geoip";

const debug = false;
const logClientData = false;

// The params are literals, not wildcards: these routes match the one repo we serve and
// nothing else, so no bot path can ever reach a handler. See also securityGate in security.ts.
const ORC = `/:owner(${ALLOWED_OWNER})/:repo(${ALLOWED_REPO})/:commitish(${ALLOWED_COMMITISH})`;

export abstract class OldSkoolMiddleware extends OldSkoolBase {
    protected uriOwnerRepoCommitish: string = ORC;
    protected uriOwnerRepoCommitishRecipes: string = `${ORC}/:recipes`;
    protected uriNoCloudWithParams: string = `${ORC}/:recipes/params/:defaults/dsnocloud`;
    protected uriNoCloudWithoutParams: string = `${ORC}/:recipes/dsnocloud`;

    addEntranceMiddleware(app: Express) {

        // common middleware for all do-something URLs.
        this.middleware(
            [`${this.uriOwnerRepoCommitish}`],
            async (req) => {

                // Fake, should come from :owner/:repo/:commitish
                // Everything under this path is assumed to be public. No secrets should live here
                const resolver = new RepoResolver(process.env.ROOT_BASEPATH ?? "/Users/rpardini/projects/oldskool",
                    process.env.ROOT_DIR ?? "oldskool-rpardini");
                await resolver.rootResolve();
                req.oldSkoolResolver = resolver;

                const baseUrl = `${req.secure ? "https://" : "http://"}${req.headers['host']}/`

                //console.dir(req.headers);

                // The X-geoip2-* headers are only meaningful if our own proxy put them there.
                const geoIp: GeoIpInfo = isTrustedProxy(req.socket.remoteAddress)
                    ? geoIpFromHeaders(req.headers)
                    : UNKNOWN_GEOIP;

                req.oldSkoolContext = new RenderingContext(baseUrl, this.tedisPool, geoIp, resolver);
                req.oldSkoolContext.userAgentStr = req.headers['user-agent'];
                req.oldSkoolContext.clientIP = req.ip;
                req.oldSkoolContext.paramsQS = this.readParamsQS(req);
                req.oldSkoolContext.moduleUrl = `${req.oldSkoolContext.baseUrl}${req.params.owner}/${req.params.repo}/${req.params.commitish}`;
            });

        // first the special case /bash; it does not have recipes; mark as such for the next mw
        this.middleware(
            [
                `${this.uriNoCloudWithParams}/_/:path(*)`,
                `${this.uriOwnerRepoCommitish}/_/:path(*)`
            ],
            async (req) => {
                // Mark as asset render path, so the next handler does not try to resolve recipes.
                (debug) && console.warn("Common middleware (Script/JS, with PARAMS)!");
                req.oldSkoolContext.assetRender = true;
                req.oldSkoolContext.assetRenderPath = req.params.path;
            })


        // read and expand recipes from the path.
        this.middleware(
            [`${this.uriOwnerRepoCommitishRecipes}`],
            async (req) => {
                if (req.oldSkoolContext.assetRender) {
                    return;
                }
                req.oldSkoolContext.initialRecipes = req.params.recipes.split(",");
                req.oldSkoolContext.recipesUrl = req.oldSkoolContext.moduleUrl + "/" + req.params.recipes;
                req.oldSkoolContext.recipesUrlNoParams = req.oldSkoolContext.recipesUrl;
            })

        this.middleware(
            [`${this.uriNoCloudWithParams}`],
            async (req, res) => {
                (debug) && console.warn("Common middleware + NOCLOUD WITH PARAMS!");
                let {paramStr, keyValueMap} = this.readParamKV(req);
                req.oldSkoolContext.paramKV = keyValueMap;
                req.oldSkoolContext.recipesUrl = `${req.oldSkoolContext.recipesUrl}/params/${paramStr}/dsnocloud`;
                if (logClientData) {
                    // just logging, async
                    req.oldSkoolContext.logClientData().then();
                }
            })

        this.middleware(
            [`${this.uriNoCloudWithoutParams}`], async (req, res) => {
                (debug) && console.warn("Common middleware + NOCLOUD WITHOUT PARAMS");
                // set the recipes URL so it keeps on passing the params.
                req.oldSkoolContext.recipesUrl = `${req.oldSkoolContext.recipesUrl}/dsnocloud`;
            })

    }

    addExitMiddleware(app: Express) {
        this.middleware(
            [`${this.uriOwnerRepoCommitish}`], async (req, res) => {
                (debug) && console.warn("Common middleware ORC END!");

                if (logClientData) {
                    req.oldSkoolContext.logClientData().then(value => {
                        if (value) console.warn(`De-initted: ${value}`);
                    }).catch(reason => {
                        console.error("Error during deinit", reason);
                    });
                }

            })
    }

}
