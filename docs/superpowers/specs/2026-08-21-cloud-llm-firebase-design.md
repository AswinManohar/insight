# Cloud LLM via Firebase + Export/Import — v1 production design

**Date:** 2026-08-21 · **Status:** approved design, pre-implementation
**Builds on:** PR #1 (share capture, Book→Source) and PR #2 (folders, tags picker)

## Why

A 3 GB on-device model download is not viable for normal users. v1 ships with a cloud LLM
(Gemini via Firebase AI Logic) used by default, invisible sign-in, a free daily quota, and
no infrastructure of our own. Subscriptions, account linking and server-side limits follow
in v1.1. Users must always be able to take their notes out and move phones.

## Decisions

| Topic | Decision |
|---|---|
| LLM provider / SDK | Gemini via **Firebase AI Logic** (`com.google.firebase:firebase-ai`, Firebase BoM), Gemini Developer API backend. No backend of our own, no LiteLLM/OpenAI in v1 |
| On-device LLM | **Removed** from v1 (MediaPipe `tasks-genai`, `LlmEngine`, `ModelManager`, `ModelsScreen`, HF downloads, 64-bit-only `abiFilters`). `Heuristics` stays as offline / over-quota fallback. Code remains in git history |
| Identity | **Firebase anonymous auth**, created silently on first launch. No sign-in UI in v1. "Link Google account" is v1.1 |
| Quota | Free **N cloud calls/day** per anonymous UID; N, model name, temperature from **Remote Config** with in-app defaults (`llm_daily_quota=30`, `llm_model=gemini-2.5-flash`, `llm_temperature=0.2`). Counter in DataStore keyed by UID + local date; reinstall resets it (accepted for v1) |
| Abuse protection | **App Check** with Play Integrity in release, debug provider for emulator/debug builds |
| Monetisation | None in v1. v1.1: Play Billing via RevenueCat unlocking a higher quota; server-side enforcement then |
| Privacy story | "Only the highlighted passage (plus page context for book recognition) is sent to Google's Gemini to organise it; your library stays on your phone." README, onboarding line, Play privacy policy must say this |
| Export | Settings → **Export library**: Markdown (grouped by folder then source; each clip a blockquote with tags/note/date) and JSON (sources, clips, folders, memberships; no embeddings) via Storage Access Framework / share sheet. Folder overflow gets **Export folder as Markdown** |
| Import | Settings → **Import JSON**: merge; duplicate detection by exact text; sources/folders matched by (kind, author/title) / name |
| Phone switch | Library via Android Auto Backup / device-transfer (already configured) or Export→Import. Anonymous UID does not transfer (fresh quota only). Live multi-device sync is out of scope |

## Architecture

```
UI (SaveSheet / QuickSaveSheet / Library Ask)
   └─ Repository.analyze / analyzeShared / ask   (unchanged signatures)
        └─ CloudLlm : LlmGateway                 (ai/CloudLlm.kt, Firebase AI Logic)
              ├─ RemoteConfigSettings            (model, temperature, quota)
              ├─ QuotaGate                       (DataStore; pure day-rollover logic)
              └─ FirebaseAuth anonymous UID      (App Check attached automatically)
   fallback → Heuristics (offline, over quota, model error, safety block)
```

- `LlmGateway` interface: `val isReady: Boolean` (network + quota), `suspend fun generate(prompt: String, json: Boolean, temperature: Float?): String`, `val state: StateFlow<LlmState>` with `Ready | Offline | QuotaExhausted(resetsAt) | Error(msg)`.
- `analyze`/`analyzeShared` request JSON mode (`responseMimeType = "application/json"`) so `Prompts.parseAnalysis` keeps working; `ask` plain text.
- Every successful call increments the quota; failures do not.
- `Repository` logic unchanged: LLM result if ready, else heuristics; snapping/embeddings as today.

## UX changes

- Save sheets: status line becomes "Organising with Gemini…" / "Organised" / "Offline — organised locally" / "Daily limit reached — organised locally (resets at midnight)". Save never blocks.
- Ask: over quota or offline → existing "here are the most relevant highlights" path with the reason.
- Settings: remove "On-device AI"; add **Export library**, **Import JSON**, and a one-line usage counter ("12 of 30 AI calls used today").
- First launch: no onboarding wall; anonymous sign-in happens in the background; if it fails (no network) the app works with heuristics and retries later.

## Firebase project setup (manual, one-time)

Create project → add Android app `dev.insight.app` (debug + release SHA-256) → `google-services.json` into `app/` (git-ignored) → enable Anonymous Auth → enable Firebase AI Logic (Gemini Developer API) → Remote Config keys `llm_model`, `llm_daily_quota`, `llm_temperature` → App Check (Play Integrity; register debug token for emulator).

## Error handling

| Situation | Behaviour |
|---|---|
| No network | heuristics; status "offline"; no quota consumed |
| Quota exhausted | heuristics; status with reset time |
| Gemini error / safety block / malformed JSON | log, heuristics, no crash |
| Anonymous sign-in fails | app works; retry on next launch / network regain |
| Import JSON malformed | error toast, nothing written (validate fully before insert, transactional) |

## Testing

- Unit: `QuotaGate` (day rollover, limit, UID change resets), Remote Config defaults mapping, `MarkdownExporter`/`JsonExporter` output shape, JSON import merge/dedupe (pure functions over entity lists), existing `PromptsTest`.
- Manual (emulator with a real Firebase project + debug App Check token): anonymous UID created; save → Gemini tags/title; quota exhaustion flips to heuristics with message; Ask answers with citations; export Markdown + JSON via share sheet; import JSON on a fresh install restores sources/clips/folders; airplane mode → heuristics path.

## Out of scope (v1.1+)

Play Billing + RevenueCat, Link Google account, server-side quota, multi-device sync, LiteLLM/OpenAI gateway.
