import assert from 'node:assert/strict';
import { it } from 'node:test';
import { openCollectionEntries } from './open-collection';
import { MAX_GPX_BYTES } from './core';

const entries = [
    { title: 'First', object_path: 'owner/file/pinned.gpx', byte_size: 3 },
    { title: 'Second', object_path: 'owner/other/pending.gpx', byte_size: 3 },
];

it('opens every supplied pinned snapshot sequentially and reports progress', async () => {
    const events: string[] = [];
    const progress: number[] = [];
    const ids = await openCollectionEntries(entries, {
        check() {},
        async download(path) {
            events.push(path);
            return new Blob(['gpx']);
        },
        async importFile(bytes, title) {
            assert.equal(bytes.length, 3);
            events.push(title);
            return [title];
        },
        progress(done) {
            progress.push(done);
        },
    });
    assert.deepEqual(ids, ['First', 'Second']);
    assert.deepEqual(events, [entries[0].object_path, 'First', entries[1].object_path, 'Second']);
    assert.deepEqual(progress, [0, 1, 2]);
});

it('stops before importing bytes when the account changes during a download', async () => {
    let changed = false;
    let imported = false;
    await assert.rejects(
        openCollectionEntries(entries, {
            check() {
                if (changed) throw Error('Account changed');
            },
            async download() {
                changed = true;
                return new Blob(['gpx']);
            },
            async importFile() {
                imported = true;
                return ['copy'];
            },
        }),
        /Account changed.*Opened 0 of 2/
    );
    assert.equal(imported, false);
});

it('reports partial imports on failure without discarding earlier local copies', async () => {
    const imported: string[] = [];
    await assert.rejects(
        openCollectionEntries(entries, {
            check() {},
            async download(path) {
                return new Blob([path === entries[0].object_path ? 'gpx' : 'short']);
            },
            async importFile(_bytes, title) {
                imported.push(title);
                return [title];
            },
        }),
        /incomplete.*Opened 1 of 2/
    );
    assert.deepEqual(imported, ['First']);
});

it('validates sizes before downloading and reports an invalid GPX import', async () => {
    const options = {
        check() {},
        async download() {
            return new Blob(['gpx']);
        },
        async importFile() {
            return [];
        },
    };
    await assert.rejects(
        openCollectionEntries([{ ...entries[0], byte_size: MAX_GPX_BYTES + 1 }], options),
        /too large/
    );
    await assert.rejects(
        openCollectionEntries(entries, options),
        /could not be opened.*Opened 0 of 2/
    );
});
