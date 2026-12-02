const UPSTREAM = 'https://graphhopper.gpx.studio/route';
const MAX_BODY_BYTES = 16 * 1024;
const profiles = new Set(['bike', 'racingbike', 'gravelbike', 'mtb', 'foot', 'motorbike']);
const failure = (message: string, status: number) =>
    Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });

/** Fixed upstream: never forwards browser cookies, credentials, query strings or arbitrary URLs. */
export async function routingProxy(
    request: Request,
    fetcher: typeof fetch = fetch
): Promise<Response> {
    if (request.method !== 'POST')
        return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    const origin = request.headers.get('Origin');
    if (origin && origin !== new URL(request.url).origin)
        return failure('Origin is not allowed.', 403);
    if (!request.headers.get('Content-Type')?.startsWith('application/json'))
        return failure('Expected a JSON request.', 415);
    if (!request.body) return failure('Missing routing request.', 400);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_BODY_BYTES) {
                await reader.cancel();
                return failure('Routing request is too large.', 413);
            }
            chunks.push(value);
        }
    } catch {
        return failure('Could not read the routing request.', 400);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
    }
    let body;
    try {
        body = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return failure('Invalid JSON.', 400);
    }
    if (
        !body ||
        !profiles.has(body.profile) ||
        !Array.isArray(body.points) ||
        body.points.length < 2 ||
        body.points.length > 100 ||
        !body.points.every(
            (p: unknown) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
                Math.abs(p[0]) <= 180 &&
                Math.abs(p[1]) <= 90
        )
    ) {
        return failure('Invalid routing profile or coordinates.', 400);
    }
    try {
        const response = await fetcher(UPSTREAM, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                points: body.points,
                profile: body.profile,
                elevation: true,
                points_encoded: false,
                details: ['road_class', 'surface', 'hike_rating', 'mtb_rating'],
                custom_model: body.custom_model ?? {},
            }),
            redirect: 'manual',
            signal: AbortSignal.timeout(20_000),
        });
        if (response.status >= 300 && response.status < 400)
            return failure('The routing service redirected unexpectedly.', 502);
        if (!response.headers.get('Content-Type')?.includes('application/json'))
            return failure('The routing service is unavailable.', 502);
        return new Response(response.body, {
            status: response.status,
            headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            },
        });
    } catch (error) {
        console.error(
            'Routing upstream request failed:',
            error instanceof Error ? error.message : 'Unknown network error'
        );
        return failure('The routing service could not be reached. Please try again.', 502);
    }
}
