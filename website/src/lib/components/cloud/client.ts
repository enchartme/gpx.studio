import { withCloudIdentity } from './identity';
import { browser } from '$app/environment';
import * as config from '$env/static/public';
import { createClient, type SupabaseClient, type User, type Provider } from '@supabase/supabase-js';
import { writable } from 'svelte/store';
import {
    CloudError,
    MAX_GPX_BYTES,
    CLOUD_PAGE_SIZE,
    type CloudGateway,
    type CloudFile,
    type CloudRevision,
    type Reservation,
} from './core';

export const cloudUser = writable<User | null>(null);
export const cloudPanel = writable<'account' | 'save' | 'open' | 'collections' | undefined>(
    undefined
);
export const cloudConfigured = Boolean(
    config.PUBLIC_SUPABASE_URL && config.PUBLIC_SUPABASE_ANON_KEY
);
export const cloudProject = config.PUBLIC_SUPABASE_URL;
export const cloudProviders = (config.PUBLIC_SUPABASE_AUTH_PROVIDERS || 'google')
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is 'google' | 'github' | 'apple' =>
        ['google', 'github', 'apple'].includes(value)
    );
let activeUser: User | null = null;
let client: SupabaseClient | null = null;
let starting: Promise<SupabaseClient | null> | undefined;

export function initializeCloud(): Promise<SupabaseClient | null> {
    if (!browser || !cloudConfigured) return Promise.resolve(null);
    return (starting ??= (async () => {
        if (!client) {
            client = createClient(config.PUBLIC_SUPABASE_URL, config.PUBLIC_SUPABASE_ANON_KEY, {
                auth: {
                    persistSession: true,
                    autoRefreshToken: true,
                    detectSessionInUrl: true,
                    flowType: 'pkce',
                },
            });
            client.auth.onAuthStateChange((_event, session) => {
                // Do not await SDK calls inside the auth callback.
                activeUser = session?.user ?? null;
                cloudUser.set(activeUser);
            });
        }
        const { data, error } = await client.auth.getSession();
        if (error) throw new CloudError(error.message);
        activeUser = data.session?.user ?? null;
        cloudUser.set(activeUser);
        return client;
    })().catch((error) => {
        starting = undefined;
        throw error;
    }));
}

export function requireCloudClient(): SupabaseClient {
    if (!client) throw new CloudError('Cloud saving is not configured for this installation.');
    return client;
}

function fail(error: { message: string; code?: string } | null): void {
    if (error) throw new CloudError(error.message, error.code);
}

export const cloudGateway: CloudGateway = {
    userId: () => activeUser?.id ?? null,
    async reserve(input) {
        const { data, error } = await requireCloudClient()
            .schema('gpxstudio')
            .rpc('begin_file_save', {
                p_file_id: input.fileId,
                p_expected_revision_id: input.expectedRevisionId,
                p_title: input.title,
                p_summary: input.summary,
            })
            .single();
        fail(error);
        if (!data) throw new CloudError('No upload reservation was returned.');
        return data as Reservation;
    },
    async upload(reservation, bytes) {
        if (!activeUser) throw new CloudError('Sign in before saving.');
        bytes = withCloudIdentity(bytes, {
            project: cloudProject,
            ownerId: activeUser.id,
            fileId: reservation.file_id,
            revisionId: reservation.revision_id,
        });
        if (bytes.byteLength > MAX_GPX_BYTES)
            throw new CloudError('The GPX file including cloud identity exceeds 25 MiB.');
        const { error } = await requireCloudClient()
            .storage.from(reservation.bucket_id)
            .upload(reservation.object_path, new Blob([bytes], { type: 'application/gpx+xml' }), {
                contentType: 'application/gpx+xml',
                upsert: false,
            });
        fail(error);
    },
    async complete(revisionId) {
        const { error } = await requireCloudClient()
            .schema('gpxstudio')
            .rpc('complete_file_save', { p_revision_id: revisionId });
        fail(error);
    },
    async discard(reservation) {
        const c = requireCloudClient();
        const { error: removeError } = await c.storage
            .from(reservation.bucket_id)
            .remove([reservation.object_path]);
        fail(removeError);
        const { error } = await c
            .schema('gpxstudio')
            .rpc('cancel_file_save', { p_revision_id: reservation.revision_id });
        fail(error);
    },
    async file(id) {
        const { data, error } = await requireCloudClient()
            .schema('gpxstudio')
            .from('gpxfiles')
            .select('id,title,current_revision_id,updated_at')
            .eq('id', id)
            .is('archived_at', null)
            .single();
        fail(error);
        if (!data?.current_revision_id) throw new CloudError('The cloud file is not available.');
        return data as CloudFile;
    },
    async revision(fileId, revisionId) {
        const { data, error } = await requireCloudClient()
            .schema('gpxstudio')
            .from('gpxfile_revisions')
            .select('id,object_path,byte_size')
            .eq('file_id', fileId)
            .eq('id', revisionId)
            .eq('status', 'ready')
            .single();
        fail(error);
        if (!data) throw new CloudError('The cloud revision is not available.');
        return data as CloudRevision;
    },
    async download(path) {
        const { data, error } = await requireCloudClient().storage.from('gpx-files').download(path);
        fail(error);
        if (!data) throw new CloudError('The saved GPX file could not be downloaded.');
        return data;
    },
};

export async function listCloudFiles(offset = 0): Promise<CloudFile[]> {
    if (!activeUser) throw new CloudError('Sign in to open cloud files.');
    const { data, error } = await requireCloudClient()
        .schema('gpxstudio')
        .from('gpxfiles')
        .select('id,title,current_revision_id,updated_at')
        .eq('owner_id', activeUser.id)
        .is('archived_at', null)
        .not('current_revision_id', 'is', null)
        .order('updated_at', { ascending: false })
        .order('id')
        .range(offset, offset + CLOUD_PAGE_SIZE - 1);
    fail(error);
    return (data ?? []) as CloudFile[];
}

export async function passwordSignIn(email: string, password: string): Promise<void> {
    const { error } = await requireCloudClient().auth.signInWithPassword({ email, password });
    fail(error);
}

export async function providerSignIn(provider: Provider, redirectTo: string): Promise<void> {
    const { error } = await requireCloudClient().auth.signInWithOAuth({
        provider,
        options: { redirectTo },
    });
    fail(error);
}
