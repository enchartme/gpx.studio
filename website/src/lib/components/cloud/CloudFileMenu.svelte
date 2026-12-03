<script lang="ts">
    import { onDestroy } from 'svelte';
    import * as ContextMenu from '$lib/components/ui/context-menu';
    import { cloudUser } from './client';
    import { cloudLinkChanges, getCloudLinks } from './links';
    import {
        deleteCloudFile,
        updateCloudFile,
        removeFromCollection,
        fileMemberships,
        runCloudAction,
        cloudActionBusy,
        type FileMembership,
    } from './actions';
    let { localId, active, title }: { localId: string; active: boolean; title: string } = $props();
    let memberships = $state<FileMembership[]>([]);
    let lookupFailed = $state(false);
    let request = 0;
    let owned = $derived.by(() => {
        void $cloudLinkChanges;
        return getCloudLinks().get(localId)?.ownerId === $cloudUser?.id;
    });
    let linked = $derived.by(() => {
        void $cloudLinkChanges;
        return Boolean(getCloudLinks().get(localId));
    });
    $effect(() => {
        const id = ++request;
        memberships = [];
        lookupFailed = false;
        if (!active || !$cloudUser || !linked) return;
        void fileMemberships(localId)
            .then((rows) => {
                if (id === request) memberships = rows;
            })
            .catch(() => {
                if (id === request) lookupFailed = true;
            });
    });
    onDestroy(() => {
        ++request;
    });
</script>

{#if $cloudUser && linked}
    <ContextMenu.Separator />
    <ContextMenu.Label>Cloud file: {title}</ContextMenu.Label>
    {#if owned}
        <ContextMenu.Item
            disabled={$cloudActionBusy}
            onSelect={() => runCloudAction(() => updateCloudFile(localId))}
            >Update in the cloud</ContextMenu.Item
        >
        <ContextMenu.Item
            disabled={$cloudActionBusy}
            onSelect={() => runCloudAction(() => deleteCloudFile(localId))}
            >Delete from the cloud</ContextMenu.Item
        >
    {/if}
    {#each memberships as membership (membership.id)}
        <ContextMenu.Item
            disabled={$cloudActionBusy}
            onSelect={() => runCloudAction(() => removeFromCollection(membership.id))}
            >Remove from {membership.title}</ContextMenu.Item
        >
    {/each}
    {#if lookupFailed}<ContextMenu.Item disabled
            >Could not load collection actions; reopen this menu to retry</ContextMenu.Item
        >{/if}
{/if}
