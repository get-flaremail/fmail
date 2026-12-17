import { mailClient } from "./mail.js";
export function contextOf(host, waiting = () => undefined) {
    const mail = mailClient(host.userAgent);
    return {
        host,
        cf: host.cloudflare,
        mail: { ...mail, health: host.health ?? mail.health },
        waiting,
    };
}
const BASE64_PADDING = /[=]+$/u;
export function randomToken(host, byteLength = 32) {
    return btoa(String.fromCharCode(...host.randomBytes(byteLength)))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(BASE64_PADDING, '');
}
export const workerUrlOf = (host, worker) => host.workerUrl?.(worker) ?? `https://${worker.name}.${worker.subdomain}.workers.dev`;
