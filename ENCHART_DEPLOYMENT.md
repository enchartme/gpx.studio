# Enchart gpx.studio deployment

This fork runs as a full-page editor at `https://gpxstudio.enchart.me/app`. A Cloudflare Worker with Static Assets serves the static Svelte app and WebAssembly engine; its `/api/routing/route` handler proxies GraphHopper routing. Supabase provides authentication, database and private file storage. No persistent Node or Rust server is needed.

## What is implemented

- **Cloud** in the top menu: sign in with an existing Enchart email/password account or an enabled OAuth provider.
- **File → Save to cloud…**: save a snapshot of one whole local GPX document to the private library. Subsequent saves of that local document create a new revision of the same cloud file.
- **File → Open from cloud…**: browse your saved tracks and import one as a new local copy. Existing drafts are never replaced.
- Conflicting revisions are rejected; sign-out keeps local drafts. No automatic uploads or automatic collection publication.

Local drafts live in the editor's existing browser storage. A separate localStorage record remembers only the local document's cloud file/revision/account IDs, scoped to the Supabase project. Clearing browser data removes drafts and these links; it does not delete cloud files. Export important unsaved drafts before clearing browser data or switching browsers/domains. After clearing a link, reopen the cloud file before editing it to continue the same cloud history.

The editor and `enchart.me` use the same Supabase project/accounts, but each origin has its own browser session. Signing in to the website does not automatically sign in to this subdomain. No tokens are passed between sites in URLs. Collection management, invitations and published read-only viewers are described in [COLLECTIONS.md](COLLECTIONS.md). A dedicated Astro/Keystatic collection block remains a separate website change.

## Supabase prerequisites

The shared migration is in `encharted-access-gateway/supabase/migrations/20261201000000_gpxstudio.sql`; its API and policies are documented in that repository's `supabase/GPXSTUDIO.md`.

1. Apply that migration (already done for the current project).
2. Expose `gpxstudio` through the Data API; leave `gpxstudio_private` unexposed (already done).
3. Keep the migration-created `gpx-files` bucket **private**, with its existing RLS policies and 25 MiB limit.
4. In **Authentication → URL Configuration → Redirect URLs**, add:
   - `https://gpxstudio.enchart.me/app`
   - `http://localhost:5190/app` for local OAuth development
   - An exact `https://gpxstudio.<your-workers-subdomain>.workers.dev/app` URL if you intend to sign in on the initial Workers hostname. Add preview hostnames individually only when needed.
5. Keep the existing Enchart Site URL. Enable only the providers listed in `PUBLIC_SUPABASE_AUTH_PROVIDERS`; their provider-side callback remains Supabase's `/auth/v1/callback`, not the editor URL.

Only the **public anon/publishable key** belongs in the editor. Do not use a service-role key. Browser access is controlled by Supabase RLS. Private save/open and collection management use the public client and RLS. The published collection API additionally needs the runtime `SUPABASE_URL` and `SUPABASE_SECRET_KEY` settings documented in [COLLECTIONS.md](COLLECTIONS.md).

## Publish with Cloudflare Workers Builds

Create a **Worker connected to Git**, using **Workers Builds + Static Assets**. The repository includes its build script, Worker entry point and Wrangler configuration. GitHub hosts the source; GitHub Actions is not used for web deployment. The obsolete Pages deployment workflow has been removed. The separate desktop release workflow remains.

Cloudflare builds commits pushed to `enchartme/gpx.studio`; uncommitted local changes are not included. Do not select the upstream `gpxstudio/gpx.studio` repository.

### Cloudflare dashboard settings

In **Workers & Pages → Create application → Import a repository**, select `enchartme/gpx.studio`, then use:

| Setting | Value |
| --- | --- |
| Worker name | `gpxstudio` (must match `wrangler.toml`) |
| Production branch | `main` |
| Root directory | Repository root (`/`); do not select `website` |
| Build command | `npm run build` |
| Deploy command | `npm run deploy` |
| Preview command, if enabled | `npx wrangler preview` |

`Worker with Static Assets` describes the repository configuration, not a separate dashboard project-type selector. Import the repository as an application; `wrangler.toml` declares its Worker entry point and assets.

Do not add another build command under Wrangler's `[build]` configuration: that would build a second time during deploy. The `[assets]` configuration already points at `website/build`; no Pages output-directory field is needed. Keep this as a static Svelte build; do not let an automatic framework setup replace the adapter or Wrangler configuration.

Set these under **Settings → Build → Build variables and secrets**, for production and any preview builds you enable:

| Build variable | Value |
| --- | --- |
| `NODE_VERSION` | `24` (also recorded in `.node-version`) |
| `SKIP_DEPENDENCY_INSTALL` | `1` — the script installs dependencies after generating Wasm |
| `PUBLIC_SUPABASE_URL` | Same Supabase project URL as `enchart.me` |
| `PUBLIC_SUPABASE_AUTH_PROVIDERS` | `google`, or a comma-separated subset of `google,github,apple` enabled in that project |
| `PUBLIC_MAPBOX_STYLE` | `mapbox://styles/disstockholm/cluqqfz6e00sf01qq6z9bfozs` |

Add these **build secrets** in the same section:

| Build secret | Value |
| --- | --- |
| `PUBLIC_SUPABASE_ANON_KEY` | Same public anon/publishable key as the Enchart website |
| `PUBLIC_MAPBOX_ACCESS_TOKEN` | Mapbox public access token for this custom style |

Optional build secret: `PUBLIC_MAPTILER_KEY` for MapTiler-specific features. `BASE_PATH=''`, `PUBLIC_GRAPHHOPPER_URL=/api/routing/route`, and defaults for optional values are set by the build script. You do not need to add them manually.

These `PUBLIC_*` values are compiled into public browser JavaScript even when supplied as build secrets. Never supply a Supabase service-role key. Build variables are different from runtime Worker bindings: putting them only under runtime variables will not configure the browser bundle. Rebuild after changing values.

Workers Builds normally provisions its deployment token through the Git connection. No Cloudflare token or account ID needs to be added to GitHub Actions.

### Build sequence

`scripts/build-cloudflare.sh`:

1. Checks required public configuration without printing credentials.
2. Installs rustup if necessary. `rust-toolchain.toml` pins Rust `1.100.1` and the `wasm32-unknown-unknown` target.
3. Runs Rust engine tests using `Cargo.lock`.
4. Uses pinned `wasm-pack 0.15.1` (the official npm installer downloads a prebuilt tool when it is absent) to build `wasm/pkg` in release mode. The optional wasm-opt pass is skipped to avoid installing another native tool; Rust release optimization remains enabled.
5. Installs the root Wrangler tools and website dependencies using their lockfiles. The Wasm package must exist before installing the website's local dependency.
6. Runs website tests, Svelte/TypeScript checks and the static build.
7. Runs a Worker deployment **dry run** to validate packaging. The separate Cloudflare deploy command performs publication only after the build succeeds.

This setup has not yet been run on Cloudflare's build infrastructure. The first cold build must verify Rust/tool downloads and the platform's 20-minute build timeout. Subsequent build caching may help, but no cache is required for correctness.

### Domain and authentication

1. Confirm the deployment at `https://gpxstudio.<your-workers-subdomain>.workers.dev/app`.
2. Under your Worker → **Settings → Domains & Routes → Add → Custom Domain**, add `gpxstudio.enchart.me`. Workers Custom Domains require the domain to be in an active Cloudflare zone in this account. Let Cloudflare configure the DNS/certificate; do not follow the old Pages CNAME instructions. Review any existing DNS record for this hostname before replacing it.
3. Add `https://gpxstudio.enchart.me/app` to Supabase's allowed redirect URLs. Keep the existing Enchart Site URL. Add the exact Workers hostname callback too if you will test OAuth there.
4. If the Mapbox token has URL restrictions, allow production and the development/preview hostnames you actually use.
5. Link the main website to `https://gpxstudio.enchart.me/app`.

### Local checks

`./start-local.sh` still serves the editor at `http://localhost:5190/app` through Vite. Its local routing proxy remains available.

To run the same complete build locally, export the public configuration first. The ignored `website/.env` already contains this machine's configuration; it is not automatically exported into shell scripts. This command loads it without printing credentials:

```sh
node --input-type=module <<'JS'
import { spawnSync } from 'node:child_process';
process.loadEnvFile('website/.env');
const result = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', env: process.env });
process.exit(result.status ?? 1);
JS
```

Then use `npm run dev:cloudflare -- --port 5191` to exercise the built app and Worker locally. `npm run deploy -- --dry-run` packages without publishing; `npm run deploy` performs a real deployment and is intended for Cloudflare's deploy step or an explicitly requested manual publication.

Local workerd outbound HTTPS calls previously timed out, including a separate request to `example.com`, while Node/Vite could reach GraphHopper. This local runtime connectivity limitation requires a routing smoke test after deployment. A packaging dry run does not prove upstream connectivity.

On production, test with a real account:

1. Open `/app`, `/help` and `/embed` directly, including a browser refresh on `/app`.
2. Confirm the custom map loads sharply on Retina and a two-point routed track succeeds through `/api/routing/route`.
3. Sign in, save a draft, refresh the cloud library, and open the saved track as a new local document.
4. Edit/save that copy and confirm the existing cloud file is updated rather than duplicated.
5. Sign out and confirm local drafts remain; another account must not see the private saved track.

A live authenticated save/open must still be checked in your project; automated tests do not create accounts or send authentication emails.

## External services and next phase

- **Supabase:** Auth, `gpxstudio` Data API, private Storage bucket.
- **Mapbox:** Custom styled raster basemap, including Retina tiles.
- **GraphHopper:** `graphhopper.gpx.studio/route`, reached through the Worker; this remains a shared upstream service, not a router hosted in your account.
- **Mapterhorn:** Elevation/terrain tiles at `tiles.mapterhorn.com`.
- Other upstream editor features can call their original services: BRouter for water/rail routing, configured alternative maps, geocoding, street imagery, fonts and documentation/search services. Choosing a custom Mapbox background does not replace these.

Public collection embeds are implemented by the Worker and `/embed?collection=slug` viewer. See [COLLECTIONS.md](COLLECTIONS.md) for the additional migration, runtime secrets, invitation workflow and iframe code. The Astro repository is unchanged.

References: [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [build image and dependency installation](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/), [Static Assets routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/), [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
