import type { CloudLink } from './core';

const prefix = 'https://gpx.studio/cloud/v1/';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type PortableCloudLink = CloudLink & { project: string };
const marker = () =>
    /<(?:[\w.-]+:)?link\b[^>]*\bhref=(['"])(https:\/\/gpx\.studio\/cloud\/v1\/[^'"]+)\1[^>]*(?:\/>|>[\s\S]*?<\/(?:[\w.-]+:)?link\s*>)/g;

function valid(value: unknown): value is PortableCloudLink {
    if (!value || typeof value !== 'object') return false;
    const link = value as PortableCloudLink;
    if (
        ![link.ownerId, link.fileId, link.revisionId].every(
            (v) => typeof v === 'string' && uuid.test(v)
        )
    )
        return false;
    try {
        const url = new URL(link.project);
        return (
            (url.protocol === 'https:' ||
                (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) &&
            !url.username &&
            !url.password &&
            !url.search &&
            !url.hash &&
            url.pathname === '/'
        );
    } catch {
        return false;
    }
}

/** Identity is a GPX metadata link, which the engine preserves across edits and exports.
 * It is untrusted provenance, never an authorization credential or a download URL. */
export function readCloudIdentity(bytes: Uint8Array): PortableCloudLink | undefined {
    const xml = new TextDecoder().decode(bytes);
    const metadata = xml.match(
        /<(?:[\w.-]+:)?metadata\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?metadata\s*>/
    )?.[0];
    if (!metadata) return;
    const links = [...metadata.matchAll(marker())];
    if (links.length !== 1) return;
    try {
        const value: unknown = JSON.parse(decodeURIComponent(links[0][2].slice(prefix.length)));
        return valid(value) ? value : undefined;
    } catch {
        return;
    }
}

export function withCloudIdentity(
    bytes: Uint8Array<ArrayBuffer>,
    identity: PortableCloudLink
): Uint8Array<ArrayBuffer> {
    if (!valid(identity)) return bytes;
    let xml = new TextDecoder().decode(bytes).replace(marker(), '');
    const root = xml.match(/<((?:[\w.-]+:)?gpx)\b[^>]*>/);
    if (!root) return bytes;
    if (root[0].endsWith('/>')) xml = xml.replace(root[0], root[0].slice(0, -2) + `></${root[1]}>`);
    const tagPrefix = root[1].includes(':') ? root[1].split(':')[0] + ':' : '';
    const link = `<${tagPrefix}link href="${prefix}${encodeURIComponent(JSON.stringify(identity))}"><${tagPrefix}text>GPX Studio cloud identity</${tagPrefix}text></${tagPrefix}link>`;
    const metadata = xml.match(
        /<(?:[\w.-]+:)?metadata\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?metadata\s*>/
    );
    if (metadata) {
        const content = metadata[0];
        const offset = content.search(
            /<(?:[\w.-]+:)?(?:time|keywords|bounds|extensions)\b|<\/(?:[\w.-]+:)?metadata\s*>/
        );
        xml = xml.replace(content, content.slice(0, offset) + link + content.slice(offset));
    } else {
        // Empty metadata elements are replaced; otherwise metadata is the first GPX child.
        const empty = xml.match(/<(?:[\w.-]+:)?metadata\b[^>]*\/>/);
        const content = `<${tagPrefix}metadata>${link}</${tagPrefix}metadata>`;
        xml = empty
            ? xml.replace(empty[0], content)
            : xml.replace(/<((?:[\w.-]+:)?gpx)\b[^>]*>/, (match) => match + content);
    }
    return new TextEncoder().encode(xml);
}

export function withoutCloudIdentity(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(new TextDecoder().decode(bytes).replace(marker(), ''));
}
