import type { SetupHost } from './host.ts'

export const APP_NAME = 'FlareMail'

export const RULE_NAME = `${APP_NAME} app`

const DOMAIN_LENGTH = 30
const RANDOM_LENGTH = 10
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const FAIR_BYTES = Math.floor(256 / ALPHABET.length) * ALPHABET.length

const NOT_NAME = /[^a-z0-9-]/gu
const DASHES = /-+/gu
const EDGE_DASH = /^-|-$/gu

function domainPart(domain: string) {
    return domain
        .toLowerCase()
        .replaceAll('.', '-')
        .replace(NOT_NAME, '')
        .replace(DASHES, '-')
        .replace(EDGE_DASH, '')
        .slice(0, DOMAIN_LENGTH)
        .replace(EDGE_DASH, '')
}

function randomPart(host: Pick<SetupHost, 'randomBytes'>) {
    let text = ''
    while (text.length < RANDOM_LENGTH) {
        for (const byte of host.randomBytes(RANDOM_LENGTH)) {
            if (byte < FAIR_BYTES && text.length < RANDOM_LENGTH) {
                text += ALPHABET[byte % ALPHABET.length]
            }
        }
    }
    return text
}

export const mailboxName = (host: Pick<SetupHost, 'randomBytes'>, domain: string) =>
    ['fmail', domainPart(domain), randomPart(host)].filter((part) => part !== '').join('-')
