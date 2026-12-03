<script lang="ts">
    import {
        defaultCollectionEmbedConfig,
        parseCollectionEmbedConfig,
    } from '$lib/data/collection-embed-config';
    import { collectionTrackStyle } from '$lib/components/map/gpx-layer/collection-track-style';

    import { onMount, onDestroy, tick } from 'svelte';
    import { get } from 'svelte/store';
    import { map } from '$lib/components/map/map';
    import { resolve } from '$app/paths';
    import { Button } from '$lib/components/ui/button';
    import Map from '$lib/components/map/Map.svelte';
    import GPXLayers from '$lib/components/map/gpx-layer/GPXLayers.svelte';
    import GPXStatistics from '$lib/components/GPXStatistics.svelte';
    import ElevationProfile from '$lib/components/elevation-profile/ElevationProfile.svelte';
    import { engine } from '$lib/engine';
    import { settings } from '$lib/state/settings';
    import {
        hoveredPoint,
        hoveredTrackpoint,
        slicedStatistics,
    } from '$lib/state/selection-statistics';
    import { boundsManager } from '$lib/state/bounds';
    import { loadFiles } from '$lib/actions/file-actions';
    import { writable } from 'svelte/store';
    import {
        publishedCollection,
        importPublishedCollection,
        type PublishedCollection,
        type PublishedTrack,
    } from './collection-viewer';
    import { allowedEmbeddingBasemaps } from './embedding';
    import { defaultBasemap } from '$lib/data/layers';

    let { slug }: { slug: string } = $props();
    const { statistics } = engine;
    const additionalDatasets = writable<string[]>([]);
    const elevationFill = writable<'slope' | 'surface' | 'highway' | undefined>(undefined);
    let collection = $state<PublishedCollection>();
    let tracks = $state<{ id: string; track: PublishedTrack }[]>([]);
    let embedConfig = $state(defaultCollectionEmbedConfig());
    let selected = $state('all');
    let loading = $state(true);
    let ready = $state(false);
    let error = $state('');
    let progress = $state('');
    let controller: AbortController | undefined;
    let mounted = false;
    let waitingForMap: (() => void) | undefined;
    let viewerActive = $state(false);

    onMount(() => {
        // A client-side navigation from the editor must reset its singleton before using a viewer.
        if (engine.storageIsOpen) {
            location.reload();
            return;
        }
        mounted = true;
        viewerActive = true;
        // No auth initialization, editor storage or file-list editing controls in this view.
        settings.initialize();
        void refresh();
    });
    onDestroy(() => {
        mounted = false;
        controller?.abort();
        collectionTrackStyle.set(undefined);
        waitingForMap?.();
    });
    async function refresh() {
        controller?.abort();
        waitingForMap?.();
        waitingForMap = undefined;
        controller = new AbortController();
        const signal = controller.signal;
        loading = true;
        ready = false;
        error = '';
        progress = '';
        tracks = [];
        selected = 'all';
        try {
            await engine.ready;
            signal.throwIfAborted();
            await engine.deleteAll();
            const result = await publishedCollection(slug, fetch, signal);
            if (!mounted) return;
            collection = result;
            embedConfig = parseCollectionEmbedConfig(result.embed_config);
            const basemap = embedConfig.basemap;
            settings.currentBasemap.set(
                basemap && allowedEmbeddingBasemaps.includes(basemap) ? basemap : defaultBasemap
            );
            collectionTrackStyle.set(embedConfig.track_style);
            const loaded = await importPublishedCollection(
                result,
                (bytes, title) =>
                    loadFiles([new File([bytes], `${title}.gpx`, { type: 'application/gpx+xml' })]),
                {
                    signal,
                    progress: (done, total) => {
                        if (mounted) progress = `Loading tracks: ${done}/${total}`;
                    },
                }
            );
            signal.throwIfAborted();
            if (!mounted) return;
            tracks = loaded;
            await engine.select(tracks.map((row) => row.id));
            ready = true;
            loading = false;
            await tick();
            signal.throwIfAborted();
            if (mounted) fitTracks(tracks.map((row) => row.id));
        } catch (reason) {
            if (mounted && !signal.aborted)
                error =
                    reason instanceof Error
                        ? reason.message
                        : 'The collection could not be loaded.';
        } finally {
            if (mounted && !signal.aborted) loading = false;
        }
    }
    function fitTracks(ids: string[]) {
        waitingForMap?.();
        waitingForMap = undefined;
        const activeMap = get(map);
        if (activeMap) {
            activeMap.resize();
            boundsManager.fitBoundsOnLoad(ids);
        } else
            waitingForMap = map.subscribe((loadedMap) => {
                if (!loadedMap) return;
                loadedMap.resize();
                boundsManager.fitBoundsOnLoad(ids);
                waitingForMap?.();
                waitingForMap = undefined;
            });
    }
    async function select() {
        const ids = selected === 'all' ? tracks.map((track) => track.id) : [selected];
        await engine.select(ids);
        fitTracks(ids);
    }
</script>

<div
    class="absolute inset-0 flex flex-col bg-background text-foreground"
    role="region"
    aria-label={collection?.title || 'GPX collection'}
>
    {#if embedConfig.view.header}
        <header class="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b p-3">
            <div class="min-w-0">
                <h1 class="font-semibold break-words">{collection?.title || 'GPX collection'}</h1>
                <p class="text-xs text-muted-foreground">Read-only collection</p>
            </div>
            <div class="flex flex-wrap gap-2">
                <Button variant="outline" disabled={loading} onclick={refresh}>Refresh</Button>
                {#if ready && tracks.length}<Button
                        variant="outline"
                        href={`${resolve('/app')}?collection=${encodeURIComponent(slug)}`}
                        target="_blank"
                        rel="noopener noreferrer">Open copies in editor</Button
                    >{/if}
            </div>
        </header>
        {#if collection?.description}<p class="shrink-0 px-3 pt-2 text-sm whitespace-pre-wrap">
                {collection.description}
            </p>{/if}
    {/if}
    {#if embedConfig.view.track_selector && tracks.length}
        <div class="shrink-0 p-3">
            <label class="sr-only" for="collection-view-track">Track</label><select
                id="collection-view-track"
                class="w-full rounded-md border bg-background p-2 text-sm"
                bind:value={selected}
                onchange={select}
            >
                <option value="all">All {tracks.length} tracks</option
                >{#each tracks as item (item.id)}<option value={item.id}
                        >{item.track.title}{item.track.caption
                            ? ` — ${item.track.caption}`
                            : ''}</option
                    >{/each}
            </select>
        </div>
    {/if}
    {#if loading}<p role="status" class="p-4">{progress || 'Loading collection…'}</p>{/if}
    {#if error}<p role="alert" class="p-4 text-destructive">{error}</p>{/if}
    {#if ready && !tracks.length}<p class="p-4">This collection has no approved tracks yet.</p>{/if}
    {#if viewerActive}
        <div class="grow min-h-40 relative">
            <Map
                class="h-full"
                geocoder={false}
                geolocate={false}
                hash={false}
                projection={embedConfig.projection ?? 'globe'}
            /><GPXLayers />
        </div>
        {#if ready && tracks.length && embedConfig.view.elevation}<div
                class="shrink-0 flex gap-2 p-2"
                style="height: min(200px, 30dvh)"
            >
                <GPXStatistics {statistics} {slicedStatistics} orientation="vertical" />
                <ElevationProfile
                    {statistics}
                    {slicedStatistics}
                    {hoveredPoint}
                    {hoveredTrackpoint}
                    {additionalDatasets}
                    {elevationFill}
                    showControls={false}
                />
            </div>{/if}
    {/if}
</div>
