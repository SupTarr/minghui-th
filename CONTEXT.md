# Minghui-TH Archive

A Thai translation archive and reader for English Falun Dafa articles, supporting automated daily syncing from Minghui and manual URL imports from supported upstream sources.

## Language

**Article**:
A single translated piece of content archived in the system, identified by its canonical source URL and partitioned by its publish date.
_Avoid_: Post, entry, document

**Source**:
A supported upstream website from which articles are ingested — currently Minghui (`en.minghui.org`) and PureInsight (`pureinsight.org`).
_Avoid_: Site, provider, origin

**Publish Date**:
The original publication date (`YYYY-MM-DD`) of an article at its source, used to partition the archive and sort articles.
_Avoid_: Import date, sync date, created date

**Canonical URL**:
The authoritative source URL of an article (e.g. resolving PureInsight's `/node/<id>` alias to `/article/<slug>`), used as the deduplication key across the archive.
_Avoid_: Raw URL, pasted link

**Manual Import**:
An admin-initiated ingestion of a single article by pasting its URL, as opposed to automated scraping.
_Avoid_: Ad-hoc sync, single scrape

**Auto-Sync**:
The scheduled or admin-triggered batch ingestion that scrapes recent Minghui Cultivation listings for new articles.
_Avoid_: Cron import, batch fetch

**Search Index**:
The archive-wide catalog of article titles and metadata used to find articles across all publish dates without scoping to a single date window.
_Avoid_: Global index, master list, search cache
