<script lang="ts">
    import { withCloudIdentity } from './identity';
    import { cloudProject } from './client';
    import { engine } from '$lib/engine';
    import { loadFiles } from '$lib/actions/file-actions';
    import { boundsManager } from '$lib/state/bounds';
    import { openCollectionEntries } from './open-collection';
    import { allowedEmbeddingBasemaps } from '$lib/components/embedding/embedding';
    import {
        defaultCollectionEmbedConfig,
        parseCollectionEmbedConfig,
        colorPickerValue,
    } from '$lib/data/collection-embed-config';
    import { onMount, onDestroy } from 'svelte';
    import { resolve } from '$app/paths';
    import { Button } from '$lib/components/ui/button';
    import { Input } from '$lib/components/ui/input';
    import { Label } from '$lib/components/ui/label';
    import {
        cloudUser,
        cloudGateway,
        cloudPanel,
        listCloudFiles,
        requireCloudClient,
    } from './client';
    import { CLOUD_PAGE_SIZE, type CloudFile } from './core';
    import {
        myCollections,
        collectionEntries,
        collectionFileUpdates,
        approveCollectionFileUpdate,
        type CollectionFileUpdate,
        collectionMembers,
        collectionInvites,
        createCollection,
        updateCollection,
        submitTrack,
        updateEntry,
        withdrawEntry,
        setMember,
        createInvite,
        revokeInvite,
        getInvitation,
        joinCollection,
        clearInvitation,
        collectionAccount,
        type Collection,
        type CollectionEntry,
        type CollectionMember,
        type Invite,
        type Invitation,
    } from './collections';

    let {
        busy = $bindable(false),
        pendingToken = $bindable<string | null>(null),
        suggestedFile = null,
    }: {
        busy?: boolean;
        pendingToken?: string | null;
        suggestedFile?: CloudFile | null;
    } = $props();
    let collections = $state<Collection[]>([]);
    let selectedId = $state('');
    let panel = $state('settings');
    let loadedCollectionId = '';
    let active = $derived(collections.find((row) => row.id === selectedId));
    let owned = $derived(active?.my_role === 'owner');
    let canSubmit = $derived(
        owned || (active?.my_role === 'contributor' && active.submissions_open)
    );
    let entries = $state<CollectionEntry[]>([]);
    let updates = $state<Record<string, CollectionFileUpdate>>({});
    let selectedEntry = $derived(entries.find((entry) => entry.id === panel));
    let members = $state<CollectionMember[]>([]);
    let invites = $state<Invite[]>([]);
    let files = $state<CloudFile[]>([]);
    let moreFiles = $state(false);
    let libraryOffset = 0;
    let selectedFile = $state('');
    let invitation = $state<Invitation | null>(null);
    let error = $state('');
    let message = $state('');
    let openingProgress = $state('');
    let newTitle = $state('');
    let newSlug = $state('');
    let newDescription = $state('');
    let title = $state('');
    let description = $state('');
    let submissionsOpen = $state(true);
    let embedConfig = $state(defaultCollectionEmbedConfig());
    let embedThickness = $state(2);
    let collectionBasemap = $state('');
    let collectionProjection = $state('');
    let inviteRole = $state('contributor');
    let inviteDays = $state(7);
    let inviteUrl = $state('');
    let disposed = false;

    let mounted = $state(false);
    let initialized = false;
    onMount(() => {
        mounted = true;
    });
    $effect(() => {
        // Auth can mount this panel before its parent sign-in action clears busy.
        if (!mounted || initialized || busy) return;
        initialized = true;
        void run(async (check) => {
            selectedFile = suggestedFile?.id ?? '';
            await reload(check);
            if (pendingToken) {
                const result = await getInvitation(pendingToken);
                check();
                invitation = result;
            }
            await loadLibrary(check);
            if (suggestedFile && canSubmit) panel = 'add';
        });
    });
    onDestroy(() => {
        disposed = true;
        busy = false;
    });
    async function run(action: (check: () => void) => Promise<void>, closeWhenDone = false) {
        if (busy) return;
        busy = true;
        error = '';
        message = '';
        let succeeded = false;
        try {
            const account = collectionAccount();
            const check = () => {
                account();
                if (disposed) throw Error('This view has closed.');
            };
            await action(check);
            check();
            succeeded = true;
        } catch (reason) {
            if (!disposed)
                error = reason instanceof Error ? reason.message : 'The collection request failed.';
        } finally {
            if (!disposed) {
                busy = false;
                openingProgress = '';
            }
        }
        if (succeeded && closeWhenDone && !disposed) cloudPanel.set(undefined);
    }
    async function details(check: () => void) {
        inviteUrl = '';
        const previousIndex = entries.findIndex((entry) => entry.id === panel);
        const collection = collections.find((row) => row.id === selectedId);
        if (!collection) return;
        const changedCollection = loadedCollectionId !== collection.id;
        if (changedCollection) panel = 'settings';
        title = collection.title;
        description = collection.description;
        submissionsOpen = collection.submissions_open;
        embedConfig = parseCollectionEmbedConfig(collection.embed_config);
        embedThickness = Number.parseFloat(embedConfig.track_style.thickness);
        collectionBasemap = embedConfig.basemap ?? '';
        collectionProjection = embedConfig.projection ?? '';
        const [newEntries, newMembers, newInvites, newUpdates] = await Promise.all([
            collectionEntries(collection.id),
            collection.my_role === 'owner' ? collectionMembers(collection.id) : Promise.resolve([]),
            collection.my_role === 'owner' ? collectionInvites(collection.id) : Promise.resolve([]),
            collection.my_role === 'owner'
                ? collectionFileUpdates(collection.id)
                : Promise.resolve([]),
        ]);
        check();
        entries = newEntries;
        updates = Object.fromEntries(newUpdates.map((update) => [update.entry_id, update]));
        loadedCollectionId = collection.id;
        if (
            panel !== 'settings' &&
            panel !== 'add' &&
            !newEntries.some((entry) => entry.id === panel)
        )
            panel =
                newEntries[Math.max(0, Math.min(previousIndex, newEntries.length - 1))]?.id ??
                'settings';
        if (
            panel === 'add' &&
            !(
                collection.my_role === 'owner' ||
                (collection.my_role === 'contributor' && collection.submissions_open)
            )
        )
            panel = 'settings';
        members = newMembers;
        invites = newInvites;
    }
    async function reload(check: () => void, id = selectedId) {
        const result = await myCollections();
        check();
        collections = result;
        selectedId = collections.some((row) => row.id === id) ? id : (collections[0]?.id ?? '');
        await details(check);
    }
    async function loadLibrary(check: () => void, append = false) {
        const result = await listCloudFiles(append ? libraryOffset : 0);
        check();
        libraryOffset = (append ? libraryOffset : 0) + result.length;
        files = append
            ? [...new Map([...files, ...result].map((row) => [row.id, row])).values()]
            : result;
        moreFiles = result.length === CLOUD_PAGE_SIZE;
        if (suggestedFile && !files.some((row) => row.id === suggestedFile.id))
            files = [...files, suggestedFile];
        if (!files.some((row) => row.id === selectedFile)) selectedFile = files[0]?.id ?? '';
    }
    async function create(check: () => void) {
        const id = await createCollection(newTitle, newSlug, newDescription);
        check();
        newTitle = '';
        newSlug = '';
        newDescription = '';
        await reload(check, id);
        message = 'Collection created. Invite contributors when you are ready.';
    }
    async function join(check: () => void) {
        if (!pendingToken) return;
        const id = await joinCollection(pendingToken);
        check();
        clearInvitation();
        pendingToken = null;
        invitation = null;
        await reload(check, id);
        message = 'You have joined the collection.';
    }
    async function submit(check: () => void) {
        if (!active || !selectedFile) return;
        const latest = await cloudGateway.file(selectedFile);
        check();
        await submitTrack(active.id, latest);
        check();
        await details(check);
        panel = entries.find((entry) => entry.file_id === latest.id)?.id ?? 'add';
        message =
            'Saved snapshot submitted. It becomes visible in the public collection after the owner approves it and publishes the collection.';
    }
    async function saveEntry(check: () => void, entry: CollectionEntry) {
        if (!Number.isInteger(entry.position) || entry.position < 0 || entry.position > 2147483647)
            throw Error('Display order must be a non-negative whole number.');
        await updateEntry(entry.id, { caption: entry.caption, position: entry.position });
        check();
        await details(check);
        message = 'Entry details saved.';
    }
    async function openAll(check: () => void) {
        if (!active) return;
        const snapshots = await collectionEntries(active.id);
        check();
        entries = snapshots;
        if (!snapshots.length) throw Error('This collection has no accessible tracks to open.');
        let opened = 0;
        const ids = await openCollectionEntries(snapshots, {
            check,
            download: (path) => cloudGateway.download(path),
            importFile: async (bytes, title) => {
                const entry = snapshots[opened++];
                const identity = {
                    project: cloudProject,
                    ownerId: entry.object_path.split('/')[0],
                    fileId: entry.file_id,
                    revisionId: entry.revision_id,
                };
                return loadFiles([
                    new File([withCloudIdentity(bytes, identity)], `${title}.gpx`, {
                        type: 'application/gpx+xml',
                    }),
                ]);
            },
            progress: (done, total) => {
                openingProgress = `Opening tracks… ${done} / ${total}`;
            },
        });
        check();
        await engine.select(ids);
        check();
        boundsManager.fitBoundsOnLoad(ids);
    }
    function updatedSnapshot(
        entry: CollectionEntry,
        update: CollectionFileUpdate
    ): CollectionEntry {
        return {
            ...entry,
            revision_id: update.revision_id,
            title: update.title,
            byte_size: update.byte_size,
            object_path: update.object_path,
        };
    }
    async function openUpdate(
        check: () => void,
        entry: CollectionEntry,
        update: CollectionFileUpdate
    ) {
        const candidate = updatedSnapshot(entry, update);
        const ids = await openCollectionEntries([candidate], {
            check,
            download: (path) => cloudGateway.download(path),
            importFile: (bytes, title) =>
                loadFiles([
                    new File(
                        [
                            withCloudIdentity(bytes, {
                                project: cloudProject,
                                ownerId: candidate.object_path.split('/')[0],
                                fileId: candidate.file_id,
                                revisionId: candidate.revision_id,
                            }),
                        ],
                        `${title}.gpx`,
                        { type: 'application/gpx+xml' }
                    ),
                ]),
        });
        check();
        await engine.select(ids);
        check();
        boundsManager.fitBoundsOnLoad(ids);
    }
    async function approveUpdate(
        check: () => void,
        entry: CollectionEntry,
        update: CollectionFileUpdate
    ) {
        await approveCollectionFileUpdate(entry, update);
        check();
        await details(check);
        message =
            'Update approved. This collection now includes the reviewed snapshot; other collections keep their versions.';
    }
    async function download(check: () => void, entry: CollectionEntry) {
        const { data, error: failure } = await requireCloudClient()
            .storage.from('gpx-files')
            .download(entry.object_path);
        if (failure) throw failure;
        check();
        if (!data) throw Error('The saved snapshot could not be downloaded.');
        const bytes = withCloudIdentity(new Uint8Array(await data.arrayBuffer()), {
            project: cloudProject,
            ownerId: entry.object_path.split('/')[0],
            fileId: entry.file_id,
            revisionId: entry.revision_id,
        });
        check();
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/gpx+xml' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${entry.title.replace(/[\\/:*?"<>|]/g, '-') || 'track'}.gpx`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    async function copy(value: string) {
        await navigator.clipboard.writeText(value);
        message = 'Copied.';
    }
    function escape(value: string) {
        return value.replace(
            /[&<>"']/g,
            (character) =>
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
                    character
                ]!
        );
    }
    let embedUrl = $derived(
        active
            ? `${locationOrigin()}${resolve('/embed')}?collection=${encodeURIComponent(active.slug)}`
            : ''
    );
    function locationOrigin() {
        return typeof location === 'undefined' ? 'https://gpxstudio.enchart.me' : location.origin;
    }
    let embedCode = $derived(
        active
            ? `<iframe src="${escape(embedUrl)}" title="${escape(active.title)}" width="100%" height="650" loading="lazy" style="border:0"></iframe>`
            : ''
    );
</script>

<section class="collection-editor flex min-h-0 flex-1 flex-col gap-3" aria-label="Collections">
    <div class="flex items-center justify-between gap-2">
        <h3 class="font-semibold">Collections</h3>
        <Button variant="outline" disabled={busy} onclick={() => run((check) => reload(check))}
            >Refresh collections</Button
        >
    </div>
    {#if pendingToken}
        <div class="grid gap-2 rounded-md border p-3">
            {#if invitation}
                <p>Join <strong>{invitation.title}</strong> as a {invitation.role}?</p>
                <p class="text-xs text-muted-foreground">
                    Your profile name will be visible to the collection owner. Joining does not
                    share your private track library.
                </p>
                <Button disabled={busy} onclick={() => run(join)}>Join collection</Button>
            {:else}<p>This invitation is unavailable, expired, or revoked.</p>{/if}
            <Button
                variant="outline"
                disabled={busy}
                onclick={() => {
                    clearInvitation();
                    pendingToken = null;
                    invitation = null;
                }}>Dismiss invitation</Button
            >
        </div>
    {/if}
    <details class="rounded-md border p-3">
        <summary class="cursor-pointer font-medium">Create a collection</summary>
        <form
            class="mt-3 grid gap-2"
            onsubmit={(event) => {
                event.preventDefault();
                void run(create);
            }}
        >
            <Label for="collection-new-title">Title</Label><Input
                id="collection-new-title"
                bind:value={newTitle}
                required
                maxlength={160}
                disabled={busy}
            />
            <Label for="collection-new-slug">URL slug</Label><Input
                id="collection-new-slug"
                bind:value={newSlug}
                required
                maxlength={100}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                placeholder="class-fall-2026"
                disabled={busy}
            />
            <Label for="collection-new-description">Description</Label><textarea
                id="collection-new-description"
                class="rounded-md border bg-background p-2"
                bind:value={newDescription}
                maxlength={5000}
                disabled={busy}
            ></textarea>
            <Button type="submit" disabled={busy}>Create collection</Button>
        </form>
    </details>
    {#if collections.length}
        <Label for="collection-select">Your collections</Label>
        <select
            id="collection-select"
            class="rounded-md border bg-background p-2"
            bind:value={selectedId}
            disabled={busy}
            onchange={() => run(details)}
        >
            {#each collections as collection (collection.id)}<option value={collection.id}
                    >{collection.title} ({collection.my_role})</option
                >{/each}
        </select>
    {:else}<p>You have no collections yet. Create one or follow an invitation link.</p>{/if}
    {#if active}
        <div class="collection-workspace">
            <aside class="collection-sidebar" aria-label="Collection sidebar">
                <nav aria-label="Collection sections" class="grid gap-1 p-2">
                    <button
                        class:chosen={panel === 'settings'}
                        aria-current={panel === 'settings' ? 'page' : undefined}
                        disabled={busy}
                        onclick={() => (panel = 'settings')}>Collection settings</button
                    >
                    <button
                        class:chosen={panel === 'add'}
                        aria-current={panel === 'add' ? 'page' : undefined}
                        disabled={busy || !canSubmit}
                        onclick={() => (panel = 'add')}>Add a track</button
                    >
                </nav>
                <div
                    class="flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground"
                >
                    <span>Tracks ({entries.length})</span>
                    {#if owned}<button
                            type="button"
                            class="text-xs underline underline-offset-2 disabled:opacity-50"
                            aria-label="Check for updates"
                            disabled={busy}
                            onclick={() => run((check) => details(check))}>Check updates</button
                        >{/if}
                </div>
                <nav class="collection-item-list" aria-label="Collection tracks">
                    {#each entries as entry (entry.id)}
                        <button
                            class:chosen={panel === entry.id}
                            aria-current={panel === entry.id ? 'page' : undefined}
                            disabled={busy}
                            onclick={() => (panel = entry.id)}
                        >
                            <span class="track-title">{entry.title}</span>
                            <span class="flex flex-wrap items-center gap-1">
                                <span
                                    class="track-status"
                                    class:approved={entry.approval_status === 'approved'}
                                    >{entry.approval_status === 'approved'
                                        ? 'Approved'
                                        : 'Pending'}</span
                                >
                                {#if owned && updates[entry.id]}<span class="update-badge"
                                        >Update available</span
                                    >{/if}
                            </span>
                        </button>
                    {:else}<p class="p-3 text-sm text-muted-foreground">No tracks yet.</p>{/each}
                </nav>
                <div class="grid gap-2 border-t p-3">
                    <Button disabled={busy || !entries.length} onclick={() => run(openAll, true)}
                        >Open all tracks</Button
                    >
                    {#if openingProgress}<p role="status" class="text-xs">{openingProgress}</p>{/if}
                </div>
            </aside>
            <section
                class="collection-main"
                aria-label={panel === 'settings'
                    ? 'Collection settings'
                    : panel === 'add'
                      ? 'Add a track'
                      : selectedEntry?.title || 'Collection item'}
                aria-busy={busy}
            >
                {#if panel === 'settings'}
                    <div class="grid gap-2 rounded-md border p-3">
                        <h4 class="font-semibold">Collection settings</h4>
                        <p class="text-sm text-muted-foreground">{active.title}</p>
                        <p class="text-xs text-muted-foreground">
                            {active.published_at
                                ? new Date(active.published_at).getTime() > Date.now()
                                    ? 'Scheduled publication'
                                    : 'Published'
                                : 'Draft'} · {active.submissions_open
                                ? 'Submissions open'
                                : 'Submissions closed'}
                        </p>
                        {#if owned}
                            <form
                                class="grid gap-2"
                                onsubmit={(event) => {
                                    event.preventDefault();
                                    void run(async (check) => {
                                        await updateCollection(active!.id, {
                                            title: title.trim(),
                                            description,
                                            submissions_open: submissionsOpen,
                                            embed_config: parseCollectionEmbedConfig({
                                                view: embedConfig.view,
                                                basemap: collectionBasemap,
                                                ...(collectionProjection
                                                    ? { projection: collectionProjection }
                                                    : {}),
                                                track_style: {
                                                    ...embedConfig.track_style,
                                                    thickness: `${embedThickness}px`,
                                                },
                                            }),
                                        });
                                        check();
                                        await reload(check);
                                        message = 'Collection settings saved.';
                                    });
                                }}
                            >
                                <Label for="collection-title">Title</Label><Input
                                    id="collection-title"
                                    bind:value={title}
                                    required
                                    maxlength={160}
                                    disabled={busy}
                                />
                                <Label for="collection-description">Description</Label><textarea
                                    id="collection-description"
                                    class="rounded-md border bg-background p-2"
                                    bind:value={description}
                                    maxlength={5000}
                                    disabled={busy}
                                ></textarea>
                                <label class="flex items-center gap-2"
                                    ><input
                                        type="checkbox"
                                        bind:checked={submissionsOpen}
                                        disabled={busy}
                                    />Accept contributor submissions</label
                                >
                                <fieldset class="grid gap-3 rounded-md border p-3">
                                    <legend class="px-1 font-medium">Embedded view</legend>
                                    <p class="text-xs text-muted-foreground">
                                        These settings apply to the published collection viewer. The
                                        original GPX files keep their own styles.
                                    </p>
                                    <label for="collection-basemap">Background map</label>
                                    <select
                                        id="collection-basemap"
                                        class="rounded-md border bg-background p-2"
                                        bind:value={collectionBasemap}
                                        disabled={busy}
                                    >
                                        <option value="">Studio default</option>
                                        {#each allowedEmbeddingBasemaps as basemap (basemap)}<option
                                                value={basemap}
                                                >{basemap === 'mapboxCustom'
                                                    ? 'Encharted Mapbox style'
                                                    : basemap}</option
                                            >{/each}
                                    </select>
                                    <label for="collection-projection">Map projection</label>
                                    <select
                                        id="collection-projection"
                                        class="rounded-md border bg-background p-2"
                                        bind:value={collectionProjection}
                                        disabled={busy}
                                    >
                                        <option value="">Studio default (Globe)</option>
                                        <option value="globe">Globe</option>
                                        <option value="mercator">Mercator</option>
                                    </select>
                                    <p class="text-xs text-muted-foreground">
                                        Changes the projection while keeping the background map's
                                        layers, colors and labels. Globe becomes flat when zoomed
                                        in.
                                    </p>
                                    <label class="flex items-center gap-2"
                                        ><input
                                            type="checkbox"
                                            bind:checked={embedConfig.view.header}
                                            disabled={busy}
                                        />Show collection header</label
                                    >
                                    <label class="flex items-center gap-2"
                                        ><input
                                            type="checkbox"
                                            bind:checked={embedConfig.view.track_selector}
                                            disabled={busy}
                                        />Show track selector</label
                                    >
                                    <label class="flex items-center gap-2"
                                        ><input
                                            type="checkbox"
                                            bind:checked={embedConfig.view.elevation}
                                            disabled={busy}
                                        />Show elevation and statistics</label
                                    >
                                    <p class="font-medium">Shared track style</p>
                                    <label class="flex items-center gap-2"
                                        ><input
                                            type="checkbox"
                                            bind:checked={embedConfig.track_style.start_mark}
                                            disabled={busy}
                                        />Show track start markers</label
                                    >
                                    <label class="flex items-center gap-2"
                                        ><input
                                            type="checkbox"
                                            bind:checked={embedConfig.track_style.end_mark}
                                            disabled={busy}
                                        />Show track end markers</label
                                    >
                                    <div class="grid gap-2 sm:grid-cols-3">
                                        <div class="grid gap-1">
                                            <Label for="embed-track-color">Track color</Label>
                                            <div class="flex items-center gap-2">
                                                <Input
                                                    id="embed-track-color"
                                                    bind:value={embedConfig.track_style.color}
                                                    pattern={'#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?'}
                                                    title="Hex color, e.g. #fff or #ffffff"
                                                    maxlength={7}
                                                    required
                                                    disabled={busy}
                                                    class="min-w-0"
                                                />
                                                <input
                                                    aria-label="Pick track color"
                                                    type="color"
                                                    class="h-9 w-10 shrink-0 rounded-md border"
                                                    value={colorPickerValue(
                                                        embedConfig.track_style.color
                                                    )}
                                                    oninput={(event) => {
                                                        embedConfig.track_style.color =
                                                            event.currentTarget.value;
                                                    }}
                                                    disabled={busy}
                                                />
                                            </div>
                                        </div>
                                        <div class="grid gap-1">
                                            <Label for="embed-track-thickness">Thickness (px)</Label
                                            ><Input
                                                id="embed-track-thickness"
                                                type="number"
                                                min={0.5}
                                                max={20}
                                                step="any"
                                                bind:value={embedThickness}
                                                required
                                                disabled={busy}
                                            />
                                        </div>
                                        <div class="grid gap-1">
                                            <Label for="embed-track-opacity">Opacity (0–1)</Label
                                            ><Input
                                                id="embed-track-opacity"
                                                type="number"
                                                min={0}
                                                max={1}
                                                step="any"
                                                bind:value={embedConfig.track_style.opacity}
                                                required
                                                disabled={busy}
                                            />
                                        </div>
                                    </div>
                                </fieldset>
                                <Button type="submit" variant="outline" disabled={busy}
                                    >Save collection settings</Button
                                >
                            </form>
                            <p class="text-xs text-muted-foreground">
                                Publishing makes approved snapshots available without signing in.
                                Pending entries and later personal edits stay private.
                            </p>
                            <Button
                                disabled={busy}
                                onclick={() =>
                                    run(async (check) => {
                                        await updateCollection(active!.id, {
                                            published_at: active!.published_at
                                                ? null
                                                : new Date().toISOString(),
                                        });
                                        check();
                                        await reload(check);
                                    })}
                                >{active.published_at
                                    ? 'Unpublish collection'
                                    : 'Publish approved tracks'}</Button
                            >
                            <Label for="collection-embed-code">Read-only embed code</Label><textarea
                                id="collection-embed-code"
                                class="rounded-md border bg-background p-2 text-xs"
                                readonly
                                value={embedCode}
                                rows={3}
                            ></textarea>
                            <div class="flex flex-wrap gap-2">
                                <Button
                                    variant="outline"
                                    disabled={busy}
                                    onclick={() => run(() => copy(embedCode))}
                                    >Copy embed code</Button
                                ><Button
                                    variant="outline"
                                    href={embedUrl}
                                    target="_blank"
                                    rel="noopener noreferrer">Open published viewer</Button
                                >
                            </div>
                        {:else}<p class="text-sm">{active.description}</p>{/if}
                    </div>
                    {#if owned}
                        <details class="rounded-md border p-3">
                            <summary class="cursor-pointer font-medium"
                                >Contributors and invitations</summary
                            >
                            <form
                                class="mt-3 grid gap-2"
                                onsubmit={(event) => {
                                    event.preventDefault();
                                    void run(async (check) => {
                                        const result = await createInvite(
                                            active!.id,
                                            inviteRole,
                                            inviteDays * 24
                                        );
                                        check();
                                        const value = new URL(resolve('/app'), location.origin);
                                        value.searchParams.set('join', result.token);
                                        const latest = await collectionInvites(active!.id);
                                        check();
                                        inviteUrl = value.href;
                                        invites = latest;
                                    });
                                }}
                            >
                                <Label for="invite-role">Invitation role</Label><select
                                    id="invite-role"
                                    class="rounded-md border bg-background p-2"
                                    bind:value={inviteRole}
                                    disabled={busy}
                                    ><option value="contributor">Contributor: submit tracks</option
                                    ><option value="viewer">Viewer: view approved tracks</option
                                    ></select
                                >
                                <Label for="invite-days">Valid for (days)</Label><Input
                                    id="invite-days"
                                    type="number"
                                    bind:value={inviteDays}
                                    min={1}
                                    max={30}
                                    step={1}
                                    required
                                    disabled={busy}
                                />
                                <Button type="submit" disabled={busy}>Create join link</Button>
                            </form>
                            {#if inviteUrl}<div class="mt-3 grid gap-2">
                                    <Label for="invite-url">New join link (copy it now)</Label
                                    ><Input id="invite-url" readonly value={inviteUrl} /><Button
                                        variant="outline"
                                        disabled={busy}
                                        onclick={() => run(() => copy(inviteUrl))}
                                        >Copy join link</Button
                                    >
                                </div>{/if}
                            <p class="my-3 text-xs text-muted-foreground">
                                Anyone with a valid link can join its role. Revoking a link stops
                                new joins; existing members remain. Remove a member below to stop
                                their submissions, and remove their entries separately if needed.
                            </p>
                            <ul class="grid gap-2">
                                {#each invites as invite (invite.id)}<li
                                        class="flex flex-wrap items-center justify-between gap-2"
                                    >
                                        <span
                                            >{invite.role} · {invite.revoked_at
                                                ? 'Revoked'
                                                : new Date(invite.expires_at).getTime() <=
                                                    Date.now()
                                                  ? 'Expired'
                                                  : `Expires ${new Date(invite.expires_at).toLocaleDateString()}`}
                                            · {invite.use_count} joins</span
                                        >{#if !invite.revoked_at}<Button
                                                variant="outline"
                                                disabled={busy}
                                                onclick={() =>
                                                    run(async (check) => {
                                                        await revokeInvite(invite.id);
                                                        check();
                                                        inviteUrl = '';
                                                        await details(check);
                                                    })}>Revoke link</Button
                                            >{/if}
                                    </li>{/each}
                            </ul>
                            <h5 class="mt-4 font-medium">Members</h5>
                            <ul class="mt-2 grid gap-2">
                                {#each members as member (member.user_id)}<li
                                        class="flex flex-wrap items-center gap-2"
                                    >
                                        <span class="grow">{member.display_name}</span><select
                                            aria-label={`Role for ${member.display_name}`}
                                            class="rounded-md border bg-background p-2"
                                            value={member.role}
                                            disabled={busy}
                                            onchange={(event) => {
                                                const role = event.currentTarget.value;
                                                void run(async (check) => {
                                                    await setMember(
                                                        active!.id,
                                                        member.user_id,
                                                        role
                                                    );
                                                    check();
                                                    await details(check);
                                                });
                                            }}
                                            ><option value="contributor">Contributor</option><option
                                                value="viewer">Viewer</option
                                            ></select
                                        ><Button
                                            variant="outline"
                                            disabled={busy}
                                            onclick={() =>
                                                run(async (check) => {
                                                    await setMember(
                                                        active!.id,
                                                        member.user_id,
                                                        null
                                                    );
                                                    check();
                                                    await details(check);
                                                })}>Remove member</Button
                                        >
                                    </li>{:else}<li>No members have joined yet.</li>{/each}
                            </ul>
                        </details>
                    {/if}
                {:else if panel === 'add'}
                    <h4 class="font-semibold">Add a track</h4>
                    {#if canSubmit}
                        <form
                            class="grid gap-2 rounded-md border p-3"
                            onsubmit={(event) => {
                                event.preventDefault();
                                void run(submit);
                            }}
                        >
                            <Label for="collection-track">Add a track from your cloud library</Label
                            >
                            <select
                                id="collection-track"
                                class="rounded-md border bg-background p-2"
                                bind:value={selectedFile}
                                disabled={busy}
                            >
                                <option value="" disabled>Choose a saved track</option>
                                {#each files as file (file.id)}<option value={file.id}
                                        >{file.title}</option
                                    >{/each}
                            </select>
                            <p class="text-xs text-muted-foreground">
                                Submits the latest saved snapshot. Save local edits to cloud first.
                                Editing the personal file later does not change this submission.
                            </p>
                            <div class="flex flex-wrap gap-2">
                                <Button type="submit" disabled={busy || !selectedFile}
                                    >Submit saved track</Button
                                >
                                <Button
                                    variant="outline"
                                    disabled={busy}
                                    onclick={() => run((check) => loadLibrary(check))}
                                    >Refresh tracks</Button
                                >
                                {#if moreFiles}<Button
                                        variant="outline"
                                        disabled={busy}
                                        onclick={() => run((check) => loadLibrary(check, true))}
                                        >More tracks</Button
                                    >{/if}
                            </div>
                        </form>
                    {/if}

                    {#if !canSubmit}<p class="text-sm text-muted-foreground">
                            You cannot submit tracks to this collection.
                        </p>{/if}
                {:else}
                    <ul class="grid gap-3">
                        {#each selectedEntry ? [selectedEntry] : [] as entry (entry.id)}
                            <li class="grid gap-2 rounded-md border p-3">
                                <div class="flex flex-wrap justify-between gap-2">
                                    <strong>{entry.title}</strong><span
                                        >{entry.approval_status}</span
                                    >
                                </div>
                                {#if owned}<p class="text-xs text-muted-foreground">
                                        Submitted by {entry.added_by === $cloudUser?.id
                                            ? 'you'
                                            : members.find(
                                                  (member) => member.user_id === entry.added_by
                                              )?.display_name ||
                                              `former member ${entry.added_by.slice(0, 8)}`}
                                    </p>{/if}
                                {#if owned && updates[entry.id]}
                                    {@const update = updates[entry.id]}
                                    <aside
                                        aria-label="Available track update"
                                        class="grid gap-3 rounded-md border border-primary/30 bg-muted/40 p-3"
                                    >
                                        <h5 class="font-semibold">Update available</h5>
                                        <p class="text-sm">
                                            The cloud file has a newer snapshot. This collection
                                            keeps the included version until you approve the update.
                                        </p>
                                        <p class="text-sm">
                                            <strong>{update.title}</strong><br />Saved {new Date(
                                                update.committed_at
                                            ).toLocaleString()} · {(
                                                update.byte_size / 1024
                                            ).toFixed(1)} KiB
                                        </p>
                                        <div class="flex flex-wrap gap-2">
                                            <Button
                                                variant="outline"
                                                disabled={busy}
                                                onclick={() =>
                                                    run((check) =>
                                                        download(
                                                            check,
                                                            updatedSnapshot(entry, update)
                                                        )
                                                    )}>Download update</Button
                                            >
                                            <Button
                                                variant="outline"
                                                disabled={busy}
                                                onclick={() =>
                                                    run(
                                                        (check) => openUpdate(check, entry, update),
                                                        true
                                                    )}>Open update in editor</Button
                                            >
                                            <Button
                                                disabled={busy}
                                                onclick={() =>
                                                    run((check) =>
                                                        approveUpdate(check, entry, update)
                                                    )}>Approve update</Button
                                            >
                                        </div>
                                    </aside>
                                {/if}
                                {#if owned}
                                    <form
                                        class="grid gap-2"
                                        onsubmit={(event) => {
                                            event.preventDefault();
                                            void run((check) => saveEntry(check, entry));
                                        }}
                                    >
                                        <Label for={`caption-${entry.id}`}>Caption</Label><Input
                                            id={`caption-${entry.id}`}
                                            bind:value={entry.caption}
                                            maxlength={2000}
                                            disabled={busy}
                                        />
                                        <Label for={`position-${entry.id}`}
                                            >Display order (lower first)</Label
                                        ><Input
                                            id={`position-${entry.id}`}
                                            type="number"
                                            bind:value={entry.position}
                                            min={0}
                                            max={2147483647}
                                            step={1}
                                            required
                                            disabled={busy}
                                        />
                                        <Button variant="outline" type="submit" disabled={busy}
                                            >Save entry details</Button
                                        >
                                    </form>
                                {:else if entry.caption}<p>{entry.caption}</p>{/if}
                                <div class="flex flex-wrap gap-2">
                                    <Button
                                        variant="outline"
                                        disabled={busy}
                                        onclick={() => run((check) => download(check, entry))}
                                        >Download included snapshot</Button
                                    >
                                    {#if owned}<Button
                                            disabled={busy}
                                            onclick={() =>
                                                run(async (check) => {
                                                    await updateEntry(entry.id, {
                                                        approval_status:
                                                            entry.approval_status === 'approved'
                                                                ? 'pending'
                                                                : 'approved',
                                                    });
                                                    check();
                                                    await details(check);
                                                })}
                                            >{entry.approval_status === 'approved'
                                                ? 'Return to pending'
                                                : 'Approve snapshot'}</Button
                                        >{/if}
                                    {#if owned || entry.added_by === $cloudUser?.id}<Button
                                            variant="outline"
                                            disabled={busy}
                                            onclick={() =>
                                                run(async (check) => {
                                                    await withdrawEntry(entry.id);
                                                    check();
                                                    await details(check);
                                                    message =
                                                        'Submission removed. The personal cloud file is unchanged.';
                                                })}
                                            >{owned
                                                ? 'Remove submission'
                                                : 'Withdraw submission'}</Button
                                        >{/if}
                                </div>
                            </li>
                        {:else}<li>Choose a track in the sidebar.</li>{/each}
                    </ul>
                {/if}
            </section>
        </div>
    {/if}
    {#if error}<p role="alert" class="text-destructive break-words">{error}</p>{/if}
    {#if message}<p role="status">{message}</p>{/if}
</section>

<style>
    .collection-workspace {
        display: grid;
        grid-template-columns: 14rem minmax(0, 1fr);
        flex: 1;
        min-height: 0;
        overflow: hidden;
        border: 1px solid var(--border);
        border-radius: 0.5rem;
    }
    .collection-sidebar {
        display: flex;
        flex-direction: column;
        min-height: 0;
        min-width: 0;
        border-right: 1px solid var(--border);
        background: color-mix(in srgb, var(--muted) 30%, transparent);
    }
    .collection-sidebar nav button {
        width: 100%;
        padding: 0.65rem 0.75rem;
        border-radius: 0.375rem;
        text-align: left;
        font-size: 0.875rem;
        line-height: 1.35;
        cursor: pointer;
    }
    .collection-sidebar nav button:hover:not(:disabled) {
        background: var(--accent);
    }
    .collection-sidebar nav button:focus-visible {
        outline: 2px solid var(--ring);
        outline-offset: -2px;
    }
    .collection-sidebar nav button:disabled {
        opacity: 0.5;
        cursor: default;
    }
    .collection-sidebar nav button.chosen {
        background: var(--secondary);
        color: var(--secondary-foreground);
        box-shadow: inset 3px 0 0 var(--primary);
    }
    .collection-item-list {
        min-height: 0;
        flex: 1;
        overflow-y: auto;
        padding: 0 0.5rem 0.5rem;
    }
    .collection-item-list button {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.3rem;
        margin-bottom: 0.25rem;
    }
    .track-title {
        overflow-wrap: anywhere;
    }
    .track-status {
        display: inline-flex;
        border: 1px solid var(--border);
        border-radius: 9999px;
        padding: 0.1rem 0.45rem;
        color: var(--muted-foreground);
        font-size: 0.65rem;
        line-height: 1.3;
    }
    .update-badge {
        border-radius: 0.25rem;
        padding: 0.15rem 0.4rem;
        background: var(--primary);
        color: var(--primary-foreground);
        font-size: 0.65rem;
        line-height: 1.3;
    }
    .track-status.approved {
        color: var(--foreground);
        background: var(--background);
    }
    .collection-main {
        min-width: 0;
        min-height: 0;
        overflow-y: auto;
        padding: 1rem;
        display: flex;
        flex-direction: column;
        gap: 1rem;
    }
    @media (max-width: 639px) {
        .collection-workspace {
            grid-template-columns: 8.5rem minmax(0, 1fr);
        }
        .collection-sidebar nav button {
            padding: 0.5rem;
            font-size: 0.8rem;
        }
        .collection-main {
            padding: 0.75rem;
        }
    }
</style>
