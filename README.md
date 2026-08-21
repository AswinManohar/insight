# Insight — keep the good bits, from anywhere, find them again

A minimal Android app for readers. Photograph a page from a *physical* book and swipe your finger
over the lines you love (Google-Lens style) — or select text in **any other app** (Chrome, Twitter/X,
Kindle, Reddit, …) and share it straight to Insight. Save it all as **quotes, insights or ideas**.
Everything — OCR, the language model, embeddings, search — runs **on-device**. No account, no cloud.

## What it does

| Step | Tech | Notes |
|---|---|---|
| Photograph a page | CameraX (or pick from gallery) | Auto-downscaled to ≤2200 px for OCR; the page photo itself is not kept once the clip is saved |
| Recognise text | **ML Kit Text Recognition v2** (bundled Latin model) | Word-level boxes, reading order fixed by sorting blocks top→bottom |
| Highlight by swiping | Custom Compose canvas | Finger drag hit-tests words; selects the contiguous span first→last hit (like text selection). Tap = whole line, two fingers = pinch/zoom, hyphenated line-breaks re-joined |
| Save from any app | Share sheet target + text-selection toolbar action (`ACTION_SEND` / `PROCESS_TEXT`) | `ShareParser` infers provenance — tweet, article, generic web page, or the sending app's own label — and pre-fills a quick-save sheet (text, source, tags) so most shares are a single tap |
| Recognise the book, tag, summarise, classify | **On-device LLM via MediaPipe LLM Inference** (Gemma 3n E2B/E4B, Gemma 3 1B, Phi-4 mini) | Prompt uses the page's running heads + passage, returns strict JSON. Falls back to heuristics (keyword tags, running-head title guess) if no model is installed |
| Self-organise | **Universal Sentence Encoder** embeddings (6 MB, bundled) | L2-normalised vectors stored in Room; nearest-neighbour "related", greedy clustering into "Themes", snapping new captures to an existing source by centroid similarity |
| Find things later | Hybrid search | Cosine similarity + SQLite FTS4 keyword hits + tag/source matches, blended. "Ask" mode does RAG: retrieve top passages → LLM answers with citations |
| Avoid re-saving the same thing | Duplicate detection | Re-sharing the same text (or the same link) surfaces "Already saved" with a jump to the existing clip instead of creating a copy |
| Remember corrections | Source-correction memory | Editing a source once (e.g. fixing a mis-parsed title) is remembered per app/site, so the next share from that place pre-fills the corrected source |
| Store | Room — `sources` (books, tweets, articles, web pages, apps) + `clips` + FTS index | 100 % local. Library text, tags and embeddings survive an uninstall via Android Auto Backup; the old per-book photo library is gone (see Notes) |
| Organise it yourself | **Folders** — user-curated, many-to-many collections | Distinct from Sources/tags/Themes: yellow folder tiles in a **Folders** tab, add a clip from either save sheet, clip detail's "Add to folder", or a folder's own "Add clips" picker; search and Ask can be scoped to a single folder |
| Reuse your own tags | Existing-tag picker | Both save sheets show your most-used tags as toggle chips and autocomplete existing tags as you type, alongside the model's suggestions |

## Build

```bash
# needs JDK 17+, Android SDK 35 (set sdk.dir in local.properties)
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest      # selection mapping, JSON parsing, vector math
```

## Installing an on-device LLM

Works without one (heuristic tags, manual book title). For book recognition, better tags,
summaries and "Ask your library":

1. Open **⚙ → On-device AI**.
2. Either **Download** a preset (Gemma models are licence-gated on Hugging Face — accept the
   licence, create a read token, paste it in the app), or **Import** any MediaPipe `.task` /
   `.litertlm` you already have (`adb push model.litertlm /sdcard/Download/`, then import).
3. Recommended: **Gemma 3n E2B** (≈3 GB, 6 GB+ RAM phones). **E4B** for best quality on flagships.
   **Gemma 3 1B** for older phones (weaker book recognition). **Phi-4 mini** is an open,
   ungated alternative.

The APK ships arm64-v8a + x86_64 native libs (LLM/TFLite runtimes are 64-bit only).

## Layout

```
app/src/main/java/dev/insight/app/
  ocr/       OcrEngine (ML Kit) · OcrModel (page/line/word) · Selection (lens-style span selection)
  ai/        LlmEngine (MediaPipe) · Embedder (USE) · ModelManager (downloads/imports) · Prompts + Heuristics
  share/     ShareParser (tweet/article/web/app provenance) · duplicate detection · source-correction memory
  data/      Room entities/DAOs (sources, clips, source_hints) · Vectors (cosine, clustering) · Repository (analyse, save, hybrid search, RAG)
  ui/        capture/ (CameraX) · highlight/ (canvas + SaveSheet) · share/ (quick-save sheet for SEND/PROCESS_TEXT) · library/ (search, sources, themes, detail, Folders tab + folder screen) · common/ (shared widgets, e.g. TagsEditor) · models/
```

## Notes / known limits

* USE embeddings compress cosine similarity into ~0.55–1.0; thresholds in `Repository` are tuned to that band. Swapping in a stronger embedder (e.g. EmbeddingGemma via LiteRT) only requires re-implementing `Embedder`.
* ML Kit's default recogniser is Latin-script; add the Chinese/Devanagari/Japanese/Korean ML Kit artifacts for other scripts.
* Book recognition quality depends on the model size and on the page carrying running heads / chapter titles; the user can always correct the title in the save sheet or clip detail.
* Page photos captured for OCR are not retained after a clip is saved — only the extracted text, tags, note and embedding are stored. The `books` table became `sources` (kind = book/tweet/article/web/app) to hold shared clips alongside book highlights; migrating from the pre-share-capture schema preserves every existing book and clip.
* Because no images are stored, the whole library (sources, clips, tags, embeddings) fits comfortably under Android Auto Backup's data quota and survives an app uninstall/reinstall — no export step needed.
