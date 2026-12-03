import { fileDeleteApi } from '../website/src/lib/server/file-delete-api';
import { collectionApi, type CollectionEnv } from '../website/src/lib/server/collection-api';
import { routingProxy } from '../website/src/lib/server/routing-proxy';

type Env = CollectionEnv & { ASSETS: { fetch(request: Request): Promise<Response> } };

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        const path = new URL(request.url).pathname;
        if (path === '/api/routing/route' || path === '/api/routing/route/') {
            return routingProxy(request);
        }
        if (path.startsWith('/api/cloud/files/')) return fileDeleteApi(request, env);
        if (path.startsWith('/api/collections/')) return collectionApi(request, env);
        if (path.startsWith('/api/')) {
            return Promise.resolve(Response.json({ message: 'Not found.' }, { status: 404 }));
        }
        return env.ASSETS.fetch(request);
    },
};
