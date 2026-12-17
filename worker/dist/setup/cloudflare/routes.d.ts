export declare const PARAMS: {
    readonly account: "[0-9a-f]{32}";
    readonly zone: "[0-9a-f]{32}";
    readonly worker: "[\\w-]{1,63}";
    readonly bucket: "fmail-(?:[a-z0-9-]{1,30}-)?[a-z0-9]{10}|cloudflare-mail(?:-\\d+)?";
    readonly id: "[\\w-]+";
    readonly key: "[^/?#]+";
};
type ParamsIn<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}` ? Name | ParamsIn<Rest> : Path extends `${string}:${infer Name}` ? Name : never;
export declare const ROUTES: {
    readonly listAccounts: "GET /accounts";
    readonly listSubscriptions: "GET /accounts/:account/subscriptions";
    readonly listZones: "GET /zones";
    readonly listDnsRecords: "GET /zones/:zone/dns_records";
    readonly createDnsRecord: "POST /zones/:zone/dns_records";
    readonly deleteDnsRecord: "DELETE /zones/:zone/dns_records/:id";
    readonly createBucket: "POST /accounts/:account/r2/buckets";
    readonly getBucket: "GET /accounts/:account/r2/buckets/:bucket";
    readonly deleteBucket: "DELETE /accounts/:account/r2/buckets/:bucket";
    readonly listBucketObjects: "GET /accounts/:account/r2/buckets/:bucket/objects";
    readonly deleteBucketObject: "DELETE /accounts/:account/r2/buckets/:bucket/objects/:key";
    readonly getWorkersSubdomain: "GET /accounts/:account/workers/subdomain";
    readonly createWorkersSubdomain: "PUT /accounts/:account/workers/subdomain";
    readonly listWorkers: "GET /accounts/:account/workers/scripts";
    readonly getWorkerSettings: "GET /accounts/:account/workers/scripts/:worker/settings";
    readonly listWorkerSecrets: "GET /accounts/:account/workers/scripts/:worker/secrets";
    readonly putWorkerSecret: "PUT /accounts/:account/workers/scripts/:worker/secrets";
    readonly getWorkerUrl: "GET /accounts/:account/workers/scripts/:worker/subdomain";
    readonly enableWorkerUrl: "POST /accounts/:account/workers/scripts/:worker/subdomain";
    readonly deleteWorker: "DELETE /accounts/:account/workers/scripts/:worker";
    readonly startFileUpload: "POST /accounts/:account/workers/scripts/:worker/assets-upload-session";
    readonly getEmailRouting: "GET /zones/:zone/email/routing";
    readonly getRoutingDns: "GET /zones/:zone/email/routing/dns";
    readonly enableEmailRouting: "POST /zones/:zone/email/routing/dns";
    readonly listRoutingRules: "GET /zones/:zone/email/routing/rules";
    readonly createRoutingRule: "POST /zones/:zone/email/routing/rules";
    readonly getRoutingRule: "GET /zones/:zone/email/routing/rules/:id";
    readonly updateRoutingRule: "PUT /zones/:zone/email/routing/rules/:id";
    readonly deleteRoutingRule: "DELETE /zones/:zone/email/routing/rules/:id";
    readonly listDestinations: "GET /accounts/:account/email/routing/addresses";
    readonly createDestination: "POST /accounts/:account/email/routing/addresses";
    readonly deleteDestination: "DELETE /accounts/:account/email/routing/addresses/:id";
    readonly listSendingDomains: "GET /zones/:zone/email/sending/subdomains";
    readonly onboardSendingDomain: "POST /zones/:zone/email/sending/subdomains";
    readonly removeSendingDomain: "DELETE /zones/:zone/email/sending/subdomains/:id";
    readonly getSendingDns: "GET /zones/:zone/email/sending/subdomains/:id/dns";
    readonly getSendingLimits: "GET /accounts/:account/email/sending/limits";
    readonly graphql: "POST /graphql";
};
export type RouteName = keyof typeof ROUTES;
export type RouteParams<Name extends RouteName> = {
    [Param in ParamsIn<(typeof ROUTES)[Name]>]: string;
};
export declare function requestOf<Name extends RouteName>(name: Name, params: RouteParams<Name>): {
    method: string;
    path: string;
};
export declare function routeOf(method: string, path: string): {
    name: "listAccounts" | "listSubscriptions" | "listZones" | "listDnsRecords" | "createDnsRecord" | "deleteDnsRecord" | "createBucket" | "getBucket" | "deleteBucket" | "listBucketObjects" | "deleteBucketObject" | "getWorkersSubdomain" | "createWorkersSubdomain" | "listWorkers" | "getWorkerSettings" | "listWorkerSecrets" | "putWorkerSecret" | "getWorkerUrl" | "enableWorkerUrl" | "deleteWorker" | "startFileUpload" | "getEmailRouting" | "getRoutingDns" | "enableEmailRouting" | "listRoutingRules" | "createRoutingRule" | "getRoutingRule" | "updateRoutingRule" | "deleteRoutingRule" | "listDestinations" | "createDestination" | "deleteDestination" | "listSendingDomains" | "onboardSendingDomain" | "removeSendingDomain" | "getSendingDns" | "getSendingLimits" | "graphql";
    params: {
        [key: string]: string;
    };
} | null;
export {};
