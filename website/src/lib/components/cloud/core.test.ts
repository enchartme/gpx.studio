import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    CloudError,
    CloudLinks,
    MAX_GPX_BYTES,
    openCloudFile,
    saveCloudDraft,
    type CloudGateway,
} from './core';

const owner = '00000000-0000-0000-0000-000000000001';
const file = '00000000-0000-0000-0000-000000000002';
const rev = '00000000-0000-0000-0000-000000000003';
const local = '00000000-0000-0000-0000-000000000004';
const next = '00000000-0000-0000-0000-000000000005';
const link = { ownerId: owner, fileId: file, revisionId: rev };
const draft = { localId: local, title: ' Test ', bytes: new TextEncoder().encode('<gpx/>') };
function fixture() {
    const calls: string[] = [];
    let user: string | null = owner;
    const gateway: CloudGateway = {
        userId: () => user,
        reserve: async (input) => {
            calls.push('reserve');
            assert.equal(input.title, 'Test');
            return {
                file_id: file,
                revision_id: next,
                bucket_id: 'gpx-files',
                object_path: 'path',
            };
        },
        upload: async () => {
            calls.push('upload');
        },
        complete: async () => {
            calls.push('complete');
        },
        discard: async () => {
            calls.push('discard');
        },
        file: async () => ({ id: file, title: 'Test', current_revision_id: rev, updated_at: '' }),
        revision: async () => ({ id: rev, object_path: 'path', byte_size: 6 }),
        download: async () => new Blob(['<gpx/>']),
    };
    return {
        gateway,
        calls,
        setUser: (id: string | null) => {
            user = id;
        },
        links: new CloudLinks('project'),
    };
}

describe('explicit cloud snapshots', () => {
    it('links only after reserve, upload and successful completion', async () => {
        const { gateway, calls, links } = fixture();
        gateway.upload = async () => {
            calls.push('upload');
            assert.equal(links.get(local), undefined);
        };
        await saveCloudDraft(gateway, links, draft);
        assert.deepEqual(calls, ['reserve', 'upload', 'complete']);
        assert.deepEqual(links.get(local), { ...link, revisionId: next });
    });
    it('passes the expected revision on a later save', async () => {
        const { gateway, links } = fixture();
        links.remember(local, link);
        gateway.reserve = async (input) => {
            assert.equal(input.fileId, file);
            assert.equal(input.expectedRevisionId, rev);
            throw new CloudError('Conflict', '40001');
        };
        await assert.rejects(saveCloudDraft(gateway, links, draft), /newer cloud revision/);
        assert.deepEqual(links.get(local), link);
    });
    it('never uploads a linked draft using a different account', async () => {
        const { gateway, links, calls, setUser } = fixture();
        links.remember(local, link);
        setUser(next);
        await assert.rejects(saveCloudDraft(gateway, links, draft), /another account/);
        assert.deepEqual(calls, []);
    });
    it('stops when the account changes mid-upload', async () => {
        const { gateway, links, calls, setUser } = fixture();
        gateway.upload = async () => {
            setUser(next);
        };
        await assert.rejects(saveCloudDraft(gateway, links, draft), /account changed/);
        assert.deepEqual(calls, ['reserve']);
        assert.equal(links.get(local), undefined);
    });
    it('cleans up a failed upload without changing the prior link', async () => {
        const { gateway, links, calls } = fixture();
        links.remember(local, link);
        gateway.upload = async () => {
            throw new Error('Upload failed');
        };
        await assert.rejects(saveCloudDraft(gateway, links, draft), /Upload failed/);
        assert.deepEqual(calls, ['reserve', 'discard']);
        assert.deepEqual(links.get(local), link);
    });
    it('retries the same revision after a lost completion response', async () => {
        const { gateway, links } = fixture();
        let attempts = 0;
        gateway.complete = async (id) => {
            assert.equal(id, next);
            if (++attempts === 1) throw new TypeError('Network failed');
        };
        await saveCloudDraft(gateway, links, draft);
        assert.equal(attempts, 2);
    });
    it('leaves an ambiguous completion intact rather than deleting a possibly committed save', async () => {
        const { gateway, links, calls } = fixture();
        gateway.complete = async () => {
            throw new TypeError('Network failed');
        };
        await assert.rejects(saveCloudDraft(gateway, links, draft), /Network failed/);
        assert.ok(!calls.includes('discard'));
        assert.equal(links.get(local), undefined);
    });
    it('rejects empty and oversized files before reserving', async () => {
        const { gateway, links, calls } = fixture();
        for (const size of [0, MAX_GPX_BYTES + 1])
            await assert.rejects(
                saveCloudDraft(gateway, links, { ...draft, bytes: new Uint8Array(size) }),
                /25 MiB/
            );
        assert.deepEqual(calls, []);
    });
    it('persists links per project and tolerates unavailable or malformed storage', () => {
        const data = new Map<string, string>();
        const storage = {
            getItem: (key: string) => data.get(key) ?? null,
            setItem: (key: string, value: string) => {
                data.set(key, value);
            },
        };
        assert.equal(new CloudLinks('a', storage).remember(local, link), true);
        assert.deepEqual(new CloudLinks('a', storage).get(local), link);
        assert.equal(new CloudLinks('b', storage).get(local), undefined);
        storage.setItem('gpxstudio:cloud-links:v1:b', 'invalid');
        assert.equal(new CloudLinks('b', storage).get(local), undefined);
        const unavailable = new CloudLinks('a', {
            getItem() {
                throw Error();
            },
            setItem() {
                throw Error();
            },
        });
        assert.equal(unavailable.remember(local, link), false);
        assert.deepEqual(unavailable.get(local), link);
    });
});

describe('open saved tracks', () => {
    it('imports a new local copy and remembers exactly the downloaded revision', async () => {
        const { gateway, links } = fixture();
        links.remember(local, { ...link, revisionId: next });
        await openCloudFile(gateway, links, file, async (bytes, title) => {
            assert.equal(new TextDecoder().decode(bytes), '<gpx/>');
            assert.equal(title, 'Test');
            return [next];
        });
        assert.deepEqual(links.get(next), link);
        assert.equal(links.get(local)?.revisionId, next);
    });
    it('does not bind a malformed import', async () => {
        const { gateway, links } = fixture();
        await assert.rejects(
            openCloudFile(gateway, links, file, async () => []),
            /could not be opened/
        );
        assert.equal(links.get(local), undefined);
    });
    it('blocks import if the account changes while downloading', async () => {
        const { gateway, links, setUser } = fixture();
        gateway.download = async () => {
            setUser(next);
            return new Blob(['<gpx/>']);
        };
        await assert.rejects(
            openCloudFile(gateway, links, file, async () => {
                assert.fail('must not import');
            }),
            /account changed/
        );
    });
});
