import assert from 'node:assert/strict';
import { it } from 'node:test';
import { routingProxy } from './routing-proxy';

const valid = {
    profile: 'bike',
    points: [
        [18, 59],
        [18.1, 59.1],
    ],
};
const request = (body: unknown = valid, headers: Record<string, string> = {}) =>
    new Request('https://gpxstudio.enchart.me/api/routing/route?untrusted=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    });
it('proxies only to the fixed router and strips browser credentials and upstream cookies', async () => {
    const response = await routingProxy(
        request(valid, { Cookie: 'secret', Authorization: 'Bearer secret' }),
        async (url, init) => {
            assert.equal(url, 'https://graphhopper.gpx.studio/route');
            assert.equal(init?.redirect, 'manual');
            assert.deepEqual(init?.headers, { 'Content-Type': 'application/json' });
            assert.equal(JSON.parse(init?.body as string).points_encoded, false);
            return Response.json(
                { paths: ['route'] },
                { headers: { 'Set-Cookie': 'upstream=secret' } }
            );
        }
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.deepEqual(await response.json(), { paths: ['route'] });
});
it('rejects foreign origins, unsupported methods and malformed or oversized requests before fetching', async () => {
    const never: typeof fetch = async () => {
        assert.fail('must not fetch');
    };
    assert.equal(
        (await routingProxy(new Request('https://example.com/api/routing/route'), never)).status,
        405
    );
    assert.equal(
        (await routingProxy(request(valid, { Origin: 'https://foreign.example' }), never)).status,
        403
    );
    for (const body of [
        null,
        {},
        {
            ...valid,
            points: [
                [181, 90],
                [1, 2],
            ],
        },
        { ...valid, profile: 'unknown' },
    ]) {
        assert.equal((await routingProxy(request(body), never)).status, 400);
    }
    assert.equal(
        (await routingProxy(request({ ...valid, padding: 'x'.repeat(17000) }), never)).status,
        413
    );
});
it('keeps router error JSON and returns JSON for network or non-JSON failures', async () => {
    const bad = await routingProxy(request(), async () =>
        Response.json({ message: 'Cannot find point 0' }, { status: 400 })
    );
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).message, 'Cannot find point 0');
    for (const fetcher of [
        async () => {
            throw Error('offline');
        },
        async () => new Response('<html>error</html>'),
    ]) {
        const response = await routingProxy(request(), fetcher);
        assert.equal(response.status, 502);
        assert.ok((await response.json()).message);
    }
});

it('rejects upstream redirects rather than following an arbitrary destination', async () => {
    const response = await routingProxy(request(), async () =>
        Response.json({}, { status: 302, headers: { Location: 'https://elsewhere.example' } })
    );
    assert.equal(response.status, 502);
    assert.equal(response.headers.get('Location'), null);
});
