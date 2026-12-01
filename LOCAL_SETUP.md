# Local gpx.studio with the Mapbox River style

The website is in `website/`; the GPX engine is in `gpx-rs/`, with browser bindings in `wasm/`.

## Start

Requires Node.js 22 or newer, Rust and wasm-pack. This checkout also has an isolated Rust toolchain under `.tooling/` (ignored by Git).

From this folder:

```sh
./start-local.sh
```

Open http://localhost:5190/app#11/59.3293/18.0686 for Stockholm.
Stop the server with Ctrl-C. The server listens on this computer only.

For a fresh dependency installation:

```sh
(cd wasm && wasm-pack build --target bundler --no-opt)
npm --prefix website ci
./start-local.sh
```

## Mapbox background

The supplied published style is named **River style**. It is enabled as the
default background and appears as **Mapbox · River style** under **Basemaps → World**
in the layers control. Other backgrounds remain selectable.

Local configuration lives in `website/.env` (ignored by Git):

```dotenv
PUBLIC_MAPTILER_KEY=
PUBLIC_MAPBOX_STYLE=mapbox://styles/disstockholm/cluqqfz6e00sf01qq6z9bfozs
PUBLIC_MAPBOX_ACCESS_TOKEN=your_public_mapbox_token
```

Restart the dev server after editing this file. Copy `website/.env.example`
to `website/.env` when setting up another checkout and supply a public token.
The token is intentionally used by the browser, as required by Mapbox.
The supplied token is saved only in the ignored local configuration.

The integration uses Mapbox's [Static Tiles API](https://docs.mapbox.com/api/maps/static-tiles/)
to render the published style inside the existing MapLibre map. The logical
tile size is 512 pixels; MapLibre expands `{ratio}` to `@2x` on high-DPI
displays, fetching 1024×1024 images for Retina sharpness. The map canvas
automatically uses the display device pixel ratio. GPX lines, waypoints, editing controls, and overlays remain
interactive above the background. A MapTiler key is unnecessary for this layer.
If either Mapbox setting is empty, the original Liberty Topo default is used.
The Mapbox logo is the official attribution asset from the Mapbox GL JS
v3.8.0 stylesheet, saved locally to avoid another runtime dependency.

Mapbox serves these tiles per API request under the account's normal usage
limits. Style edits can take up to 12 hours to appear because of tile caching.
The background labels and cartography are rendered into the tiles; they are
not editable vector features. Mapbox Standard styles with imports are not
supported by the Static Tiles API; this River style was verified to work.

## Routing and elevation

GraphHopper's public API omits localhost CORS headers. The local configuration
sets `PUBLIC_GRAPHHOPPER_URL=/api/routing/route`, and Vite forwards that fixed
route endpoint to `https://graphhopper.gpx.studio/route` on the server.
This works with both `./start-local.sh` and `npm --prefix website run preview`.
Restart Vite after changing proxy settings or environment variables.

Elevation and 3D terrain use `https://tiles.mapterhorn.com`, the public
Mapterhorn endpoint with CORS support, using the same 512-pixel Terrarium
elevation encoding as the upstream tiles.

For hosting the static build outside Vite, configure the same reverse proxy
on the web server or provide your own compatible GraphHopper URL through
`PUBLIC_GRAPHHOPPER_URL` before building. An empty value restores the
upstream routing URL. Routing still depends on the external service being
available and the selected activity having a connected route between points.

## Validation

```sh
npm --prefix website run check
npm --prefix website run build
```

The full build renders all translated help pages and can take several minutes.

Validation results for this checkout:

- The Rust/WebAssembly GPX engine and full static website build successfully.
- The supplied Mapbox style and a Stockholm tile both returned HTTP 200.
- Retina tile URL expansion was verified using the installed MapLibre implementation:
  DPR 1 receives 512×512 images; DPR 1.5 and 2 receive 1024×1024 images
  through `@2x`, all with HTTP 200 and a logical tile size of 512.
- Local routing proxy returns a 712 m route with 32 points for the test coordinates.
- Browser testing confirmed road routing and straight-line drawing both create
  a route and elevation profile, with no browser console errors.
- Browser verification confirmed the background renders, can be selected in
  the layers menu, and can be switched to OpenStreetMap and back.
- After rebasing onto the fork’s main: all 274 website tests pass, and
  Svelte/TypeScript checks report zero errors (15 upstream warnings).

![Mapbox River style in gpx.studio](river-style-preview.png)

![Routing and elevation working locally](routing-preview.png)

To rebuild the browser engine after Rust changes, run from this repository root:

```sh
export CARGO_HOME="$PWD/.tooling/cargo"
export RUSTUP_HOME="$PWD/.tooling/rustup"
export PATH="$CARGO_HOME/bin:$PATH"
(cd wasm && wasm-pack build --target bundler --no-opt)
```

The local build skips the optional wasm-opt pass; Rust still uses its optimized
release build. Neither `.tooling/` nor generated WebAssembly binaries are committed.
