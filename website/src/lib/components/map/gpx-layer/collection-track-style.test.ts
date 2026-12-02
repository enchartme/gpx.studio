import assert from 'node:assert/strict';
import { it } from 'node:test';
import { sharedTrackProperties, trackEndpoints } from './collection-track-style';
import { defaultCollectionEmbedConfig } from '$lib/data/collection-embed-config';
import type { Feature, LineString } from 'geojson';
import type { SegmentProperties } from '$lib/engine';

it('overrides individual and selected track styling exactly without mutating the GPX properties', () => {
    const original = { color: '#ff0000', width: 9, opacity: 1, segmentId: 'original' };
    const style = defaultCollectionEmbedConfig().track_style;
    assert.deepEqual(sharedTrackProperties(original, style), {
        ...original,
        color: '#fff',
        width: 2,
        opacity: 0.9,
    });
    assert.deepEqual(original, { color: '#ff0000', width: 9, opacity: 1, segmentId: 'original' });
    assert.equal(sharedTrackProperties(original, undefined), original);
    assert.equal(sharedTrackProperties({ ...original, color: '#0000ff' }, style).color, '#fff');
});
it('finds independent endpoints per track or route, preserving gaps rather than marking every segment', () => {
    const line = (
        trackId: string,
        segmentId: string,
        coordinates: number[][],
        routeId?: string
    ): Feature<LineString, SegmentProperties> => ({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates },
        properties: { fileId: 'f', trackId, segmentId, routeId, color: '#f00', rev: 'r' },
    });
    const result = trackEndpoints([
        line('one', 'a', [
            [1, 2, 10],
            [2, 3, 20],
        ]),
        line('one', 'b', [
            [5, 6],
            [7, 8],
        ]),
        line('two', 'c', [
            [10, 11],
            [12, 13],
        ]),
        line(
            '',
            'd',
            [
                [20, 21],
                [22, 23],
            ],
            'route'
        ),
        line('empty', 'e', []),
    ]);
    assert.deepEqual(result, [
        { start: [1, 2], end: [7, 8] },
        { start: [10, 11], end: [12, 13] },
        { start: [20, 21], end: [22, 23] },
    ]);
});
