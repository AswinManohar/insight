# Share Capture (React Native) — save highlights from any app or page

**Date:** 2026-08-25 · **Status:** approved — **Option A** chosen for v1
**Supersedes:** `2026-08-20-share-capture-design.md`, which targeted Kotlin/Room/Android only.

## Why this is a rewrite, not a port

The 2026-08-20 spec assumed things that no longer hold:

- **iOS was an explicit non-goal.** It no longer can be — `CLAUDE.md` makes cross-platform a
  requirement, and the product framing now names Substack and Twitter alongside physical books.
  iOS is where a lot of that reading happens.
- **A translucent `ShareActivity` hosted the sheet over the sending app.** That is an Android
  Activity concept with no iOS equivalent. On iOS a share target is a *separate app extension
  process* with its own bundle id, its own memory limits, and no access to the app's database
  unless you go through an App Group container. This is the single biggest change.
- **Room migration v1→v2.** There is no Room. The RN app uses op-sqlite with hand-written SQL and
  its own `SCHEMA_VERSION` in `mobile/src/data/schema.ts`.
- **`ACTION_PROCESS_TEXT`** (the text-selection toolbar action) is Android-only. iOS has no
  equivalent — selecting text there routes through the normal share sheet.

What survives unchanged is the valuable part: the **source recognition ladder** and the
**Book→Source** data model. Both are pure logic and port directly.

## Goal

Save text from anywhere — Twitter/X, Substack, browsers, any app — into Insight, on **both
platforms**, with the same organisation (kinds, tags, embeddings, themes, hybrid search, RAG) as
book captures. No page fetching, no new network use.

## Non-goals (v1)

Clipboard watcher, floating bubble, OpenGraph fetching, in-app article rendering for
swipe-highlighting, capturing images of pages, browser extensions.

## THE DECISION: how much UI lives in the share target

The old spec's UX promise was "the user never leaves their reading flow (~2 taps, <5 s)". On
Android that is free — a translucent Activity draws over the sending app. On iOS it is the whole
design question, and the two answers have very different costs.

**Option A — hand off to the app** (`expo-share-intent`)

One library, both platforms, one behaviour. The share sheet hands the payload to Insight and
Insight opens to the Quick Save screen. Expo Router supports this directly via `+native-intent.ts`.

- Simple, small, one dependency, easy to upgrade.
- No process isolation problem: the main app already owns the database, the embedder and the LLM.
- **Cost:** the user leaves their reading flow. Insight takes over the screen. This is a real
  regression against the old spec's central UX claim.

**Option B — a real in-extension sheet on iOS** (`expo-share-extension` + `expo-share-intent`)

The iOS extension renders its own React view, so the sheet genuinely floats over Twitter.

- Matches the intended UX on both platforms.
- **Cost, and it is not small:** the extension is a second bundle (`dev.insight.rn.ShareExtension`),
  a second React entry point, and a separate process with a tight memory budget. It **cannot open
  the app's SQLite database directly** — that needs an App Group shared container, and concurrent
  SQLite access from two processes is a real correctness hazard. It also cannot reasonably run
  MiniLM embeddings or call the LLM. And per the library's docs, React Native Firebase in an
  extension needs its own `GoogleService-Info.plist` target.

**Recommendation: Option A for v1.** Not because B is wrong, but because B's cost lands squarely on
the two things that are already the riskiest parts of this port — the database and the AI layer —
and buys a UX refinement. Ship A, measure whether the flow break actually bothers people, and
revisit. If we later want B, the clean shape is: the extension only *captures and queues* the raw
payload into the App Group, and the main app parses, embeds and saves on next launch. That keeps
one writer on the database, which is the invariant that matters.

**DECIDED 2026-08-25: Option A for v1.** The share hands off and Insight opens to Quick Save.
Option B stays on the table for a later version, and if we take it, the extension only captures
and queues the raw payload — the app remains the single writer to the database.

## Entry points

| Platform | Trigger | Mechanism |
|---|---|---|
| Android | Share sheet (`ACTION_SEND`, `text/plain`) | `expo-share-intent` |
| Android | Text-selection toolbar (`ACTION_PROCESS_TEXT`) | **Verify support** — may need a small custom config plugin; treat as a stretch goal, not v1 scope |
| iOS | Share sheet from any app | `expo-share-intent` (extension hands off to the app) |

## Source recognition — `src/share/shareParser.ts`

Ports directly from the old spec and stays **pure and unit-tested**, exactly like `selection.ts`
and `engine.ts`. No platform imports, so it runs in Node under Jest.

    export interface SharedCapture {
        text: string
        url?: string
        sourceKind: "book" | "article" | "tweet" | "web" | "app"
        sourceTitle: string
        sourceAuthor: string
    }

The ladder, unchanged in behaviour:

1. **URL in the payload** (extracted from the text and stripped, or supplied by the share intent):
   - `x.com|twitter.com/<user>/status/…` → `tweet`, title `X`, author `@user`, url kept
   - `<sub>.substack.com/p/<slug>` → `article`, title from subject or de-slugged path, author = subdomain
   - any other URL → `web`, title from subject or domain, url kept
2. **No URL but a known sender** → `app`, title = sending app's label. Sheet offers a
   "Paste link" field.
3. **No signal** → title `Clipping`; user edits the source manually with autocomplete.

Also strips "Read more at…"-style tails, as before.

**Cross-platform caveat to verify:** the old ladder leaned on Android's `activity.referrer` /
`callingPackage` to identify the sending app. iOS gives no equivalent sender identity. So rung 2
degrades to rung 3 on iOS unless a URL is present. `shareParser` must therefore take sender
identity as an **optional** input and behave sensibly without it — and the tests must cover the
absent-sender case explicitly.

## Data model: Book → Source

The RN schema (`src/data/schema.ts`) currently mirrors the original Kotlin `books`/`clips`. This
change is a real migration with a version bump, and per `CLAUDE.md` it needs a test that runs it
against seeded data from the previous version.

- `books` → **`sources`**, adding `kind` (`book|article|tweet|web|app`) and nullable `url`.
  Existing rows become `kind='book'`.
- `clips`: `bookId` → `sourceId`; add nullable `url`. (`imagePath` already exists in the RN schema
  and is unused — decide whether this migration drops it.)
- `ClipWithBook` → `ClipWithSource` throughout `dao.ts` and `repository.ts`.
- New `source_hints(origin, sourceId)` for source-correction memory.
- **Book-snapping by embedding restricts to `kind='book'`.** Web and app clips find-or-create their
  source by `(kind, author-or-domain)` instead. This matters: `bookByEmbedding` currently considers
  every clip with a `sourceId`, and letting tweets into that centroid would poison book detection.
- FTS, embeddings, themes, related, search and RAG are untouched — still one clip corpus.

## Analysis

Reuse `Repository.analyze()` with `pageContext=""` plus a source hint, so the prompt says "this is a
tweet by @user" and skips book-title guessing. This means `Prompts.analyze` gains a source-hint
parameter — keep the existing prompt's tuned wording and truncations intact.

Heuristic path: keyword tags and summary only, skipping `titleGuess` (which reads running heads off
a photographed page and is meaningless for a tweet).

Analysis never blocks saving. Defaults apply if the user saves before it finishes. As everywhere
else, no-LLM must be a complete path, not a degraded one.

## UX

**Quick Save screen** — editable text preview (collapsed past ~1000 chars), source row with kind
icon and inline editor with autocomplete, optional paste-link field, kind chips (`quote`
preselected), tags streaming in as analysis completes, note field, Save.

**Edge paths:** no text in payload → open with the URL as source and an empty text field; dismiss →
nothing saved; exact-text duplicate on save → "Already saved · View" rather than a second copy.

**Library:** source list gains kind icons and All / Books / Web filter chips; clip detail shows
"Open original ↗" when `url` is present; search and themes mix book and web clips with no ranking
distinction.

All of this is **blocked on the front-end design** like every other screen.

## Testing

- `shareParser` unit tests: tweet URL, Substack, browser select-share, "Read more" tail, plain
  text, no-text payload, **and the no-sender-identity case (iOS)**.
- Migration test: seeded previous-version data → sources/clips preserved, `kind='book'` applied,
  `sourceId` correctly remapped.
- Repository tests: find-or-create source by kind; duplicate detection; source-hint recall; and
  that `bookByEmbedding` ignores non-book sources.
- Manual, **both platforms**: share from X, Substack and a browser; the paste path; and on iOS
  confirm the extension hands off correctly from a cold start.

## Files touched (expected)

- **New:** `src/share/shareParser.ts`, `src/share/__tests__/shareParser.test.ts`,
  `app/+native-intent.ts`, a Quick Save route under `app/`
- **Modified:** `src/data/schema.ts` (migration), `dao.ts`, `repository.ts`, `src/ai/prompts.ts`
  (source hint), `app.json` (share-intent plugin, iOS extension config), library and clip-detail
  screens
- **Config:** `expo-share-intent` install, then `npx expo prebuild` — note this regenerates
  `android/` and `ios/`, so any hand-applied Gradle settings must be reapplied

## Open questions

1. ~~Option A or B~~ — **decided: A.**
2. Does `expo-share-intent` cover Android's `ACTION_PROCESS_TEXT`, or is that a custom plugin? If
   custom, it drops out of v1.
3. Does this migration drop the unused `imagePath` column, or leave it for the capture flow?
4. Sender-identity absence on iOS makes source-correction memory weaker there — acceptable for v1?
