<script lang="ts">
    import { page } from '$app/state';
    import { onMount } from 'svelte';
    import CollectionEmbedding from '$lib/components/embedding/CollectionEmbedding.svelte';
    import Embedding from '$lib/components/embedding/Embedding.svelte';
    import {
        getMergedEmbeddingOptions,
        type EmbeddingOptions,
    } from '$lib/components/embedding/embedding';

    let collectionSlug = $state<string | null>(null);
    let collectionElevation = $state(true);
    let collectionBasemap = $state<string | undefined>();
    let embeddingOptions = $state<EmbeddingOptions | undefined>();

    onMount(() => {
        collectionSlug = page.url.searchParams.get('collection');
        collectionElevation = page.url.searchParams.get('elevation') !== '0';
        collectionBasemap = page.url.searchParams.get('basemap') ?? undefined;
        if (collectionSlug !== null) return;
        let options = page.url.searchParams.get('options');
        if (options === null) {
            return;
        }
        options = JSON.parse(options);
        if (options === null) {
            return;
        }
        embeddingOptions = getMergedEmbeddingOptions(options);
        if (embeddingOptions.key === '' && embeddingOptions.basemap === 'satellite') {
            embeddingOptions.basemap = 'libertyTopo';
        }
    });
</script>

{#if collectionSlug !== null}
    <CollectionEmbedding
        slug={collectionSlug}
        elevation={collectionElevation}
        basemap={collectionBasemap}
    />
{:else if embeddingOptions}
    <Embedding options={embeddingOptions} hash={page.url.hash} />
{/if}
