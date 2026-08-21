# User-created Folders — implementation plan

## Context

Insight organises highlights by **Source** (where a clip came from — automatic), **tags** (model-suggested labels) and **Themes** (embedding clusters). None of these lets the user say *"this is for my essay"*. The user asked for **folders: named, user-curated collections of clips**. Decisions resolved in the grill-me session:

| Decision | Answer |
|---|---|
| What is a folder | A named, user-curated collection of clips; distinct from Sources/tags/Themes |
| Cardinality | Many-to-many — a clip can be in 0..n folders |
| Nesting | Flat (v1); schema can grow `parentId` later |
| Entry points | (1) folder chip row in both save sheets, (2) "Add to folder" in clip detail, (3) "Add clips" picker inside a folder. No bulk multi-select |
| Library | New **Folders** tab; folder screen with clips, Add clips, rename/delete, sort **Newest / By source**, folder-scoped search + Ask |
| Deletion | Deleting a folder removes memberships only; clips + sources untouched. Copy: *"Delete 'x'? Its N highlights stay in your library."* |
| Search | Folder name is a boost term in library search; inside a folder, search/Ask operate on that folder's clips only |
| Visual | All folders identical: Marker-yellow folder glyph with thin Ink outline, lowercase monospace label, 2-column grid (reference image). No per-folder colour/emoji. Deliberate second use of `Marker` (documented exception to the "highlighter only" rule) |
| Naming | Trimmed, 1–40 chars, unique case-insensitive; stored as typed, **rendered lowercase** |
| Empty state | One ghost folder "+ new folder"; no pre-made folders |
| Two-axis model | Source = where it's from (exactly one, automatic); Folder = what it's for (0..n, manual). Never call sources "folders"; clip cards inside a folder still show their source line |

Base branch: `feature/share-capture` (PR #1) at worktree `~/insight-share-capture` — folders build on the Source model and the `QuickSaveSheet`. Create a new branch `feature/folders` from it (or from `master` after PR #1 merges).

## Data model (Room v2 → v3, purely additive)

```
folders(id PK, name TEXT NOT NULL, createdAt INTEGER NOT NULL)
  UNIQUE INDEX index_folders_name ON folders(name COLLATE NOCASE)
clip_folders(clipId FK→clips.id CASCADE, folderId FK→folders.id CASCADE, addedAt INTEGER NOT NULL)
  PK(clipId, folderId); INDEX on folderId; INDEX on clipId
```

- `MIGRATION_2_3` = 2 `CREATE TABLE` + 3 `CREATE INDEX` statements, same style as `MIGRATION_1_2` in `data/AppDatabase.kt:22-60`; bump `version = 3`, `addMigrations(MIGRATION_1_2, MIGRATION_2_3)`. Room requires `PRAGMA foreign_keys` — declare `@ForeignKey(onDelete = CASCADE)` on the cross-ref entity and match it in SQL (`REFERENCES clips(id) ON DELETE CASCADE`).
- Folder list ordering: most recently used first (`MAX(clip_folders.addedAt)`, falling back to `createdAt`). Inside a folder: newest `addedAt` first.

## Files

**data/**
- `Entities.kt` — add `FolderEntity(id, name, createdAt)`, `ClipFolderEntity(clipId, folderId, addedAt)` (composite PK, FKs, indices), DTO `FolderWithCount(folder, count, lastUsed)`.
- `Daos.kt` — `FolderDao`: `insert`, `rename(id,name)`, `delete(id)`, `observeAllWithCounts(): Flow<List<FolderWithCount>>` (LEFT JOIN clip_folders GROUP BY), `byId`, `byNameNoCase(name)`; `ClipFolderDao`: `add(ClipFolderEntity)` (IGNORE on conflict), `remove(clipId, folderId)`, `observeClipIds(folderId): Flow<List<Long>>`, `observeFolderIdsForClip(clipId): Flow<List<Long>>`, `folderNamesForClip(clipId)`.
- `AppDatabase.kt` — entities list, `version = 3`, `MIGRATION_2_3`, new `folders()`/`clipFolders()` accessors.
- `Repository.kt` — `folders: Flow<List<FolderWithCount>>`; `createFolder(name): Result<Long>` (validate via pure `internal fun normalizeFolderName(raw): String?` — trim, 1..40, else null; duplicate → existing id); `renameFolder`, `deleteFolder(id)`; `addToFolder(clipId, folderId)`, `removeFromFolder`; `clipsInFolder(folderId, all): List<ClipWithSource>` (filter by id set, ordered by addedAt — DAO returns ordered ids); in `search()` add a boost when query matches a folder name the clip belongs to (precompute `Map<clipId, List<folderName>>` once per call via a new `clipFolderNames()` DAO query; same weight as the tag boost, 0.4f).

**ui/**
- `ui/library/FolderGlyph.kt` (new) — `@Composable FolderGlyph(size: Dp)`: `Canvas` drawing tab+body rounded rect, fill `Marker`, stroke `Ink` 1.5dp; `FolderTile(name, count, onClick)` = glyph + lowercase monospace label (`FontFamily.Monospace`). Reused at small size inside chips.
- `ui/library/LibraryScreen.kt` — add `View.FOLDERS` to the enum (`:74`) and a `when` arm (`:190-227`): 2-column `LazyVerticalGrid` of `FolderTile`s (+ a ghost "+ new folder" tile opening a name dialog; the grid's first item when empty is the only item → empty state). Pass a new `onOpenFolder: (Long) -> Unit` through `LibraryScreen`.
- `ui/library/FolderScreen.kt` (new) — `FolderScreen(folderId, onBack, onOpenClip)`: top bar (lowercase name, overflow: Rename / Delete with the confirmation copy), sort toggle `Newest | By source` (By source reuses the `groupBy sourceTitle` + `ExpandableGroup` pattern from `LibraryScreen.kt:192-217` with `KIND_ICONS`), scoped search field + Ask (copy the `LaunchedEffect(query…) → repo.search(query, folderClips)` / `repo.ask` pattern from `LibraryScreen.kt:95-143` passing only the folder's clips), clip list via existing `ClipCard(c, onClick, badge)` (`:253`) with a swipe/long-press "Remove from folder", and an **Add clips** FAB opening `AddClipsSheet`: searchable list of library clips not yet in the folder, checkbox multi-add.
- `ui/library/FolderPickerDialog.kt` (new) — shared dialog: list of folders with checkboxes (current memberships pre-checked) + "New folder…" inline field; used by clip detail. Mirrors `EditSourceDialog` (`ClipDetailScreen.kt:142-159`).
- `ui/library/ClipDetailScreen.kt` — top-bar action "Add to folder" (`:67-76`) → `FolderPickerDialog`; show folder membership chips under the source row (tap → navigate to folder; needs `onOpenFolder` param).
- `ui/highlight/SaveSheet.kt` (`after :114`) and `ui/share/QuickSaveSheet.kt` (`between :151 and :154`) — `FolderChipRow(folders, selected: Set<Long>, onToggle, onCreate)`: horizontally scrolling `FilterChip`s with the small glyph, most-recent first, plus a "+ new" chip (inline text field). After save: `SaveSheet` uses the returned clip id → `repo.addToFolder` for each selected; `QuickSaveSheet` on `SaveResult.Saved(clipId)` likewise (Duplicate branch: offer nothing). Save never blocks on folder state; nothing pre-selected.
- `MainActivity.kt` — `Routes.FOLDER = "folder/{id}"`, `fun folder(id)`, composable entry copying the `CLIP` route template (`:63-69`); wire `onOpenFolder` into `LibraryScreen` and `ClipDetailScreen`.
- `docs/design-direction.md` — add one line under Palette: *Marker is also the folder glyph fill — "things you made yourself are yellow" (highlights, folders).*

**Tests** (`app/src/test/java/dev/insight/app/`, plain JUnit4 like `RepositoryMatchingTest.kt`)
- `FolderNamingTest.kt` — `normalizeFolderName`: trims, rejects blank/>40, keeps case.
- `FolderOrderingTest.kt` — pure ordering helper for folder list (lastUsed desc, then createdAt desc) and in-folder ordering (addedAt desc) if extracted as pure functions.
- Extend `RepositoryMatchingTest`/search test if a pure `folderBoost(query, names)` helper is extracted.
- No Room instrumented test infra exists; migration verified manually (see below).

## Tags: pick from existing (user request, same release)

Today the model suggests tags and the user can type new ones; the user must also be able to **pick from their existing tags**. Same component in both `SaveSheet` and `QuickSaveSheet`, in the Tags section:
- `Repository.allTags(): Flow<List<Pair<String, Int>>>` — distinct tags with usage counts, derived from `clipsWithSources` (split `tags` CSV; pure helper `internal fun tagFrequencies(clips): List<Pair<String,Int>>` in `data/` — unit-tested).
- `TagsEditor(selected, suggested, existing, onChange)` (new `ui/common/TagsEditor.kt`, replacing the duplicated InputChip/AssistChip block in both sheets): selected tags as removable `InputChip`s; below, a horizontally scrolling row of the top ~12 existing tags not yet selected as toggle `FilterChip`s (most-used first); the "+ add tag" field shows an autocomplete dropdown of existing tags matching the prefix (case-insensitive) — tap to add; Enter adds as typed (lowercased). Model-suggested tags still pre-populate `selected` as today.
- `ClipDetailScreen` gets no tag editing in this release (unchanged).

## Implementation order (each step builds + tests green, one commit)
1. Entities + DAOs + `MIGRATION_2_3` + Repository folder API + naming/ordering unit tests.
2. `FolderGlyph`/`FolderTile`, Folders tab + create dialog, `Routes.FOLDER`, `FolderScreen` (list, rename, delete, sort, scoped search/Ask).
3. `FolderPickerDialog` + clip-detail "Add to folder" + membership chips; `AddClipsSheet` in `FolderScreen`.
4. `FolderChipRow` in `SaveSheet` and `QuickSaveSheet` + post-save membership.
5. `TagsEditor` with existing-tag picker + autocomplete in both sheets (replaces duplicated tag blocks); `tagFrequencies` unit test.
6. Search boost by folder name; README + design-direction note.

## Verification
- `./gradlew :app:testDebugUnitTest` green (existing 29 + new).
- Emulator (`emulator-5554` may still be running; AVD `Medium_Phone_API_36`): install current v2 APK, save two clips, then install v3 APK → no crash, clips intact (`adb logcat -d | grep -iE "FATAL|Room|Migration"`).
- Create folder from Folders tab (ghost tile) → appears as yellow tile, lowercase name; duplicate name (different case) rejected.
- Share a tweet (`adb shell am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "…" -n dev.insight.app/.share.ShareActivity`) → chip row shows folders, toggle one → saved clip appears in that folder with its 🐦 source line.
- Clip detail → Add to folder → membership chips show; tap chip → folder screen.
- Save sheet tags: existing-tags row shows most-used tags; typing "sto" offers "stoicism" from the autocomplete; tapping adds it.
- Folder screen: sort By source groups under 📖/🐦 headers; search box returns only folder clips; Add clips picker adds an old clip; Delete folder → confirmation copy → clips still in Recent/Books.
