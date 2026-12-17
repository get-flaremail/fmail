import type { SetupHost } from './host.ts';
export declare const APP_NAME = "FlareMail";
export declare const RULE_NAME = "FlareMail app";
export declare const mailboxName: (host: Pick<SetupHost, "randomBytes">, domain: string) => string;
