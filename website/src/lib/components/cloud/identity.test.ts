import assert from 'node:assert/strict';
import { it } from 'node:test';
import { withCloudIdentity, readCloudIdentity, withoutCloudIdentity } from './identity';
import { CloudLinks, saveCloudDraft, type CloudGateway } from './core';

const ownerId = '00000000-0000-0000-0000-000000000001',
    fileId = '00000000-0000-0000-0000-000000000002',
    revisionId = '00000000-0000-0000-0000-000000000003';
const identity = { project: 'https://test.supabase.co', ownerId, fileId, revisionId };
const bytes = (text: string) => new TextEncoder().encode(text);

it('preserves one cloud identity in valid GPX metadata without changing track coordinates', () => {
    for (const xml of [
        '<gpx/>',
        '<gpx><metadata/><trk/></gpx>',
        '<gpx><metadata><name>Test</name><time>2026-12-03T00:00:00Z</time></metadata><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>',
    ]) {
        const tagged = withCloudIdentity(bytes(xml), identity);
        assert.deepEqual(readCloudIdentity(tagged), identity);
        const updated = withCloudIdentity(tagged, { ...identity, revisionId: ownerId });
        assert.deepEqual(readCloudIdentity(updated), { ...identity, revisionId: ownerId });
        assert.equal(
            new TextDecoder().decode(updated).match(/GPX Studio cloud identity/g)?.length,
            1
        );
        assert.equal(readCloudIdentity(withoutCloudIdentity(updated)), undefined);
        if (xml.includes('trkpt'))
            assert.ok(new TextDecoder().decode(updated).includes('<trkpt lat="1" lon="2"/>'));
    }
});

it('keeps metadata links before timestamps and rejects malformed or unsafe identities', () => {
    const text = new TextDecoder().decode(
        withCloudIdentity(
            bytes('<gpx><metadata><name>A</name><time>2026</time></metadata></gpx>'),
            identity
        )
    );
    assert.ok(text.indexOf('<link ') < text.indexOf('<time>'));
    assert.equal(
        readCloudIdentity(
            bytes(
                '<gpx><metadata><link href="https://gpx.studio/cloud/v1/not-json"/></metadata></gpx>'
            )
        ),
        undefined
    );
    assert.equal(
        readCloudIdentity(withCloudIdentity(bytes('<gpx/>'), { ...identity, fileId: 'bad' })),
        undefined
    );
    assert.equal(
        readCloudIdentity(
            withCloudIdentity(bytes('<gpx/>'), {
                ...identity,
                project: 'https://user:pass@example.com',
            })
        ),
        undefined
    );
});

it('an edited downloaded GPX updates the original file with a new revision', async () => {
    const portable = withCloudIdentity(
        bytes('<gpx><metadata><name>Edited</name></metadata></gpx>'),
        identity
    );
    const restored = readCloudIdentity(portable)!;
    const links = new CloudLinks(identity.project);
    links.remember(ownerId, restored);
    const next = '00000000-0000-0000-0000-000000000004';
    const gateway = {
        userId: () => ownerId,
        reserve: async (input: { fileId: string; expectedRevisionId: string }) => {
            assert.equal(input.fileId, fileId);
            assert.equal(input.expectedRevisionId, revisionId);
            return {
                file_id: fileId,
                revision_id: next,
                bucket_id: 'gpx-files',
                object_path: 'path',
            };
        },
        upload: async () => {},
        complete: async () => {},
    } as unknown as CloudGateway;
    await saveCloudDraft(gateway, links, { localId: ownerId, title: 'Edited', bytes: portable });
    assert.equal(links.get(ownerId)?.fileId, fileId);
    assert.equal(links.get(ownerId)?.revisionId, next);
});

it('detaches every local copy of a permanently deleted file and persists that state', () => {
    let value = '{}';
    const storage = {
        getItem: () => value,
        setItem: (_key: string, next: string) => {
            value = next;
        },
    };
    const links = new CloudLinks(identity.project, storage);
    links.remember(ownerId, identity);
    links.remember(revisionId, identity);
    links.forgetFile(fileId, ownerId);
    assert.equal(links.get(ownerId), undefined);
    assert.equal(links.get(revisionId), undefined);
    assert.equal(new CloudLinks(identity.project, storage).isDetached(ownerId), true);
});
