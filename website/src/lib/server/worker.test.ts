import assert from 'node:assert/strict';
import { it } from 'node:test';
import worker from '../../../../worker/index';

const noAssets = {
    ASSETS: {
        async fetch(): Promise<Response> {
            assert.fail('API requests must not fall through to HTML assets');
        },
    },
};

it('keeps API requests in the routing handler, including trailing slashes', async () => {
    for (const suffix of ['', '/']) {
        const response = await worker.fetch(
            new Request(`https://gpxstudio.enchart.me/api/routing/route${suffix}`),
            noAssets
        );
        assert.equal(response.status, 405);
        assert.equal(response.headers.get('Allow'), 'POST');
    }
});

it('rejects invalid routing payloads before contacting the upstream', async () => {
    const response = await worker.fetch(
        new Request('https://gpxstudio.enchart.me/api/routing/route', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        }),
        noAssets
    );
    assert.equal(response.status, 400);
});

it('returns JSON for unknown APIs rather than serving an editor page', async () => {
    const response = await worker.fetch(
        new Request('https://gpxstudio.enchart.me/api/unknown'),
        noAssets
    );
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { message: 'Not found.' });
});

it('delegates non-API requests to the versioned static asset binding', async () => {
    const request = new Request('https://gpxstudio.enchart.me/app?code=example');
    const response = new Response('app', { headers: { 'Content-Type': 'text/html' } });
    assert.equal(
        await worker.fetch(request, {
            ASSETS: {
                async fetch(received) {
                    assert.equal(received, request);
                    return response;
                },
            },
        }),
        response
    );
});

it('routes public collection requests to the configured collection backend', async () => {
    const response = await worker.fetch(
        new Request('https://gpxstudio.enchart.me/api/collections/class-fall-2026'),
        noAssets
    );
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /not configured/);
});
