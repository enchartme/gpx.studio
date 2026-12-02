# Collections and read-only embeds

The GPX editor now has **Cloud → Collections**. The Astro/Keystatic repository
is unchanged; this release supplies the viewer URL and copyable iframe code.

## Enable this release

1. Apply `encharted-access-gateway/supabase/migrations/20261202000000_gpxstudio_collections.sql`
   once, after the existing `20261201000000_gpxstudio.sql` migration. Do not rerun
   the original migration. The shared repository's `supabase/GPXSTUDIO.md` documents
   both migrations and their disposable-database tests. The build does not apply SQL.
2. Add **runtime** configuration to the GPX Cloudflare Worker:

   | Runtime setting | Type | Value |
   | --- | --- | --- |
   | `SUPABASE_URL` | Plain variable | Same project URL as `PUBLIC_SUPABASE_URL` |
   | `SUPABASE_SECRET_KEY` | Secret | A Supabase backend secret key (`sb_secret_...`), or the existing legacy service-role key |

   The intended key description is: “GPX Studio Worker: serves approved GPX snapshots
   in published collection embeds. Server-side only; bypasses RLS.” The key has
   project-wide service-role privileges, not a custom collection-only database role.
   It must never be named `PUBLIC_*`, supplied to browser code, or committed.
3. Keep the existing public **build** variables. They configure browser sign-in,
   private library management and maps; runtime settings do not replace them.
4. Commit/push the release and let Workers Builds build/deploy it. Then smoke-test
   with real accounts and the runtime settings above. No new schema exposure or
   public Storage bucket is needed.

For local Worker development put the runtime values in an ignored `.dev.vars`
file at the repository root, then use `npm run dev:cloudflare -- --port 5191`
after the normal production build. Do not copy secret values into `website/.env`.
Vite can run collection management directly against Supabase, but public viewing
requires the Worker API. Local workerd external connectivity may differ from
Node/Vite and must be checked on the actual deployment.

## Owner flow

1. Open Cloud → Collections and expand **Create a collection**. Enter a title,
   stable URL slug (for example `class-fall-2026`) and optional description.
2. Expand **Contributors and invitations**, choose contributor or viewer and an
   expiry in days, then **Create join link**. Copy it immediately; the plaintext
   link is not recoverable later. Each link can admit multiple signed-in users.
3. Invitees follow the link, sign in, review the role and click **Join collection**.
   The link is retained only in that tab's session storage across OAuth redirects;
   the bearer token is removed from the visible address when the app loads.
4. Review submitted GPX snapshots using **Download GPX**. Approve entries, edit
   captions and set display order (lower numbers first). All submissions,
   including the owner's, begin pending.
5. **Publish approved tracks** enables anonymous viewing. Pending tracks remain
   private. Close submissions to stop contributors adding tracks; the owner can
   continue curating. Unpublish to block fresh public manifest/file requests.
6. Copy the read-only embed code, or open the published viewer. Member roles and
   invitation revocation are managed in the same panel. Revoking a link stops new
   joins; removing a member stops their submissions. Existing approved entries
   remain until removed separately.

The slug is intentionally not editable in this UI, preserving saved embed URLs.
Changes to the title, approved entries, captions and order appear on viewer
refresh without rebuilding the website.

## Contributor flow

Save local edits with **Save snapshot to cloud** first. Then use **Add to collection…**
in the saved-track library, or choose a saved track in Cloud → Collections.
The selector lists owned/joined collections. Only contributors in collections
accepting submissions can submit; viewers cannot. The latest committed revision
at submission time is pinned. Further personal saves never silently change it.
Withdraw the old submission and submit the newer snapshot to replace it; approval
is required again. Former members can still withdraw outstanding submissions.

Membership never grants access to another person's private cloud library.

## Public viewer and API

```text
https://gpxstudio.enchart.me/embed?collection=class-fall-2026
```

Optional viewer parameters: `elevation=0` hides the elevation chart;
`basemap=mapboxCustom` selects the configured Mapbox background explicitly.
Otherwise the configured editor basemap default is used. The viewer supports
track selection, statistics, elevation profiles, refresh and **Open copies in
editor** in a separate full-page app. There are no editing controls, login
requirements, or connections to persisted editor drafts in the viewer. Client-side
navigation from an already-open editor reloads the document before using its
engine as a viewer. Opening editor copies does not link them to another user's
cloud history and does not repeat the import on browser refresh.

```html
<iframe
  src="https://gpxstudio.enchart.me/embed?collection=class-fall-2026"
  title="Class of fall 2026 tracks"
  width="100%"
  height="650"
  loading="lazy"
  style="border:0"
></iframe>
```

This URL can already be placed in the existing Enchart website's generic embed
block. A dedicated Keystatic collection block can be added later; store the slug,
not private paths or credentials. Public viewing means the published GPX data can
be downloaded; read-only describes the viewer controls.

- `GET /api/collections/:slug`: published, approved manifest with stable GPX URLs.
- `GET /api/collections/:slug/files/:entryId.gpx`: resolves the approved pinned
  revision through the service-only database resolver, then streams protected
  Storage bytes. HEAD is also supported. No caller-supplied Storage path is accepted.

Both endpoints use `Cache-Control: no-store`; the bucket stays private. Owner IDs,
private object paths, auth tokens and server credentials are not returned in the
public manifest. GPX responses use attachment/nosniff/sandbox headers so an arbitrary
uploaded XML document cannot run active content on the application origin.
Unpublishing blocks new requests, but cannot recall files already downloaded or
tracks already loaded in an open browser; use Refresh to reload publication state.

The browser viewer currently loads up to **200 tracks / 100 MiB of GPX data**.
It downloads/imports one file at a time and reports incomplete, changed or invalid
snapshots. Larger collections should be split, or use a future spatial/map API.

## Validation

Regression tests cover public API authorization, secret isolation, resolver
boundaries, missing runtime configuration, stable URLs, read-only download/import
validation, size limits and cancellation. The SQL tests use real PostgreSQL roles.
A browser smoke test with disposable local Auth/REST fixtures and PostgreSQL
verified creation, inviting, contributor submission, owner review, approval,
publication, read-only rendering, unpublishing, and opening persistent editor
copies without duplicate imports. Those tests do not alter the hosted Supabase
project or replace the final production smoke test after applying the migration.
