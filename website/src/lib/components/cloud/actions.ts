import { get, writable } from 'svelte/store';
import { toast } from 'svelte-sonner';
import { resolve } from '$app/paths';
import { engine } from '$lib/engine';
import { cloudGateway, cloudUser, requireCloudClient } from './client';
import { getCloudLinks } from './links';
import { saveCloudDraft, type CloudLink } from './core';

export const cloudActionBusy = writable(false);
export type FileMembership = { id: string; title: string };

function account() {
    const user = get(cloudUser);
    if (!user) throw Error('Sign in before managing cloud files.');
    return {
        id: user.id,
        check() {
            if (get(cloudUser)?.id !== user.id) throw Error('The signed-in account changed.');
        },
    };
}
function owned(localId: string): CloudLink {
    const user = account();
    const link = getCloudLinks().get(localId);
    if (!link || link.ownerId !== user.id)
        throw Error('This cloud file is not owned by the signed-in account.');
    return link;
}
export function ownsCloudFile(localId: string): boolean {
    return Boolean(
        get(cloudUser)?.id && getCloudLinks().get(localId)?.ownerId === get(cloudUser)?.id
    );
}

export async function fileMemberships(localId: string): Promise<FileMembership[]> {
    const user = account();
    const link = getCloudLinks().get(localId);
    if (!link) return [];
    const { data, error } = await requireCloudClient()
        .schema('gpxstudio')
        .from('collection_files')
        .select('id,added_by,collections!inner(id,title,owner_id)')
        .eq('file_id', link.fileId);
    if (error) throw error;
    user.check();
    const rows = data as unknown as {
        id: string;
        added_by: string;
        collections: { title: string; owner_id: string };
    }[];
    return rows
        .filter((row) => row.added_by === user.id || row.collections.owner_id === user.id)
        .map((row) => ({ id: row.id, title: row.collections.title }));
}

export async function updateCloudFile(localId: string) {
    const user = account();
    owned(localId);
    const file = get(engine.files).get(localId);
    if (!file) throw Error('The local file has closed.');
    const bytes = await engine.exportFile(localId);
    user.check();
    if (!bytes) throw Error('The local file could not be exported.');
    await saveCloudDraft(cloudGateway, getCloudLinks(), {
        localId,
        title: get(file).structure.name,
        bytes,
    });
    user.check();
    toast.success(
        'Cloud file updated with a new revision. Collection snapshots keep their submitted revisions.'
    );
}

export async function renameCloudTitle(localId: string, value: string) {
    const user = account(),
        link = owned(localId);
    const title = value.trim();
    if (!title || title.length > 160) throw Error('Cloud titles must contain 1–160 characters.');
    const { error } = await requireCloudClient()
        .schema('gpxstudio')
        .from('gpxfiles')
        .update({ title })
        .eq('id', link.fileId)
        .eq('owner_id', user.id)
        .is('archived_at', null)
        .select('id')
        .single();
    if (error) throw error;
    user.check();
}

export async function deleteCloudFile(localId: string) {
    const user = account(),
        link = owned(localId);
    if (
        !window.confirm(
            'Permanently delete this cloud file, ALL its revisions, and ALL entries in every collection? This cannot be undone. Local drafts will be kept.'
        )
    )
        return;
    const { data, error } = await requireCloudClient().auth.getSession();
    if (error) throw error;
    user.check();
    if (!data.session) throw Error('Sign in before deleting cloud files.');
    const response = await fetch(
        `${resolve('/app').replace(/\/app$/, '')}/api/cloud/files/${link.fileId}`,
        {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${data.session.access_token}` },
        }
    );
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.deleted !== true)
        throw Error(result.message || 'Cloud deletion did not finish. Retry to finish cleanup.');
    user.check();
    getCloudLinks().forgetFile(link.fileId, link.ownerId);
    toast.success(
        'Cloud file, every revision and all collection entries permanently deleted. Local drafts are kept.'
    );
}

export async function removeFromCollection(entryId: string) {
    const user = account();
    const { error } = await requireCloudClient()
        .schema('gpxstudio')
        .from('collection_files')
        .delete()
        .eq('id', entryId)
        .select('id')
        .single();
    if (error) throw error;
    user.check();
    toast.success('Removed from the collection. The cloud file and local drafts are kept.');
}

/** Context menus unmount on selection; actions must continue outside the menu component. */
export async function runCloudAction(action: () => Promise<void>) {
    if (get(cloudActionBusy)) return;
    cloudActionBusy.set(true);
    try {
        await action();
    } catch (reason) {
        toast.error(reason instanceof Error ? reason.message : 'The cloud action failed.');
    } finally {
        cloudActionBusy.set(false);
    }
}
