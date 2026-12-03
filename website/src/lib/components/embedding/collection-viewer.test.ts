import { defaultCollectionEmbedConfig } from '$lib/data/collection-embed-config';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    publishedCollection,
    importPublishedCollection,
    MAX_COLLECTION_TRACKS,
} from './collection-viewer';
const id = '00000000-0000-0000-0000-000000000001';
const track = {
    entry_id: id,
    revision_id: id,
    title: 'Track',
    caption: '',
    byte_size: 6,
    url: `/api/collections/class-fall-2026/files/${id}.gpx`,
};
const manifest = { slug: 'class-fall-2026', title: 'Class', description: '', tracks: [track] };

it('loads a public manifest without editor credentials or auth initialization', async () => {
    const result = await publishedCollection(manifest.slug, async (url, init) => {
        assert.equal(url, '/api/collections/class-fall-2026');
        assert.equal(init?.credentials, 'omit');
        assert.equal(init?.cache, 'no-store');
        return Response.json(manifest);
    });
    assert.deepEqual(result, { ...manifest, embed_config: defaultCollectionEmbedConfig() });
});
it('rejects invalid addresses, foreign download URLs, duplicate entries and oversized collections', async () => {
    await assert.rejects(publishedCollection('../private'), /Invalid collection/);
    for (const value of [
        { ...manifest, tracks: [{ ...track, url: 'https://elsewhere.example/file.gpx' }] },
        { ...manifest, tracks: [track, track] },
        { ...manifest, tracks: Array(MAX_COLLECTION_TRACKS + 1).fill(track) },
        { ...manifest, tracks: [{ ...track, byte_size: 26 * 1024 * 1024 }] },
    ])
        await assert.rejects(publishedCollection(manifest.slug, async () => Response.json(value)));
});
it('imports new local copies one at a time and reports progress without touching persistence', async () => {
    let imported = 0;
    const progress: number[] = [];
    const result = await importPublishedCollection(
        manifest,
        async (bytes, title) => {
            assert.equal(new TextDecoder().decode(bytes), '<gpx/>');
            assert.equal(title, track.title);
            imported++;
            return ['new-local-id'];
        },
        {
            fetcher: async (_url, init) => {
                assert.equal(init?.credentials, 'omit');
                return new Response('<gpx/>');
            },
            progress: (done) => progress.push(done),
        }
    );
    assert.equal(imported, 1);
    assert.deepEqual(
        result.map((row) => row.id),
        ['new-local-id']
    );
    assert.deepEqual(progress, [1]);
});
it('stops at failed downloads, changed snapshots, corrupt GPX and aborted loads', async () => {
    for (const response of [
        new Response('missing', { status: 404 }),
        new Response('different bytes'),
    ]) {
        await assert.rejects(
            importPublishedCollection(
                manifest,
                async () => {
                    assert.fail('must not import');
                },
                { fetcher: async () => response }
            )
        );
    }
    await assert.rejects(
        importPublishedCollection(manifest, async () => [], {
            fetcher: async () => new Response('<gpx/>'),
        }),
        /could not be opened/
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
        importPublishedCollection(manifest, async () => [], {
            signal: controller.signal,
            fetcher: async () => {
                assert.fail('must not fetch');
            },
        })
    );
});

it('loads owner presentation and rejects a malformed embed configuration', async () => {
    const config = defaultCollectionEmbedConfig();
    config.view.header = true;
    config.projection = 'mercator';
    config.basemap = 'mapboxCustom';
    config.track_style.color = '#123456';
    const result = await publishedCollection(manifest.slug, async () =>
        Response.json({ ...manifest, embed_config: config })
    );
    assert.deepEqual(result.embed_config, config);
    await assert.rejects(
        publishedCollection(manifest.slug, async () =>
            Response.json({ ...manifest, embed_config: { view: 'incorrect' } })
        ),
        /Invalid collection embed/
    );
});
