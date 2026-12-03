import * as config from '$env/static/public';
import { writable } from 'svelte/store';
import { CloudLinks } from './core';

export const cloudLinkChanges = writable(0);
let links: CloudLinks | undefined;
export function getCloudLinks(): CloudLinks {
    if (!links) {
        let storage: Storage | undefined;
        try {
            storage = typeof localStorage === 'undefined' ? undefined : localStorage;
        } catch {
            /* Optional persistence. */
        }
        links = new CloudLinks(config.PUBLIC_SUPABASE_URL, storage, () =>
            cloudLinkChanges.update((n) => n + 1)
        );
    }
    return links;
}
