import { parseCollectionEmbedConfig } from '../data/collection-embed-config';
export type CollectionEnv = { SUPABASE_URL?: string; SUPABASE_SECRET_KEY?: string };
type ResolvedFile = {
    bucket_id: string;
    object_path: string;
    revision_id: string;
    byte_size: number;
};
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const slugPattern = '[a-z0-9]+(?:-[a-z0-9]+)*';
const route = new RegExp(`^/api/collections/(${slugPattern})(?:/files/(${uuid})\\.gpx)?/?$`, 'i');
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const failure = (message: string, status: number) =>
    Response.json({ message }, { status, headers });

/** Public routes accept collection/entry IDs, never a caller-supplied Storage path. */
export async function collectionApi(
    request: Request,
    env: CollectionEnv,
    fetcher: typeof fetch = fetch
): Promise<Response> {
    const match = route.exec(new URL(request.url).pathname);
    if (!match || match[1].length > 100) return failure('Collection not found.', 404);
    if (!['GET', 'HEAD'].includes(request.method))
        return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } });
    if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)
        return failure('Collection viewing is not configured.', 503);
    let base: URL;
    try {
        base = new URL(env.SUPABASE_URL);
        if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/')
            throw Error();
    } catch {
        return failure('Collection viewing is not configured.', 503);
    }
    // Always use the backend credential. Never forward a viewer's cookies or Authorization.
    const credential = {
        apikey: env.SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
    };
    async function rpc(name: string, body: Record<string, string>) {
        const response = await fetcher(new URL(`/rest/v1/rpc/${name}`, base), {
            method: 'POST',
            headers: {
                ...credential,
                'Content-Type': 'application/json',
                'Content-Profile': 'gpxstudio',
            },
            body: JSON.stringify(body),
            redirect: 'manual',
            signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok || response.status >= 300)
            throw new Error(`Collection lookup failed (HTTP ${response.status})`);
        return response.json();
    }
    try {
        const slug = match[1];
        if (!match[2]) {
            const manifest = await rpc('get_collection_manifest', { p_slug: slug });
            if (!manifest) return failure('Collection not found.', 404);
            // Explicit field allowlist: publication metadata never includes private owner IDs/paths.
            const body = {
                slug: manifest.slug,
                title: manifest.title,
                description: manifest.description,
                embed_config: parseCollectionEmbedConfig(manifest.embed_config),
                tracks: (manifest.tracks ?? []).map((track: Record<string, unknown>) => ({
                    entry_id: track.entry_id,
                    revision_id: track.revision_id,
                    title: track.title,
                    caption: track.caption,
                    byte_size: track.byte_size,
                    url: `/api/collections/${encodeURIComponent(slug)}/files/${track.entry_id}.gpx`,
                })),
            };
            return request.method === 'HEAD'
                ? new Response(null, {
                      headers: { ...headers, 'Content-Type': 'application/json' },
                  })
                : Response.json(body, { headers });
        }
        const rows: ResolvedFile[] = await rpc('resolve_collection_file', {
            p_slug: slug,
            p_entry_id: match[2],
        });
        const file = rows[0];
        if (!file) return failure('Track not found.', 404);
        // The resolver authorizes the currently published, approved pinned revision on every request.
        if (
            file.bucket_id !== 'gpx-files' ||
            !new RegExp(`^${uuid}$`, 'i').test(file.revision_id) ||
            !Number.isSafeInteger(file.byte_size) ||
            file.byte_size < 1 ||
            file.byte_size > MAX_FILE_BYTES ||
            !new RegExp(`^${uuid}/${uuid}/${uuid}\\.gpx$`, 'i').test(file.object_path)
        )
            throw new Error('Invalid collection file');
        const responseHeaders = {
            ...headers,
            'Content-Type': 'application/gpx+xml',
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': `attachment; filename="${file.revision_id}.gpx"`,
            'Content-Length': String(file.byte_size),
        };
        if (request.method === 'HEAD') return new Response(null, { headers: responseHeaders });
        const path = file.object_path.split('/').map(encodeURIComponent).join('/');
        const response = await fetcher(
            new URL(`/storage/v1/object/authenticated/gpx-files/${path}`, base),
            {
                headers: credential,
                redirect: 'manual',
                signal: AbortSignal.timeout(30_000),
            }
        );
        if (!response.ok)
            return failure(
                response.status === 404 ? 'Track not found.' : 'Track download failed.',
                response.status === 404 ? 404 : 502
            );
        // Stream bytes so large collections do not buffer all GPX files in Worker memory.
        return new Response(response.body, { headers: responseHeaders });
    } catch (error) {
        console.error(
            'Public collection API failed:',
            error instanceof Error ? error.message : 'Unexpected error'
        );
        return failure('The collection service could not be reached. Please try again.', 502);
    }
}
