# Root-level search index on Google Drive

Per-day indexes (`/{YYYY-MM-DD}/index.json`) deliberately replaced a single global index to avoid write hotspots and bound date-window reads. To support all-time title and metadata search without adding an external database or scanning every date folder per query, we maintain a denormalized root-level `search-index.json` on Google Drive (following the `needs-review.json` pattern) that is updated best-effort by `POST /api/index`, cached server-side behind `ARCHIVE_LIST_TAG`, and rebuilt authoritatively from per-day indexes via Admin maintenance.

## Considered Options

- **Scan all `/{date}/index.json` on query**: Avoids a second index to maintain, but latency and Drive API calls scale linearly with archive age.
- **Client-side full index download**: Gives zero-latency filtering in the browser, but ships the entire growing archive catalog to every visitor.
- **External database or search service** (e.g. Supabase, Meilisearch): Supports full-text and typo-tolerant search at large scale, but introduces new infrastructure, credentials, and a separate sync pipeline for a lightweight metadata search need.

## Consequences

- `POST /api/index` performs an extra read-merge-write on `/search-index.json` (isolated in its own try/catch so a failure never blocks per-day indexing).
- Per-day `/{date}/index.json` files remain the source of truth; any drift in `search-index.json` is repaired by rebuilding it from the per-day indexes in the Admin maintenance panel (and during full archive revalidation).
- Search is bounded to titles and metadata stored in the index (no full-text body search).
