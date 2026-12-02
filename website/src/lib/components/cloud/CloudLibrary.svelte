<script lang="ts">
    import CollectionsPanel from './CollectionsPanel.svelte';
    import { captureInvitation } from './collections';
    import { onMount } from 'svelte';
    import { get } from 'svelte/store';
    import { resolve } from '$app/paths';
    import * as Dialog from '$lib/components/ui/dialog';
    import { Button } from '$lib/components/ui/button';
    import { Input } from '$lib/components/ui/input';
    import { Label } from '$lib/components/ui/label';
    import { Cloud } from '@lucide/svelte';
    import { engine } from '$lib/engine';
    import { loadFiles } from '$lib/actions/file-actions';
    import { selectedFileIds } from '$lib/engine/selection-helpers';
    import {
        CloudLinks,
        CLOUD_PAGE_SIZE,
        openCloudFile,
        saveCloudDraft,
        type CloudFile,
    } from './core';
    import {
        cloudConfigured,
        cloudGateway,
        cloudPanel,
        cloudProject,
        cloudProviders,
        cloudUser,
        initializeCloud,
        listCloudFiles,
        passwordSignIn,
        providerSignIn,
        requireCloudClient,
    } from './client';

    const { files, selection } = engine;
    let links: CloudLinks;
    let pendingToken = $state<string | null>(null);
    let suggestedFile = $state<CloudFile | null>(null);
    let ready = $state(false);
    let busy = $state(false);
    let error = $state('');
    let message = $state('');
    let email = $state('');
    let password = $state('');
    let localId = $state('');
    let title = $state('');
    let savedFiles = $state<CloudFile[]>([]);
    let more = $state(false);
    let request = 0;
    let previousOwner: string | undefined;
    let previousPanel: string | undefined;
    let libraryOwner: string | undefined;

    onMount(() => {
        let storage: Storage | undefined;
        try {
            storage = localStorage;
        } catch {
            /* Memory-only links remain available. */
        }
        links = new CloudLinks(cloudProject, storage);
        pendingToken = captureInvitation();
        if (pendingToken) cloudPanel.set('collections');
        else if (new URL(location.href).searchParams.has('code')) cloudPanel.set('account');
        initializeCloud()
            .then(() => {
                ready = true;
            })
            .catch(showError);
    });

    function showError(reason: unknown) {
        error =
            reason instanceof Error
                ? reason.message
                : 'The request failed. Your local drafts have been kept.';
    }
    async function run(action: () => Promise<void>) {
        if (busy) return;
        busy = true;
        error = '';
        message = '';
        try {
            await action();
        } catch (reason) {
            showError(reason);
        } finally {
            busy = false;
        }
    }
    function chooseLocal(id: string) {
        localId = id;
        const store = get(files).get(id);
        title = store ? get(store).structure.name || 'Untitled track' : '';
    }
    async function refresh(append = false) {
        const owner = get(cloudUser)?.id;
        const current = ++request;
        const page = await listCloudFiles(append ? savedFiles.length : 0);
        if (current !== request || get(cloudUser)?.id !== owner) return;
        savedFiles = append ? [...savedFiles, ...page] : page;
        more = page.length === CLOUD_PAGE_SIZE;
    }
    $effect(() => {
        const owner = $cloudUser?.id;
        const panel = $cloudPanel;
        const ownerChanged = owner !== previousOwner;
        const panelChanged = panel !== previousPanel;
        if (ownerChanged) {
            previousOwner = owner;
            suggestedFile = null;
            libraryOwner = undefined;
            ++request;
            savedFiles = [];
            more = false;
            error = '';
            message = '';
            password = '';
        }
        if (panel && panel !== previousPanel) {
            error = '';
            message = '';
            if (panel === 'save')
                chooseLocal(selectedFileIds(get(selection))[0] || [...get(files).keys()][0] || '');
        }
        previousPanel = panel;
        if (panel === 'open' && owner && ready && (libraryOwner !== owner || panelChanged)) {
            libraryOwner = owner;
            void run(() => refresh());
        }
    });

    async function save() {
        const owner = get(cloudUser)?.id;
        const store = get(files).get(localId);
        if (!store) throw new Error('Choose a local draft to save.');
        const bytes = await engine.exportFile(localId);
        if (get(cloudUser)?.id !== owner)
            throw new Error('The signed-in account changed. Please try again.');
        if (!bytes) throw new Error('This draft could not be exported.');
        const result = await saveCloudDraft(cloudGateway, links, { localId, title, bytes });
        message = result.persisted
            ? 'Snapshot saved to your private cloud library. Further edits stay local until you save again.'
            : 'Snapshot saved. This browser could not remember its cloud link; reopening the cloud file before another save avoids a duplicate.';
    }
    async function open(id: string) {
        const result = await openCloudFile(cloudGateway, links, id, (bytes, name) =>
            loadFiles([new File([bytes], `${name}.gpx`, { type: 'application/gpx+xml' })])
        );
        message = result.persisted
            ? 'Opened as a new local copy. Your other drafts have been kept.'
            : 'Opened as a new local copy. Cloud links are available for this session only.';
    }
    async function signOut() {
        const { error: failure } = await requireCloudClient().auth.signOut({ scope: 'local' });
        if (failure) throw failure;
        message = 'Signed out. Your local drafts are still here.';
    }
</script>

<Button
    variant="ghost"
    class="h-fit px-3 py-0.5"
    aria-label="Cloud files"
    onclick={() => cloudPanel.set('account')}
>
    <Cloud size="18" /><span class="hidden md:block">Cloud</span>
</Button>

<Dialog.Root
    open={$cloudPanel !== undefined}
    onOpenChange={(open) => {
        if (!open && !busy) cloudPanel.set(undefined);
    }}
>
    <Dialog.Content class="sm:max-w-3xl max-h-[85dvh] overflow-y-auto" showCloseButton={!busy}>
        <Dialog.Header>
            <Dialog.Title>Enchart cloud files</Dialog.Title>
            <Dialog.Description
                >Your drafts stay in this browser. Save a snapshot to your private library when you
                choose.</Dialog.Description
            >
        </Dialog.Header>
        {#if !cloudConfigured}
            <p>Cloud saving has not been configured for this installation.</p>
        {:else if !ready && !error}
            <p role="status">Checking your account…</p>
        {:else if !$cloudUser}
            {#if pendingToken}<p>Sign in to review and accept your collection invitation.</p>{/if}
            <form
                class="grid gap-3"
                onsubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                        await passwordSignIn(email.trim(), password);
                        password = '';
                    });
                }}
            >
                <Label for="cloud-email">Email</Label>
                <Input
                    id="cloud-email"
                    type="email"
                    autocomplete="username"
                    bind:value={email}
                    required
                    disabled={busy}
                />
                <Label for="cloud-password">Password</Label>
                <Input
                    id="cloud-password"
                    type="password"
                    autocomplete="current-password"
                    bind:value={password}
                    required
                    disabled={busy}
                />
                <Button type="submit" disabled={busy}>Sign in</Button>
            </form>
            {#each cloudProviders as provider (provider)}
                <Button
                    variant="outline"
                    disabled={busy}
                    onclick={() =>
                        run(() =>
                            providerSignIn(provider, new URL(resolve('/app'), location.origin).href)
                        )}
                >
                    Continue with {provider === 'github'
                        ? 'GitHub'
                        : provider === 'google'
                          ? 'Google'
                          : 'Apple'}
                </Button>
            {/each}
            <a class="underline" href="https://enchart.me" target="_blank" rel="noopener noreferrer"
                >Create or manage your Enchart account</a
            >
        {:else}
            <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="min-w-0 break-all">{$cloudUser.email || 'Signed in'}</p>
                <Button variant="outline" disabled={busy} onclick={() => run(signOut)}
                    >Sign out</Button
                >
            </div>
            <div class="flex flex-wrap gap-2">
                <Button
                    variant={$cloudPanel === 'save' ? 'default' : 'outline'}
                    disabled={busy}
                    onclick={() => cloudPanel.set('save')}>Save a draft</Button
                >
                <Button
                    variant={$cloudPanel === 'open' ? 'default' : 'outline'}
                    disabled={busy}
                    onclick={() => cloudPanel.set('open')}>Open saved tracks</Button
                >
                <Button
                    variant={$cloudPanel === 'collections' ? 'default' : 'outline'}
                    disabled={busy}
                    onclick={() => {
                        suggestedFile = null;
                        cloudPanel.set('collections');
                    }}>Collections</Button
                >
            </div>
            {#if $cloudPanel === 'collections'}
                {#key $cloudUser.id}<CollectionsPanel
                        bind:busy
                        bind:pendingToken
                        {suggestedFile}
                    />{/key}
            {:else if $cloudPanel === 'save'}
                <form
                    class="grid gap-3"
                    onsubmit={(event) => {
                        event.preventDefault();
                        void run(save);
                    }}
                >
                    <Label for="cloud-draft">Local draft (whole file)</Label>
                    <select
                        id="cloud-draft"
                        class="w-full rounded-md border bg-background p-2"
                        value={localId}
                        onchange={(event) => chooseLocal(event.currentTarget.value)}
                        disabled={busy}
                    >
                        <option value="" disabled>Choose a draft</option>
                        {#each [...$files.entries()] as [id, file] (id)}
                            <option value={id}
                                >{get(file).structure.name || 'Untitled track'}</option
                            >
                        {/each}
                    </select>
                    <Label for="cloud-title">Cloud title</Label>
                    <Input
                        id="cloud-title"
                        bind:value={title}
                        maxlength={160}
                        required
                        disabled={busy}
                    />
                    <p class="text-muted-foreground text-xs">
                        An opened or previously saved draft updates its cloud file. A new draft
                        creates a new file. Saving does not add a track to a collection.
                    </p>
                    <Button type="submit" disabled={busy || !localId}>Save snapshot to cloud</Button
                    >
                </form>
            {:else if $cloudPanel === 'open'}
                <Button variant="outline" disabled={busy} onclick={() => run(() => refresh())}
                    >Refresh library</Button
                >
                <p class="text-xs text-muted-foreground">Each track opens as a new local copy.</p>
                <ul class="grid gap-2">
                    {#each savedFiles as file (file.id)}
                        <li class="flex items-center justify-between gap-3 rounded-md border p-2">
                            <div class="min-w-0">
                                <p class="break-words">{file.title}</p>
                                <p class="text-muted-foreground text-xs">
                                    {new Date(file.updated_at).toLocaleString()}
                                </p>
                            </div>
                            <Button
                                variant="outline"
                                disabled={busy}
                                onclick={() => run(() => open(file.id))}>Open</Button
                            >
                            <Button
                                variant="outline"
                                disabled={busy}
                                onclick={() => {
                                    suggestedFile = file;
                                    cloudPanel.set('collections');
                                }}>Add to collection…</Button
                            >
                        </li>
                    {:else}<li>No saved tracks loaded. Refresh to check your library.</li>{/each}
                </ul>
                {#if more}<Button
                        variant="outline"
                        disabled={busy}
                        onclick={() => run(() => refresh(true))}>Load more</Button
                    >{/if}
            {/if}
        {/if}
        {#if busy}<p role="status">Working…</p>{/if}
        {#if error}<p role="alert" class="text-destructive break-words">{error}</p>{/if}
        {#if message}<p role="status" class="break-words">{message}</p>{/if}
    </Dialog.Content>
</Dialog.Root>
