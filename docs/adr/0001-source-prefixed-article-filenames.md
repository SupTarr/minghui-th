# Source-prefixed filenames for non-Minghui articles

Minghui articles are stored in Google Drive as `/{YYYY-MM-DD}/{articleId}.json` (e.g. `/2026-06-23/234818.json`). PureInsight uses a separate numeric Drupal node ID (`data-history-node-id`) that shares the same date-partitioned folders, so we prefix PureInsight files as `pi-{nodeId}.json` (e.g. `/2024-02-05/pi-7823.json`) while leaving existing Minghui filenames unchanged. This prevents cross-source ID collisions without migrating existing Drive files or exposing long, mutable URL slugs in filenames.

## Considered Options

- **Bare `{nodeId}.json`**: Keeps the existing numeric-only path regex in `/api/article`, but shares one numeric namespace across independent sources and hides which source a file came from.
- **URL slug (`pi-{slug}.json`)**: Long, harder to sanitize for Drive queries, and breaks stability if PureInsight edits an article's slug.

## Consequences

- `GET /api/article` allows `/{YYYY-MM-DD}/(?:pi-)?\d+\.json` instead of digits-only filenames.
- Any future source added to the archive should follow the same `<prefix>-<sourceId>.json` convention.
