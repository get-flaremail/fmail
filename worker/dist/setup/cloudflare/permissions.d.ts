export declare const PERMISSIONS: {
    readonly zoneRead: {
        readonly label: "Zone Read";
        readonly group: "c8fed203ed3043cba015a93ad1616f1f";
    };
    readonly zoneSettings: {
        readonly label: "Zone Settings Write";
        readonly group: "3030687196b94b638145a3953da2b699";
    };
    readonly dns: {
        readonly label: "DNS Write";
        readonly group: "4755a26eedb94da69e1066d98aa820be";
    };
    readonly routingRules: {
        readonly label: "Email Routing Rules Write";
        readonly group: "79b3ec0d10ce4148a8f8bdc0cc5f97f2";
    };
    readonly routingAddresses: {
        readonly label: "Email Routing Addresses Write";
        readonly group: "e4589eb09e63436686cd64252a3aebeb";
    };
    readonly sending: {
        readonly label: "Email Sending Write";
        readonly group: "5df633d6b41c42bcaf5b4a62b9d14b64";
    };
    readonly workers: {
        readonly label: "Workers Scripts Write";
        readonly group: "e086da7e2179491d91ee5f35b3ca210a";
    };
    readonly r2: {
        readonly label: "Workers R2 Storage Write";
        readonly group: "bf7481a1826f439697cb59a20b22293e";
    };
    readonly analytics: {
        readonly label: "Account Analytics Read";
        readonly group: "b89a480218d04ceb98b4fe57ca29dc1f";
    };
    readonly billing: {
        readonly label: "Billing Read";
        readonly group: "7cf72faf220841aabcfdfab81c43c4f6";
    };
};
export type PermissionId = keyof typeof PERMISSIONS;
export declare const TOKEN_PAGE_URL: string;
export declare const DASHBOARD: {
    home: string;
    addDomain: (accountId: string) => string;
    domain: (accountId: string, domain: string) => string;
    dns: (accountId: string, domain: string) => string;
    emailRouting: (accountId: string, domain: string) => string;
    r2: (accountId: string) => string;
    tokens: (accountId: string) => string;
};
