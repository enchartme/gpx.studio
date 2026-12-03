export type CollectionMapProjection = 'globe' | 'mercator';

export type CollectionTrackStyle = {
    start_mark: boolean;
    end_mark: boolean;
    color: string;
    thickness: string;
    opacity: number;
};
export type CollectionEmbedConfig = {
    basemap?: string;
    projection?: CollectionMapProjection;
    view: { header: boolean; track_selector: boolean; elevation: boolean };
    track_style: CollectionTrackStyle;
};
export const DEFAULT_COLLECTION_EMBED_CONFIG: CollectionEmbedConfig = {
    view: { header: false, track_selector: false, elevation: false },
    track_style: {
        start_mark: false,
        end_mark: false,
        color: '#fff',
        thickness: '2px',
        opacity: 0.9,
    },
};
export function defaultCollectionEmbedConfig(): CollectionEmbedConfig {
    return {
        view: { ...DEFAULT_COLLECTION_EMBED_CONFIG.view },
        track_style: { ...DEFAULT_COLLECTION_EMBED_CONFIG.track_style },
    };
}
function object(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, expected: string[]) {
    return (
        Object.keys(value).length === expected.length &&
        expected.every((key) => Object.hasOwn(value, key))
    );
}
/** Missing config supports rolling deployment; supplied configuration must match the database schema. */
export function parseCollectionEmbedConfig(value: unknown): CollectionEmbedConfig {
    if (value === undefined) return defaultCollectionEmbedConfig();
    if (
        !object(value) ||
        !keys(value, [
            'view',
            'track_style',
            ...(value.basemap === undefined ? [] : ['basemap']),
            ...(value.projection === undefined ? [] : ['projection']),
        ]) ||
        (value.basemap !== undefined &&
            (typeof value.basemap !== 'string' ||
                !/^([a-zA-Z][a-zA-Z0-9]{0,63})?$/.test(value.basemap))) ||
        (value.projection !== undefined &&
            value.projection !== 'globe' &&
            value.projection !== 'mercator') ||
        !object(value.view) ||
        !object(value.track_style)
    )
        throw Error('Invalid collection embed configuration.');
    const view = value.view,
        style = value.track_style;
    if (
        !keys(view, ['header', 'track_selector', 'elevation']) ||
        !keys(style, ['start_mark', 'end_mark', 'color', 'thickness', 'opacity']) ||
        !['header', 'track_selector', 'elevation'].every((key) => typeof view[key] === 'boolean') ||
        typeof style.start_mark !== 'boolean' ||
        typeof style.end_mark !== 'boolean' ||
        typeof style.color !== 'string' ||
        !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(style.color) ||
        typeof style.thickness !== 'string' ||
        !/^(0|[1-9][0-9]*)(\.[0-9]+)?px$/.test(style.thickness) ||
        Number.parseFloat(style.thickness) < 0.5 ||
        Number.parseFloat(style.thickness) > 20 ||
        typeof style.opacity !== 'number' ||
        !Number.isFinite(style.opacity) ||
        style.opacity < 0 ||
        style.opacity > 1
    )
        throw Error('Invalid collection embed configuration.');
    return {
        ...(value.basemap === undefined ? {} : { basemap: value.basemap }),
        ...(value.projection === undefined ? {} : { projection: value.projection }),
        view: { ...view },
        track_style: { ...style },
    } as CollectionEmbedConfig;
}
export function colorPickerValue(color: string): string {
    if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return '#ffffff';
    return color.length === 4
        ? '#' + [...color.slice(1)].map((digit) => digit + digit).join('')
        : color;
}
