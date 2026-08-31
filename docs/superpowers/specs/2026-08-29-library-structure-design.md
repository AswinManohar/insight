# Library structure — design decisions (2026-08-29)

Resolved by interview. Anything not listed here is still open.

## Root and navigation
- **Library is the home.** One root route. `Landing · Home` is first-run only, then never shown.
- The nav pill's HOME and LIBRARY collapse into one tab. Tabs: **Library · Capture**. Tabs never slide (`NativeTabs`, `animation: 'none'`).

## The folder tree (customizable library)
- One `folders` table: `id, parent_id NULL, kind ('root'|'book'|'folder'), name, author NULL, created_at, deleted_at NULL`.
- **Depth ≤ 2, enforced in the DAO**: roots → subfolders → notes. A third level is refused.
- **`Books` is a seeded root** (`kind='root'`, cannot be renamed or deleted). **Every book is a subfolder of `Books`** (`kind='book'`, carries `author`). Notes under `Books` live only inside a book — never loose in the root. `clips.book_id` becomes `clips.folder_id` → the book (attribution and filing are the same pointer here).
- **User roots** (Philosophy, Blog, …) hold notes directly *and* subfolders; their subfolders hold notes only.
- **One folder per note**: `clips.folder_id` is a single parent. Cross-cutting grouping is what themes and tags are for.
- **Save**: book is required (model guess, editable). A second optional "Folder" row on the save sheet re-files the note into a user folder; last-used folder is one tap away; default is the book itself.
- **Move**: notes re-file via a folder picker on Clip detail ("Move to…") and the save sheet. **Folders never re-parent** — create / rename / delete in place only.
- **Delete cascades to notes** (user decision). Safeguard: confirm sheet with the count ("Delete Philosophy and its 14 notes?"), `haptics.thud()` on confirm, **soft delete (`deleted_at`) + 10 s Undo toast**, purge after. This is the only path that removes clips.
- Migration: v2 → v3 creates `folders`, seeds `Books`, converts every `books` row into a `kind='book'` folder under it, rewrites `clips.book_id` → `folder_id`. Test against seeded v2 data.

## Library screen (one route, four views)
- Chips **Recent / Books / Folders / Themes** swap the list body in place. No push; the chip is screen state.
- **Search is global** (`Repository.search()`, FTS + semantic) and ignores the chip. While the query is non-empty the results replace the list and the chips are disabled.
- **Recent**: clips by capture date, a plain list.
- **Books**: one row per book — title, author, clip count, last-added — sorted by last capture. No covers (nothing to fetch; private by default). Tap opens the book deck.
- **Folders**: the user roots as rows (+ "New folder"). Opening a root shows its subfolders as rows, then its own notes; a subfolder shows notes only.
- **Folder note row**: first few lines of the passage (clamped), date, title if any, tags — and the book it came from. A list, not a deck.
- **Themes**: stored themes first, then unnamed cluster proposals as `Untitled · N clips`.
- **Empty library**: book doodle + "Point the camera at a page" + a real Capture button. No sample data.

## Book = the note deck (replaces the coloured grid; deck is book-only)
- One metaphor per screen: header (title, author, count) + a **pile of lined notes** in the save-sheet aesthetic (`04 · Save sheet` paper).
- **Newest capture on top.**
- **Three visible**: top note + two peeking behind, offset 8 px, scaled 0.96 / 0.92.
- **Swipe up cycles**: the top note flies up, shrinks, and re-enters at the bottom of the pile; swipe down reverses. Infinite; nothing is lost. iOS-Wallet feel.
- **No flip.** Tap on the top note opens `05 · Clip detail` (assumption: tap = commit, swipe = browse). Share / Edit / Delete live only on Clip detail.
- **Position**: tabular `3 / 8` counter under the deck **plus** a tap-to-jump strip of tiny tiles.
- **One clip**: a single flat note, no pile; swipe rubber-bands and does nothing.
- Deck is the book's signature only — Recent and Themes stay lists.

## Themes are stored and user-named
- Schema: `themes(id, name, created_at)` + `clip_themes(clip_id, theme_id)`, in the same v3 migration as folders.
- `Repository.clusters()` keeps proposing; a cluster becomes a theme only when the user names it.
- **Naming**: in the Themes view, tapping an `Untitled` proposal opens its clip list with the title as an editable field; saving the name stores the theme. Rename from the same field.
- **Growth: suggest, don't auto-add.** On save, if the clip is within `SIM_CLUSTER` of a stored theme's centroid, the save sheet offers "Add to “<name>”". Membership never changes silently.

## Deferred / rejected
- Per-book tile colours (grid is gone).
- Unlimited nesting; many folders per note; drag-and-drop re-parenting; loose notes in the Books root.
- Themes as `theme:` tags (can't rename).
- Deck everywhere; sample clips; flip-to-back.

## Motion hooks (see `src/motion/`)
- Deck cycle: `Gesture.Pan` on the top note, `SPRING.reposition` with gesture velocity, dismissal on velocity **or** distance, rubber-band at the single-note edge; `haptics.snap()` when the next note lands.
- Jump strip: `haptics.tick()` per tile crossed.
- Theme rename commit: `haptics.success()`.
