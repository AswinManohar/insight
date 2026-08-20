# Share Capture — save highlights from any app or web page

**Date:** 2026-08-20 · **Status:** approved design, pre-implementation

## Goal

Let users save text from anywhere on their phone — Twitter/X, Substack, browsers, any app —
into Insight, with the same organisation (kinds, tags, embeddings, themes, hybrid search, RAG)
as book captures. Fully offline: no page fetching, no new network use.

## Non-goals (v1)

- Clipboard watcher / floating bubble
- Fetching page metadata (OpenGraph) over the network
- Rendering articles inside Insight for swipe-highlighting
- Capturing images of tweets/pages
- iOS, browser extensions

## Entry points

1. **Share sheet** (`ACTION_SEND`, `text/plain`) — primary path. Works from every app and browser.
2. **Text-selection toolbar** (`ACTION_PROCESS_TEXT`) — same payload handling, near-free to add.

Both land in a new **`ShareActivity`**: translucent theme, hosts the Quick Save sheet over the
sending app. No new permissions.

## Source recognition ladder

Given `EXTRA_TEXT`, `EXTRA_SUBJECT`/`EXTRA_TITLE`, and sender identity
(`activity.referrer` for ACTION_SEND, `callingPackage` for ACTION_PROCESS_TEXT):

1. **URL present in payload** (extracted from text and stripped, or in extras):
   - `x.com|twitter.com/<user>/status/…` → kind=`tweet`, title=`X`, author=`@user`, url kept
   - `<sub>.substack.com/p/<slug>` → kind=`article`, title=subject or de-slugged path, author=subdomain
   - any other URL → kind=`web`, title=subject or domain, url kept
2. **No URL, sender package known** → kind=`app`, title=sender app label (e.g. "X", "Kindle").
   Author unknown; source row is tappable to fill in. Sheet shows an optional
   **"Paste link"** field so the user can attach the tweet/page URL if they care.
3. **No signal** (e.g. pasted text) → title=`Clipping`; user edits source manually with
   autocomplete over existing sources.

**Source-correction memory:** when the user edits an auto-detected source, remember the mapping
(sender package or domain → corrected source) in a small `source_hints` table and pre-fill it
on the next share from the same origin.

All parsing lives in a pure, unit-tested **`ShareParser`**
(`SharedCapture(text, url?, sourceKind, sourceTitle, sourceAuthor)`), including stripping
"Read more at…"-style tails.

## Data model: Book → Source

Room migration v1→v2:

- `books` → **`sources`**: add `kind` (`book|article|tweet|web|app`), `url` (nullable).
  Existing rows get `kind=book`.
- `clips`: `bookId` → `sourceId`; add `url` (exact tweet/page URL, nullable); drop `imagePath`
  (page JPEGs are no longer stored — text only; existing image files deleted on migration).
- `ClipWithBook` → `ClipWithSource`; new `source_hints(origin, sourceId)` table.
- Book-snapping-by-embedding restricted to `kind=book`. Web/app clips find-or-create their
  source by `(kind, author-or-domain)`.

Embeddings, FTS, themes, related, search, RAG are unchanged — one clip corpus.

## Analysis

Reuse `Repository.analyze` with `pageContext=""` plus a source hint so the LLM prompt says
"this is a tweet by @x" and skips book-title guessing. Heuristic path: keyword tags + summary
only (no running-head title guess). Analysis never blocks saving; defaults apply if the user
saves before it finishes.

## UX

### Quick Save sheet (over the sending app)

Editable text preview (collapse past ~1000 chars with "Show more"), source row
(kind icon + title/author, tap → inline editor with autocomplete), optional paste-link field
when no URL was captured, kind chips (`quote` preselected), suggested tags (streamed in as
analysis completes), note field, **Save**. Save → toast "Saved to Insight" → `finish()` —
the user never leaves their reading flow (~2 taps, <5 s).

### Edge paths

- **No text in payload** → sheet opens with URL as source and empty text field.
- **Dismiss (swipe/back)** → nothing saved.
- **Duplicate** — exact-text match on save → "Already saved · View" (link to existing clip)
  instead of a second copy.

### Library

- Sources list gains kind icons and filter chips: All / Books / Web.
- Clip detail shows "Open original ↗" when `url` is present (VIEW intent).
- Search/Themes mix book and web clips with no ranking distinction.

## Durability

No page images are kept, so the entire library (Room DB: text, notes, tags, embeddings) fits
within Android Auto Backup's 25 MB quota. `allowBackup="true"` stays, plus a `backup_rules.xml`
including the database — uninstall/reinstall and new-phone restore recover everything silently.
Remove `Repository.saveImage` and the image pane in capture/highlight/clip-detail flows.
A manual export/import feature is deferred to its own future spec.

## Testing

- `ShareParser` unit tests: tweet URL share, Substack share, browser select-share,
  Kindle "Read more" tail, plain text, no-text payload.
- Room migration test v1→v2 (books/clips preserved as sources/kind=book; imagePath dropped).
- Repository tests: find-or-create source by kind, duplicate detection, source-hint recall.
- Manual on emulator: share from X, Substack, Chrome; toolbar action; paste path.

## Files touched (expected)

- New: `ShareActivity`, `ShareParser`, `ui/share/QuickSaveSheet.kt`
- Modified: `AndroidManifest.xml`, `data/Entities.kt`, `data/AppDatabase.kt` (+migration),
  `data/Daos.kt`, `data/Repository.kt`, `ai/Prompts.kt`, `ui/library/*` (icons/filters),
  `ui/library/ClipDetailScreen.kt` (Open original, remove image view), `ui/highlight/*` and
  `ui/CaptureStore.kt` (stop persisting page JPEGs), `app/src/main/res/xml/backup_rules.xml` (new)
