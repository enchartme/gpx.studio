import { MAX_GPX_BYTES } from './core';
import type { CollectionEntry } from './collections';

type Snapshot = Pick<CollectionEntry, 'title' | 'byte_size' | 'object_path'>;

/** Import pinned snapshots as independent local copies, one download at a time. */
export async function openCollectionEntries(
    entries: readonly Snapshot[],
    options: {
        download: (path: string) => Promise<Blob>;
        importFile: (bytes: Uint8Array<ArrayBuffer>, title: string) => Promise<string[]>;
        check: () => void;
        progress?: (done: number, total: number) => void;
    }
): Promise<string[]> {
    options.check();
    for (const entry of entries)
        if (
            !Number.isSafeInteger(entry.byte_size) ||
            entry.byte_size < 1 ||
            entry.byte_size > MAX_GPX_BYTES
        )
            throw Error(`The snapshot for “${entry.title}” is empty or too large.`);
    const ids: string[] = [];
    options.progress?.(0, entries.length);
    try {
        for (const entry of entries) {
            options.check();
            const blob = await options.download(entry.object_path);
            options.check();
            if (blob.size !== entry.byte_size)
                throw Error(
                    `The snapshot for “${entry.title}” is incomplete or has changed. Refresh the collection.`
                );
            const bytes = new Uint8Array(await blob.arrayBuffer());
            options.check();
            const imported = await options.importFile(bytes, entry.title);
            ids.push(...imported);
            options.check();
            if (imported.length !== 1)
                throw Error(`“${entry.title}” could not be opened as a GPX file.`);
            options.progress?.(ids.length, entries.length);
        }
    } catch (reason) {
        const message =
            reason instanceof Error ? reason.message : 'The collection could not be opened.';
        throw Error(
            `${message} Opened ${ids.length} of ${entries.length} files; existing drafts and any opened copies have been kept.`
        );
    }
    return ids;
}
