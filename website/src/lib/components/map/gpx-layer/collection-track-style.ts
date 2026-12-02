import { writable } from 'svelte/store';
import type { CollectionTrackStyle } from '$lib/data/collection-embed-config';
import type { Feature, LineString } from 'geojson';
import type { SegmentProperties } from '$lib/engine';

/** Viewer-only overlay. No engine mutation, GPX export change or persisted editor setting. */
export const collectionTrackStyle = writable<CollectionTrackStyle | undefined>(undefined);

export function sharedTrackProperties<T extends { color: string; width: number; opacity: number }>(
    properties: T,
    shared: CollectionTrackStyle | undefined
): T {
    return shared
        ? {
              ...properties,
              color: shared.color,
              width: Number.parseFloat(shared.thickness),
              opacity: shared.opacity,
          }
        : properties;
}

/** Gaps remain separate on the map, but endpoints belong to the whole track/route. */
export function trackEndpoints(
    features: Feature<LineString, SegmentProperties>[]
): { start: number[]; end: number[] }[] {
    const tracks = new Map<string, { start: number[]; end: number[] }>();
    for (const feature of features) {
        const coordinates = feature.geometry.coordinates;
        if (!coordinates.length) continue;
        const key = feature.properties.routeId
            ? `route:${feature.properties.routeId}`
            : `track:${feature.properties.trackId ?? feature.properties.segmentId}`;
        const start = coordinates[0].slice(0, 2),
            end = coordinates[coordinates.length - 1].slice(0, 2);
        const current = tracks.get(key);
        if (current) current.end = end;
        else tracks.set(key, { start, end });
    }
    return [...tracks.values()];
}
