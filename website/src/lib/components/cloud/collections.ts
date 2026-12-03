import type { CollectionEmbedConfig } from '$lib/data/collection-embed-config';
import { get } from 'svelte/store';
import { cloudUser, requireCloudClient } from './client';
import { CloudError, type CloudFile } from './core';

export type Collection = {
    id: string;
    owner_id: string;
    slug: string;
    title: string;
    description: string;
    submissions_open: boolean;
    published_at: string | null;
    embed_config: CollectionEmbedConfig;
    my_role: 'owner' | 'contributor' | 'viewer' | 'former';
};
export type CollectionEntry = {
    id: string;
    file_id: string;
    revision_id: string;
    added_by: string;
    approval_status: 'pending' | 'approved';
    position: number;
    caption: string;
    title: string;
    byte_size: number;
    object_path: string;
    created_at: string;
};
export type CollectionFileUpdate = {
    entry_id: string;
    revision_id: string;
    title: string;
    byte_size: number;
    object_path: string;
    committed_at: string;
};
export type CollectionMember = {
    user_id: string;
    role: 'contributor' | 'viewer';
    display_name: string;
};
export type Invite = {
    id: string;
    role: string;
    expires_at: string;
    revoked_at: string | null;
    use_count: number;
};
export type Invitation = { title: string; slug: string; role: string; expires_at: string };

function db() {
    return requireCloudClient().schema('gpxstudio');
}
function fail(error: { message: string; code?: string } | null) {
    if (!error) return;
    if (error.code === 'PGRST116')
        throw new CloudError(
            'The record is unavailable or you no longer have permission to change it.'
        );
    if (error.code === '23505')
        throw new CloudError(
            'That slug is already used, or that track is already in this collection.'
        );
    if (['PGRST202', 'PGRST204', '42P01', '42703', '42883'].includes(error.code ?? ''))
        throw new CloudError('The collection database update has not been applied yet.');
    throw new CloudError(error.message, error.code);
}
/** Guards follow-up client actions when another tab changes the account. RLS still enforces every request. */
export function collectionAccount() {
    const id = get(cloudUser)?.id;
    if (!id) throw new CloudError('Sign in to manage collections.');
    return () => {
        if (get(cloudUser)?.id !== id)
            throw new CloudError('The signed-in account changed. Please refresh collections.');
    };
}
export async function myCollections(): Promise<Collection[]> {
    const check = collectionAccount();
    const result: Collection[] = [];
    for (let offset = 0; ; offset += 200) {
        const { data, error } = await db()
            .rpc('get_my_collections')
            .range(offset, offset + 199);
        fail(error);
        check();
        result.push(...(data ?? []));
        if (!data || data.length < 200) return result;
    }
}
export async function collectionEntries(id: string): Promise<CollectionEntry[]> {
    // Page RPC output rather than silently truncating at the project's REST row limit.
    const check = collectionAccount();
    const result: CollectionEntry[] = [];
    for (let offset = 0; ; offset += 200) {
        const { data, error } = await db()
            .rpc('get_collection_entries', { p_collection_id: id })
            .range(offset, offset + 199);
        fail(error);
        check();
        result.push(...(data ?? []));
        if (!data || data.length < 200) return result;
    }
}
/** Only the collection owner can discover and review newer private snapshots. */
export async function collectionFileUpdates(id: string): Promise<CollectionFileUpdate[]> {
    const check = collectionAccount();
    const rows: CollectionFileUpdate[] = [];
    for (let offset = 0; ; offset += 200) {
        const { data, error } = await db()
            .rpc('get_collection_file_updates', { p_collection_id: id })
            .range(offset, offset + 199);
        fail(error);
        check();
        rows.push(...(data ?? []));
        if (!data || data.length < 200) return rows;
    }
}
export async function approveCollectionFileUpdate(
    entry: CollectionEntry,
    update: CollectionFileUpdate
) {
    if (update.entry_id !== entry.id)
        throw new CloudError('The update belongs to another collection entry.');
    const check = collectionAccount();
    const { error } = await db().rpc('approve_collection_file_update', {
        p_entry_id: entry.id,
        p_expected_revision_id: entry.revision_id,
        p_new_revision_id: update.revision_id,
    });
    fail(error);
    check();
}

export async function collectionMembers(id: string): Promise<CollectionMember[]> {
    const check = collectionAccount();
    const result: CollectionMember[] = [];
    for (let offset = 0; ; offset += 200) {
        const { data, error } = await db()
            .rpc('get_collection_members', { p_collection_id: id })
            .range(offset, offset + 199);
        fail(error);
        check();
        result.push(...(data ?? []));
        if (!data || data.length < 200) return result;
    }
}
export async function collectionInvites(id: string): Promise<Invite[]> {
    const check = collectionAccount();
    const result: Invite[] = [];
    for (let offset = 0; ; offset += 200) {
        const { data, error } = await db()
            .from('collection_invites')
            .select('id,role,expires_at,revoked_at,use_count')
            .eq('collection_id', id)
            .order('created_at', { ascending: false })
            .order('id')
            .range(offset, offset + 199);
        fail(error);
        check();
        result.push(...(data ?? []));
        if (!data || data.length < 200) return result;
    }
}
export async function createCollection(
    title: string,
    slug: string,
    description: string
): Promise<string> {
    const { data, error } = await db()
        .from('collections')
        .insert({ title: title.trim(), slug: slug.trim(), description, submissions_open: true })
        .select('id')
        .single();
    fail(error);
    if (!data) throw new CloudError('The collection could not be created.');
    return data.id;
}
export async function updateCollection(
    id: string,
    values:
        | {
              title: string;
              description: string;
              submissions_open: boolean;
              embed_config?: CollectionEmbedConfig;
          }
        | { published_at: string | null }
) {
    const { error } = await db()
        .from('collections')
        .update(values)
        .eq('id', id)
        .select('id')
        .single();
    fail(error);
}
export async function submitTrack(collectionId: string, file: CloudFile) {
    const { error } = await db().from('collection_files').insert({
        collection_id: collectionId,
        file_id: file.id,
        revision_id: file.current_revision_id,
    });
    fail(error);
}
export async function updateEntry(
    id: string,
    values: { approval_status: 'approved' | 'pending' } | { caption: string; position: number }
) {
    const { error } = await db()
        .from('collection_files')
        .update(values)
        .eq('id', id)
        .select('id')
        .single();
    fail(error);
}
export async function withdrawEntry(id: string) {
    const { error } = await db()
        .from('collection_files')
        .delete()
        .eq('id', id)
        .select('id')
        .single();
    fail(error);
}
export async function setMember(collectionId: string, memberId: string, role: string | null) {
    const query = db().from('collection_members');
    const { error } = await (role === null ? query.delete() : query.update({ role }))
        .eq('collection_id', collectionId)
        .eq('user_id', memberId)
        .select('user_id')
        .single();
    fail(error);
}
export async function createInvite(
    id: string,
    role: string,
    hours: number
): Promise<{ token: string; expires_at: string }> {
    const { data, error } = await db()
        .rpc('create_collection_invite', {
            p_collection_id: id,
            p_role: role,
            p_expires_hours: hours,
        })
        .single();
    fail(error);
    return data as { token: string; expires_at: string };
}
export async function revokeInvite(id: string) {
    const { error } = await db().rpc('revoke_collection_invite', { p_invite_id: id });
    fail(error);
}
export async function getInvitation(token: string): Promise<Invitation | null> {
    const { data, error } = await db().rpc('get_collection_invitation', { p_token: token });
    fail(error);
    return data;
}
export async function joinCollection(token: string): Promise<string> {
    const { data, error } = await db().rpc('join_collection', { p_token: token });
    fail(error);
    return data;
}

const invitationKey = 'gpxstudio:pending-invitation:v1';
export function captureInvitation(): string | null {
    const url = new URL(location.href);
    const supplied = url.searchParams.get('join');
    let token: string | null = null;
    try {
        token = sessionStorage.getItem(invitationKey);
    } catch {
        /* Optional tab persistence. */
    }
    if (supplied !== null) {
        token = /^[a-f0-9]{64}$/.test(supplied) ? supplied : null;
        try {
            if (token) sessionStorage.setItem(invitationKey, token);
            else sessionStorage.removeItem(invitationKey);
        } catch {
            /* Keep in memory. */
        }
        url.searchParams.delete('join');
        history.replaceState(history.state, '', url);
    }
    return token;
}
export function clearInvitation() {
    try {
        sessionStorage.removeItem(invitationKey);
    } catch {
        /* Optional storage. */
    }
}
