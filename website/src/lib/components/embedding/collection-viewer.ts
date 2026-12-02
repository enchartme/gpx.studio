import {
    parseCollectionEmbedConfig,
    type CollectionEmbedConfig,
} from '$lib/data/collection-embed-config';
import { MAX_GPX_BYTES } from '../cloud/core';

export type PublishedTrack = {
    entry_id: string;
    revision_id: string;
    title: string;
    caption: string;
    byte_size: number;
    url: string;
};
export type PublishedCollection = {
    slug: string;
    title: string;
    description: string;
    tracks: PublishedTrack[];
    embed_config?: CollectionEmbedConfig;
};
export const MAX_COLLECTION_BYTES = 100 * 1024 * 1024;
export const MAX_COLLECTION_TRACKS = 200;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function collectionPath(slug: string): string {
    if (slug.length > 100 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))
        throw Error('Invalid collection address.');
    return `/api/collections/${slug}`;
}
async function responseError(response: Response): Promise<Error> {
    try {
        return Error((await response.json()).message || 'The collection could not be loaded.');
    } catch {
        return Error('The collection could not be loaded.');
    }
}
export async function publishedCollection(
    slug: string,
    fetcher: typeof fetch = fetch,
    signal?: AbortSignal
): Promise<PublishedCollection> {
    const response = await fetcher(collectionPath(slug), {
        signal,
        credentials: 'omit',
        cache: 'no-store',
    });
    if (!response.ok) throw await responseError(response);
    const data = await response.json();
    if (
        !data ||
        data.slug !== slug ||
        typeof data.title !== 'string' ||
        typeof data.description !== 'string' ||
        !Array.isArray(data.tracks)
    )
        throw Error('Invalid collection response.');
    if (data.tracks.length > MAX_COLLECTION_TRACKS)
        throw Error(`This viewer supports up to ${MAX_COLLECTION_TRACKS} tracks per collection.`);
    const ids = new Set<string>();
    let bytes = 0;
    for (const track of data.tracks) {
        if (
            !track ||
            !uuid.test(track.entry_id) ||
            !uuid.test(track.revision_id) ||
            ids.has(track.entry_id) ||
            typeof track.title !== 'string' ||
            typeof track.caption !== 'string' ||
            !Number.isSafeInteger(track.byte_size) ||
            track.byte_size < 1 ||
            track.byte_size > MAX_GPX_BYTES ||
            track.url !== `${collectionPath(slug)}/files/${track.entry_id}.gpx`
        )
            throw Error('Invalid collection track.');
        ids.add(track.entry_id);
        bytes += track.byte_size;
    }
    if (bytes > MAX_COLLECTION_BYTES)
        throw Error('This viewer supports up to 100 MiB of GPX data per collection.');
    return {
        ...data,
        embed_config: parseCollectionEmbedConfig(data.embed_config),
    } as PublishedCollection;
}
export async function importPublishedCollection(
    collection: PublishedCollection,
    importer: (bytes: Uint8Array<ArrayBuffer>, name: string) => Promise<string[]>,
    options: {
        fetcher?: typeof fetch;
        signal?: AbortSignal;
        progress?: (done: number, total: number) => void;
    } = {}
): Promise<{ id: string; track: PublishedTrack }[]> {
    const result: { id: string; track: PublishedTrack }[] = [];
    // Load one snapshot at a time: do not buffer an entire collection's GPX XML in memory.
    for (const track of collection.tracks) {
        options.signal?.throwIfAborted();
        const response = await (options.fetcher ?? fetch)(track.url, {
            signal: options.signal,
            credentials: 'omit',
            cache: 'no-store',
        });
        if (!response.ok) throw await responseError(response);
        const blob = await response.blob();
        if (blob.size !== track.byte_size || blob.size > MAX_GPX_BYTES)
            throw Error(
                `The snapshot for “${track.title}” is incomplete or has changed. Refresh the collection.`
            );
        options.signal?.throwIfAborted();
        const ids = await importer(new Uint8Array(await blob.arrayBuffer()), track.title);
        if (ids.length !== 1) throw Error(`“${track.title}” could not be opened as a GPX track.`);
        result.push({ id: ids[0], track });
        options.progress?.(result.length, collection.tracks.length);
    }
    return result;
}
