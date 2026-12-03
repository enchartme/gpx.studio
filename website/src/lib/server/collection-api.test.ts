import { defaultCollectionEmbedConfig } from '../data/collection-embed-config';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { collectionApi, type CollectionEnv } from './collection-api';

const id = '00000000-0000-0000-0000-000000000001';
const path = `${id}/${id}/${id}.gpx`;
const env: CollectionEnv = {
    SUPABASE_URL: 'https://project.example',
    SUPABASE_SECRET_KEY: 'server-secret',
};
const request = (suffix = '') =>
    new Request(`https://gpxstudio.enchart.me/api/collections/class-fall-2026${suffix}`, {
        headers: { Cookie: 'private', Authorization: 'Bearer visitor' },
    });
const resolved = { bucket_id: 'gpx-files', object_path: path, revision_id: id, byte_size: 6 };
const never: typeof fetch = async () => {
    assert.fail('must not fetch');
};

it('allows only collection and entry routes and GET/HEAD methods', async () => {
    assert.equal((await collectionApi(request('/files/../secret'), env, never)).status, 404);
    assert.equal((await collectionApi(request('/files/not-a-uuid.gpx'), env, never)).status, 404);
    const response = await collectionApi(
        new Request(request().url, { method: 'POST' }),
        env,
        never
    );
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Allow'), 'GET, HEAD');
});
it('requires runtime configuration without revealing credentials in errors', async () => {
    for (const config of [
        {},
        { ...env, SUPABASE_URL: 'http://project.example' },
        { ...env, SUPABASE_URL: 'https://user:password@project.example' },
    ]) {
        const response = await collectionApi(request(), config, never);
        assert.equal(response.status, 503);
        assert.ok(!(await response.text()).includes('server-secret'));
    }
});
it('exposes only allowlisted public manifest fields and stable same-origin file URLs', async () => {
    const response = await collectionApi(request(), env, async (url, init) => {
        assert.equal(String(url), 'https://project.example/rest/v1/rpc/get_collection_manifest');
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('Authorization'), 'Bearer server-secret');
        assert.equal(headers.get('Cookie'), null);
        assert.equal(headers.get('Content-Profile'), 'gpxstudio');
        assert.equal(init?.redirect, 'manual');
        assert.deepEqual(JSON.parse(init?.body as string), { p_slug: 'class-fall-2026' });
        return Response.json({
            slug: 'class-fall-2026',
            title: 'Class',
            description: 'Description',
            owner_id: 'private-owner',
            tracks: [
                {
                    entry_id: id,
                    revision_id: id,
                    title: 'Track',
                    caption: 'Caption',
                    byte_size: 6,
                    object_path: 'private-path',
                    file_id: 'private-file',
                },
            ],
        });
    });
    const data = await response.json();
    assert.equal(data.tracks[0].url, `/api/collections/class-fall-2026/files/${id}.gpx`);
    assert.equal(data.owner_id, undefined);
    assert.equal(data.tracks[0].object_path, undefined);
    assert.equal(data.tracks[0].file_id, undefined);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
it('does not resolve or read files from missing/unpublished collections', async () => {
    let calls = 0;
    assert.equal(
        (
            await collectionApi(request(), env, async () => {
                calls++;
                return Response.json(null);
            })
        ).status,
        404
    );
    assert.equal(calls, 1);
    const response = await collectionApi(request(`/files/${id}.gpx`), env, async () => {
        calls++;
        return Response.json([]);
    });
    assert.equal(response.status, 404);
    assert.equal(calls, 2);
});
it('checks the approved pinned revision before streaming protected Storage bytes', async () => {
    const calls: string[] = [];
    const response = await collectionApi(request(`/files/${id}.gpx`), env, async (url, init) => {
        calls.push(String(url));
        if (calls.length === 1) {
            assert.deepEqual(JSON.parse(init?.body as string), {
                p_slug: 'class-fall-2026',
                p_entry_id: id,
            });
            return Response.json([resolved]);
        }
        assert.equal(
            String(url),
            `https://project.example/storage/v1/object/authenticated/gpx-files/${path}`
        );
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer server-secret');
        return new Response('<gpx/>', { headers: { 'Set-Cookie': 'private-cookie' } });
    });
    assert.equal(calls.length, 2);
    assert.equal(await response.text(), '<gpx/>');
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(response.headers.get('Content-Type'), 'application/gpx+xml');
    assert.match(response.headers.get('Content-Disposition')!, /^attachment;/);
    assert.match(response.headers.get('Content-Security-Policy')!, /sandbox/);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
it('authorizes HEAD but does not download the object body', async () => {
    let count = 0;
    const response = await collectionApi(
        new Request(request(`/files/${id}.gpx`), { method: 'HEAD' }),
        env,
        async () => {
            count++;
            return Response.json([resolved]);
        }
    );
    assert.equal(count, 1);
    assert.equal(response.headers.get('Content-Length'), '6');
    assert.equal(await response.text(), '');
});
it('refuses invalid resolver paths, buckets and sizes without calling Storage', async () => {
    for (const file of [
        { ...resolved, bucket_id: 'other' },
        { ...resolved, object_path: '../private.gpx' },
        { ...resolved, byte_size: 0 },
        { ...resolved, byte_size: 26 * 1024 * 1024 },
    ]) {
        let count = 0;
        const response = await collectionApi(request(`/files/${id}.gpx`), env, async () => {
            count++;
            return Response.json([file]);
        });
        assert.equal(response.status, 502);
        assert.equal(count, 1);
    }
});
it('does not forward upstream redirects or error bodies containing internal paths', async () => {
    for (const reply of [
        new Response('private-details', { status: 500 }),
        new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example' } }),
    ]) {
        const response = await collectionApi(request(), env, async () => reply);
        assert.equal(response.status, 502);
        assert.equal(response.headers.get('Location'), null);
        assert.ok(!(await response.text()).includes('private-details'));
    }
});

it('returns only validated collection presentation and supports pre-migration manifests', async () => {
    const config = defaultCollectionEmbedConfig();
    config.view.header = true;
    config.projection = 'mercator';
    config.basemap = 'mapboxCustom';
    config.track_style.color = '#00ff00';
    const manifest = { slug: 'class-fall-2026', title: 'Class', description: '', tracks: [] };
    const styled = await collectionApi(request(), env, async () =>
        Response.json({ ...manifest, embed_config: config })
    );
    assert.deepEqual((await styled.json()).embed_config, config);
    const legacy = await collectionApi(request(), env, async () => Response.json(manifest));
    assert.deepEqual((await legacy.json()).embed_config, defaultCollectionEmbedConfig());
    const invalid = await collectionApi(request(), env, async () =>
        Response.json({ ...manifest, embed_config: { arbitrary: 'value' } })
    );
    assert.equal(invalid.status, 502);
});
