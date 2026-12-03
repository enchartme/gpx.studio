import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fileDeleteApi } from './file-delete-api';
const owner = '00000000-0000-0000-0000-000000000001',
    file = '00000000-0000-0000-0000-000000000002',
    revision = '00000000-0000-0000-0000-000000000003';
const env = { SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEY: 'server-secret' };
const request = (headers: Record<string, string> = { Authorization: 'Bearer user-jwt' }) =>
    new Request(`https://studio.example/api/cloud/files/${file}`, { method: 'DELETE', headers });
it('requires authentication and same-origin calls before any privileged lookup', async () => {
    const never: typeof fetch = async () => assert.fail('Must not fetch');
    assert.equal((await fileDeleteApi(request({}), env, never)).status, 401);
    assert.equal(
        (
            await fileDeleteApi(
                request({ Authorization: 'Bearer user-jwt', Origin: 'https://evil.example' }),
                env,
                never
            )
        ).status,
        403
    );
    assert.equal((await fileDeleteApi(request(), {}, never)).status, 503);
});
it('validates the JWT then removes all resolved objects before completing deletion', async () => {
    const calls: string[] = [];
    const response = await fileDeleteApi(request(), env, async (url, init) => {
        const path = new URL(String(url)).pathname;
        calls.push(path);
        const h = init!.headers as Record<string, string>;
        if (path === '/auth/v1/user') {
            assert.equal(h.Authorization, 'Bearer user-jwt');
            return Response.json({ id: owner });
        }
        assert.equal(h.Authorization, 'Bearer server-secret');
        const body = JSON.parse(init!.body as string);
        if (path.endsWith('begin_file_delete')) {
            assert.equal(body.p_owner_id, owner);
            assert.equal(body.p_file_id, file);
            return Response.json({ paths: [`${owner}/${file}/${revision}.gpx`], completed: false });
        }
        if (path.startsWith('/storage/')) {
            assert.deepEqual(body.prefixes, [`${owner}/${file}/${revision}.gpx`]);
            return Response.json([]);
        }
        return Response.json(true);
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { deleted: true });
    assert.deepEqual(calls, [
        '/auth/v1/user',
        '/rest/v1/rpc/begin_file_delete',
        '/storage/v1/object/gpx-files',
        '/rest/v1/rpc/finish_file_delete',
    ]);
});
it('rejects unauthorized users, foreign paths and incomplete Storage cleanup', async () => {
    for (const mode of [
        'unauthorized',
        'not-owner',
        'foreign-path',
        'storage-failure',
        'upload-race',
    ]) {
        const response = await fileDeleteApi(request(), env, async (url) => {
            const path = new URL(String(url)).pathname;
            if (path === '/auth/v1/user')
                return mode === 'unauthorized'
                    ? Response.json({}, { status: 401 })
                    : Response.json({ id: owner });
            if (path.endsWith('begin_file_delete'))
                return mode === 'not-owner'
                    ? Response.json({ code: '42501' }, { status: 403 })
                    : Response.json({
                          completed: false,
                          paths: [
                              mode === 'foreign-path'
                                  ? `other/file.gpx`
                                  : `${owner}/${file}/${revision}.gpx`,
                          ],
                      });
            if (path.startsWith('/storage/'))
                return mode === 'storage-failure'
                    ? new Response(null, { status: 500 })
                    : Response.json([]);
            return Response.json(mode !== 'upload-race');
        });
        assert.equal(
            response.status,
            mode === 'unauthorized' ? 401 : mode === 'not-owner' ? 404 : 502
        );
        assert.ok(!(await response.text()).includes('server-secret'));
    }
});
it('retries a completed deletion without touching Storage again', async () => {
    const response = await fileDeleteApi(request(), env, async (url) => {
        if (String(url).includes('/auth/')) return Response.json({ id: owner });
        assert.ok(String(url).endsWith('begin_file_delete'));
        return Response.json({ paths: [], completed: true });
    });
    assert.equal(response.status, 200);
});
