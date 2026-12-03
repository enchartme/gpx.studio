# Collections and read-only embeds

The GPX editor now has **Cloud → Collections**. The Astro/Keystatic repository
is unchanged; this release supplies the viewer URL and copyable iframe code.

## Enable this release

1. Apply `encharted-access-gateway/supabase/migrations/20261202000000_gpxstudio_collections.sql`
   once, after the existing `20261201000000_gpxstudio.sql` migration. Then apply
   `encharted-access-gateway/supabase/migrations/20261202010000_gpxstudio_embed_config.sql`
   for owner-controlled appearance. Then apply `20261202020000_gpxstudio_collection_basemap.sql`
   to enable collection-owned basemaps. Apply only migrations missing from your project. Do not rerun
   the original migration. The shared repository's `supabase/GPXSTUDIO.md` documents
   the migrations and their disposable-database tests. The build does not apply SQL.
2. Add **runtime** configuration to the GPX Cloudflare Worker:

   | Runtime setting | Type | Value |
   | --- | --- | --- |
   | `SUPABASE_URL` | Plain variable | Same project URL as `PUBLIC_SUPABASE_URL` |
   | `SUPABASE_SECRET_KEY` | Secret | A Supabase backend secret key (`sb_secret_...`), or the existing legacy service-role key |

   The intended key description is: “GPX Studio Worker: serves published GPX snapshots and permanently deletes
   owner-requested cloud files/revisions. Server-side only; bypasses RLS.” The key has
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

## Owner-controlled embed appearance

`gpxstudio.collections.embed_config` is a validated JSONB object. Only the owner
can change it through the existing collection RLS policy. Contributors and
viewers may read their collection configuration but cannot update it. Published
manifests expose the configuration for rendering without authentication.

New and existing collections receive these defaults when the appearance migration
is applied:

```json
{
  "view": { "header": false, "track_selector": false, "elevation": false },
  "track_style": {
    "start_mark": false,
    "end_mark": false,
    "color": "#fff",
    "thickness": "2px",
    "opacity": 0.9
  }
}
```

In Cloud → Collections, the owner's collection settings form has an **Embedded
view** section. Toggle the header (title, description and viewer actions), track
selector, and elevation/statistics panel. Set start and end markers independently,
choose a hex color or use the color picker, enter thickness in CSS pixels and
opacity from 0 to 1. Use **Save collection settings**, then refresh/reload the
viewer. With all view switches off, the embed is map-only; map attribution remains.

Colors accept `#RGB` or `#RRGGBB`. Thickness is stored as a `px` string, from
`0.5px` to `20px`. The database also validates booleans, numeric opacity, required
fields and unknown keys, including requests made outside the Studio UI.

The shared style overrides every embedded track/route, including files with their
own GPX line styles. Selected tracks keep the same configured width and opacity.
Start/end markers follow each whole track or route, not every disconnected segment.
The override is display-only: stored GPX bytes, saved revisions, editor drafts and
individual GPX styles are not changed. Downloading or opening copies retains those
original file styles. Appearance changes apply to the collection's next viewer
load and do not require new submissions or a website rebuild.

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

Basemap, header, selector, elevation and track presentation come from the owner-saved
configuration. URL parameters cannot override collection appearance.
Otherwise the configured editor basemap default is used. When enabled by the owner, the viewer supports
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

The basemap migration adds an optional `basemap` key to `embed_config`. Existing
configuration stays valid; missing/empty values use the Studio default. Owners
choose a supported basemap in **Embedded view → Background map**. Unknown map IDs
fall back to the Studio default; arbitrary style URLs are not accepted.

## Open collection tracks in the editor

In **Cloud → Collections**, choose a collection and click **Open all tracks**.
Studio opens the pinned submitted snapshots as independent, editable local copies,
selects them, fits the map to them and closes the Cloud dialog. Existing drafts
are kept. This also works for unpublished collections; owners can open pending
submissions, while members receive only snapshots their existing permissions allow.
The button refreshes the entry list before opening and downloads one file at a time.
If a download/import fails, the dialog reports how many copies opened and keeps
them. Editing/saving these copies does not overwrite another user's cloud file
or the collection's pinned revisions. No database or runtime configuration change
is needed.

## Cloud identity and track context menus

GPX downloads from linked editor drafts and the collection dialog carry a standard
GPX metadata link containing the Supabase project, owner ID, stable cloud file ID
and base revision ID. Importing that GPX into this fork restores the cloud link;
editing and saving creates a new revision of the same file. A stale base revision
produces a conflict instead of replacing newer work. The marker contains no auth
credentials and never grants access: ownership and RLS still govern cloud writes.
Editors that discard GPX metadata links can remove continuity. Older downloads
without a marker cannot be matched reliably; open the existing cloud file first.
Duplicating a draft makes a separate, unlinked copy, suitable for a new cloud file.

The context menu on a linked file tab offers **Update in the cloud**, **Delete from
the cloud**, and **Remove from COLLECTION** for entries the signed-in user can
remove. Actions target the whole GPX file, not just one segment inside it. Owners
can rename the file in **Info**; saving the name also updates the private library
`gpxfiles.title`. Existing pinned collection snapshot titles/geometry remain with
their saved revision until explicitly replaced. Updating a cloud file never
silently changes another user's copy or an approved collection snapshot.

**Delete from the cloud** is permanent and requires confirmation. It removes the
file, all committed and pending revisions, their Storage objects, and all entries
referencing that file in every collection. Collections and unrelated files remain.
Local drafts are kept and detached, so saving one again starts a new cloud file.
This differs from **Remove from COLLECTION**, which removes only that entry and
keeps the cloud file, revisions, other collections and local drafts.

Apply `encharted-access-gateway/supabase/migrations/20261203000000_gpxstudio_file_deletion.sql`
after the existing migrations, then redeploy the Worker. It uses the existing
runtime `SUPABASE_URL` and `SUPABASE_SECRET_KEY`; no additional secret is needed.
`DELETE /api/cloud/files/:fileId` validates the caller's Supabase access token,
then calls service-only deletion RPCs. The unexposed private deletion queue records
object paths for retries. Collection references are revoked before Storage cleanup;
metadata removal finishes only after all objects are absent. An interrupted delete
can leave the file hidden and collection entries removed: retry the same delete to
finish. Completed requests are idempotent. Local Vite needs a Worker/API proxy for
permanent deletion; other owner actions use Supabase's existing authenticated API.

Regression coverage includes GPX identity round trips against the WASM engine,
optimistic revision continuity, authentication, path validation, interrupted
cleanup, owner-only RPCs and removal of references across collections. Use the
shared repository's `supabase/tests/gpxstudio-file-deletion.sql` only with a fresh
disposable PostgreSQL database.

## Collection editor layout

Below **Your collections**, the sidebar switches between **Collection settings**,
**Add a track**, and individual submitted tracks with **Pending / Approved** badges.
Only the chosen view appears in the main panel. Settings include publication,
embed appearance and contributors/invitations; add-track controls are available
only when the user's role and submission rules allow them.

The track list and detail pane scroll independently inside the wider Cloud dialog.
Approving or saving an entry keeps it selected and refreshes its status. Submitting
a track selects the new entry. Removing the selected entry chooses a neighboring
entry, or returns to settings when none remain. Choosing another collection resets
the main view to its settings. **Open all tracks** remains at the bottom of the
sidebar. This layout change requires no database migration or new runtime setting.

## Review and approve newer cloud revisions

Apply `encharted-access-gateway/supabase/migrations/20261203010000_gpxstudio_collection_updates.sql`
then deploy the Studio update. No additional runtime secret is needed.

Owners see **Update available** beside a submitted track when its cloud file has a
newer ready revision than the collection includes. Use **Check for updates** to
refresh the active collection. Opening a collection also checks automatically.
The existing Pending/Approved badge still describes the included snapshot.

Select the item to download the update or open it as a local copy in the editor.
The included snapshot can be downloaded separately for comparison. **Approve
update** replaces that entry's pinned revision and marks it approved, preserving
its caption, order and entry ID. Published viewers receive the approved version
on refresh. The existing published snapshot remains available until that action;
other collections referencing the file keep their independent pinned versions.

Approval uses both the included revision and the exact candidate shown for review.
If another cloud save or another owner's approval happens first, it fails with a
refresh/review message rather than silently accepting a different revision.
Pending uploads and archived/deleting files never appear as candidates.

Collection owners can read only the current ready head of files already submitted
to their collection, in addition to the submitted snapshots they could read before.
Members/viewers do not gain access to unapproved updates or unrelated private
history. Withdrawing all submissions removes the collection owner's review access.
Renaming the private library title alone does not create a new GPX snapshot; save a
new cloud revision to submit changed file content for review.

## Collection map projection

Apply `encharted-access-gateway/supabase/migrations/20261203020000_gpxstudio_collection_projection.sql`
after the collection updates migration, then redeploy the Studio. No new secrets
or website embed changes are required.

In **Collection settings → Embedded view → Map projection**, the owner can select
**Globe**, **Mercator**, or **Studio default (Globe)**. Save collection settings to
apply it to published collection viewers on their next load/refresh. The optional
`embed_config.projection` value is `"globe"` or `"mercator"`; resetting to Studio
default removes the override. Existing collections retain their current Globe
appearance. The same owner-only RLS and presentation validation apply.

Only the renderer's projection changes. The selected basemap, Mapbox style tile
URLs (including Retina tiles), layers, paint, labels and shared track styling are
preserved. Globe smoothly becomes Mercator at high zoom; Mercator stays flat.
The override also survives asynchronous basemap loads and collection refreshes.
It applies to the collection viewer, rather than personal editing preferences.

The current renderer is MapLibre GL JS, using Mercator tiles from the custom
Mapbox style. [MapLibre's projection support](https://github.com/maplibre/maplibre-gl-js/blob/main/developer-guides/globe.md)
does not include Mapbox GL JS's Equal Earth, Albers, Lambert conformal conic,
Natural Earth or Winkel Tripel reprojection of these tiles. Those choices are
not offered by this selector.
