import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
    defaultCollectionEmbedConfig,
    parseCollectionEmbedConfig,
    colorPickerValue,
} from './collection-embed-config';

it('uses the requested map-only defaults and returns independent editable copies', () => {
    const config = defaultCollectionEmbedConfig();
    assert.deepEqual(config, {
        view: { header: false, track_selector: false, elevation: false },
        track_style: {
            start_mark: false,
            end_mark: false,
            color: '#fff',
            thickness: '2px',
            opacity: 0.9,
        },
    });
    config.view.header = true;
    config.track_style.color = '#000000';
    assert.equal(defaultCollectionEmbedConfig().view.header, false);
    assert.equal(defaultCollectionEmbedConfig().track_style.color, '#fff');
    assert.deepEqual(parseCollectionEmbedConfig(undefined), defaultCollectionEmbedConfig());
});
it('accepts validated owner settings without changing short colors or fractional pixel widths', () => {
    const config = defaultCollectionEmbedConfig();
    config.view.header = true;
    config.track_style.color = '#ABC';
    config.track_style.thickness = '0.5px';
    config.track_style.opacity = 0;
    assert.deepEqual(parseCollectionEmbedConfig(config), config);
    assert.equal(colorPickerValue(config.track_style.color), '#AABBCC');
    assert.equal(colorPickerValue('#123456'), '#123456');
    assert.equal(colorPickerValue('#f'), '#ffffff');
});
it('rejects malformed types, unrecognized fields, non-pixel widths and unsafe color values', () => {
    const base = defaultCollectionEmbedConfig();
    for (const value of [
        null,
        [],
        {},
        { ...base, extra: true },
        { ...base, view: { ...base.view, header: 'false' } },
        ...['0px', '21px', '2em', '2px; color:red', 2].map((thickness) => ({
            ...base,
            track_style: { ...base.track_style, thickness },
        })),
        ...[-0.1, 1.1, NaN, '0.9'].map((opacity) => ({
            ...base,
            track_style: { ...base.track_style, opacity },
        })),
        { ...base, track_style: { ...base.track_style, color: 'url(example)' } },
    ])
        assert.throws(() => parseCollectionEmbedConfig(value), /Invalid/);
});

it('accepts a collection-owned basemap and legacy settings without one', () => {
    const config = { ...defaultCollectionEmbedConfig(), basemap: 'mapboxCustom' };
    assert.deepEqual(parseCollectionEmbedConfig(config), config);
    assert.deepEqual(parseCollectionEmbedConfig({ ...config, basemap: '' }).basemap, '');
    for (const basemap of [null, 2, 'https://example.com/style.json', 'x'.repeat(65)])
        assert.throws(() => parseCollectionEmbedConfig({ ...config, basemap }), /Invalid/);
});

it('accepts supported projection overrides with a basemap and preserves legacy defaults', () => {
    const base = { ...defaultCollectionEmbedConfig(), basemap: 'mapboxCustom' };
    for (const projection of ['globe', 'mercator']) {
        const config = { ...base, projection };
        assert.deepEqual(parseCollectionEmbedConfig(config), config);
    }
    assert.equal(parseCollectionEmbedConfig(base).projection, undefined);
    for (const projection of [null, '', 'equalEarth', 'albers', 'Globe', {}, ['globe'], 1])
        assert.throws(() => parseCollectionEmbedConfig({ ...base, projection }), /Invalid/);
    assert.throws(
        () => parseCollectionEmbedConfig({ ...base, projection: 'globe', extra: true }),
        /Invalid/
    );
});
