import type { CollectionEnv } from './collection-api';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const route = new RegExp(`^/api/cloud/files/(${uuid})/?$`, 'i');
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const failure = (message: string, status: number) =>
    Response.json({ message }, { status, headers });

/** Permanent deletion: authenticate the user, revoke collection access, remove Storage, then metadata. */
export async function fileDeleteApi(
    request: Request,
    env: CollectionEnv,
    fetcher: typeof fetch = fetch
): Promise<Response> {
    const url = new URL(request.url),
        match = route.exec(url.pathname);
    if (!match) return failure('Not found.', 404);
    if (request.method !== 'DELETE')
        return new Response(null, { status: 405, headers: { ...headers, Allow: 'DELETE' } });
    if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)
        return failure('Invalid origin.', 403);
    const authorization = request.headers.get('Authorization');
    if (!authorization?.match(/^Bearer \S+$/))
        return failure('Sign in before deleting cloud files.', 401);
    let base: URL;
    try {
        base = new URL(env.SUPABASE_URL ?? '');
        if (
            base.protocol !== 'https:' ||
            base.username ||
            base.password ||
            base.pathname !== '/' ||
            base.search ||
            base.hash ||
            !env.SUPABASE_SECRET_KEY
        )
            throw Error();
    } catch {
        return failure('Cloud deletion is not configured.', 503);
    }
    const apikey = env.SUPABASE_SECRET_KEY!;
    const credential = { apikey, Authorization: `Bearer ${apikey}` };
    try {
        const auth = await fetcher(new URL('/auth/v1/user', base), {
            headers: { apikey, Authorization: authorization },
            redirect: 'manual',
            signal: AbortSignal.timeout(15000),
        });
        if (auth.status === 401 || auth.status === 403)
            return failure('Your sign-in has expired.', 401);
        if (!auth.ok || auth.status >= 300) throw Error('Authentication unavailable');
        const user = await auth.json();
        if (!new RegExp(`^${uuid}$`, 'i').test(user?.id ?? ''))
            return failure('Invalid sign-in.', 401);
        async function rpc(name: string) {
            const response = await fetcher(new URL(`/rest/v1/rpc/${name}`, base), {
                method: 'POST',
                headers: {
                    ...credential,
                    'Content-Type': 'application/json',
                    'Content-Profile': 'gpxstudio',
                },
                body: JSON.stringify({ p_file_id: match![1], p_owner_id: user.id }),
                redirect: 'manual',
                signal: AbortSignal.timeout(15000),
            });
            if (!response.ok || response.status >= 300) {
                const error = await response.json().catch(() => ({}));
                if (error.code === '42501') throw Error('NOT_OWNED');
                throw Error('Deletion database update failed');
            }
            return response.json();
        }
        const job = await rpc('begin_file_delete');
        if (typeof job?.completed !== 'boolean' || !Array.isArray(job.paths))
            throw Error('Invalid deletion response');
        if (!job.completed) {
            const pathPattern = new RegExp(`^${user.id}/${match[1]}/${uuid}\\.gpx$`, 'i');
            if (
                !job.paths.every(
                    (path: unknown) => typeof path === 'string' && pathPattern.test(path)
                )
            )
                throw Error('Invalid Storage paths');
            for (let offset = 0; offset < job.paths.length; offset += 100) {
                const response = await fetcher(new URL('/storage/v1/object/gpx-files', base), {
                    method: 'DELETE',
                    headers: { ...credential, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prefixes: job.paths.slice(offset, offset + 100) }),
                    redirect: 'manual',
                    signal: AbortSignal.timeout(20000),
                });
                if (!response.ok || response.status >= 300)
                    throw Error('Storage deletion incomplete');
            }
            if ((await rpc('finish_file_delete')) !== true)
                throw Error('Storage cleanup needs another attempt');
        }
        return Response.json({ deleted: true }, { headers });
    } catch (reason) {
        if (reason instanceof Error && reason.message === 'NOT_OWNED')
            return failure('Cloud file not found or not owned.', 404);
        return failure(
            'Cloud deletion did not finish. Retry Delete from the cloud to finish cleanup. Local drafts are kept.',
            502
        );
    }
}
