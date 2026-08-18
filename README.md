# Insight — highlight real books, keep the good bits, find them again

A minimal Android app for readers of *physical* books. Photograph a page, swipe your finger over
the lines you love (Google-Lens style), and save them as **quotes, insights or ideas**. Everything
— OCR, the language model, embeddings, search — runs **on-device**. No account, no cloud.

## What it does

| Step | Tech | Notes |
|---|---|---|
| Photograph a page | CameraX (or pick from gallery) | Auto-downscaled to ≤2200 px for OCR |
| Recognise text | **ML Kit Text Recognition v2** (bundled Latin model) | Word-level boxes, reading order fixed by sorting blocks top→bottom |
| Highlight by swiping | Custom Compose canvas | Finger drag hit-tests words; selects the contiguous span first→last hit (like text selection). Tap = whole line, two fingers = pinch/zoom, hyphenated line-breaks re-joined |
| Recognise the book, tag, summarise, classify | **On-device LLM via MediaPipe LLM Inference** (Gemma 3n E2B/E4B, Gemma 3 1B, Phi-4 mini) | Prompt uses the page's running heads + passage, returns strict JSON. Falls back to heuristics (keyword tags, running-head title guess) if no model is installed |
| Self-organise | **Universal Sentence Encoder** embeddings (6 MB, bundled) | L2-normalised vectors stored in Room; nearest-neighbour "related", greedy clustering into "Themes", snapping new captures to an existing book by centroid similarity |
| Find things later | Hybrid search | Cosine similarity + SQLite FTS4 keyword hits + tag/book matches, blended. "Ask" mode does RAG: retrieve top passages → LLM answers with citations |
| Store | Room (books, clips, FTS index) + JPEG of the page | 100 % local |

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
  data/      Room entities/DAOs · Vectors (cosine, clustering) · Repository (analyse, save, hybrid search, RAG)
  ui/        capture/ (CameraX) · highlight/ (canvas + SaveSheet) · library/ (search, books, themes, detail) · models/
```

## Notes / known limits

* USE embeddings compress cosine similarity into ~0.55–1.0; thresholds in `Repository` are tuned to that band. Swapping in a stronger embedder (e.g. EmbeddingGemma via LiteRT) only requires re-implementing `Embedder`.
* ML Kit's default recogniser is Latin-script; add the Chinese/Devanagari/Japanese/Korean ML Kit artifacts for other scripts.
* Book recognition quality depends on the model size and on the page carrying running heads / chapter titles; the user can always correct the title in the save sheet or clip detail.
