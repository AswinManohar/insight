# Insight — visual direction: 1-bit riso zine

Agreed 2026-08-19. Target: the six existing Compose screens (Android, 393×852).
Deliverable: artboards in Paper (paper.design) + a foundations sticker sheet.

## Reference reading

Five references, and they agree on more than "ink and paper":

- **Hair-style app UI** — the only real UI in the set. Two-tone, no colour: charcoal
  `~#242424` + warm greige `~#DCD6CE`. Screens *invert* — dark panel, light panel.
  Heavy grotesque CAPS stacked on two lines. Tiny caps labels. Pills, generous radius.
- **"the internet is making you SICK"** — riso/screenprint grain on oatmeal stock,
  bitmap display face, hand-drawn ink. The only reference carrying hue.
- **"PUT THE PHONE DOWN!"** — huge high-contrast serif caps + serif italic,
  **dithered 1-bit photography**, small-caps meta pinned to the top corners.
- **"Human Being" label** — pure black/white, thick rules, outlined pills,
  `INGREDIENTS:` block, barcode, icon grid in outlined squares. Product-label apparatus.
- **Pixel portraits** — 1-bit bitmap images in square frames, tiny caps header.

The retro register is **1-bit riso zine + product label**, not Victorian letterpress.

## Foundations

**Palette — two tones plus the marker.**

| Token | Value | Use |
|---|---|---|
| `Paper` | `#EFEBE3` | Light panel ground |
| `Mat` | `#DED8CE` | Warm greige, recessed ground |
| `Ink` | `#1E1E1C` | Near-black. Type, rules, inverted panels |
| `Marker` | `#F4D35E` | **Highlighter only.** Nowhere else. |

No other hue. `Marker` is the app's one piece of brand equity and is retained
strictly as the highlighter; retro comes from texture and type, not colour.

Note: the existing `Ink #1B1F2A` is blue-cool and reads digital. `#1E1E1C` is warm.

**Type — four faces, one role each** (decided 2026-08-29, supersedes "two voices").

| Role | Face | Where |
|---|---|---|
| Apparatus | IBM Plex Mono (Medium / SemiBold), letterspaced caps | Labels, tabs, pills, counts, buttons, page numbers, meta |
| Book voice | Open Runde (Regular → Bold) | Quotes, book title & author, screen titles, body copy |
| Wordmark | Instrument Serif Italic | The word `insight` on the default screen. Nowhere else. |
| The reader's hand | Caveat Medium | Notes, always — the note field and the notebook page (board 04B). Typed and stored in Caveat, never restyled. |

Bricolage Grotesque and Inter are retired. Tokens: `mobile/src/ui/theme.ts` (`FONT`, `TYPE`).

**Structure — inversion, not elevation.**

Panels flip ink-on-paper / paper-on-ink. **The selected thing is the inverted thing.**
This replaces every Material `Card`, shadow and tonal elevation. Rules are thick/thin
pairs. Corners: generous radius on panels (ref 1), outlined pills for tags (ref 4).

**Texture.**

- Subtle screenprint grain over the paper ground.
- **Dither the page photograph** to 1-bit halftone. This is the central idea: it makes
  the highlighter read as a real screenprint overlay instead of a translucent digital
  rectangle, and it removes the generic black camera backdrop.

## Per screen

1. **Insight** (default screen; the "Library" boards are this screen) — `insight` wordmark in the serif italic. Search on a ruled
   baseline, not a boxed field. `RECENT · BOOKS · THEMES` as caps tabs, active one
   inverted. Clips as entries: serif quote + caps meta, divided by thick/thin rule pairs.
   No FAB and no tab bar — the only thing at the foot is the `CAPTURE` bar. There are no HOME / LIBRARY tabs anywhere. "Ask" as a stamp toggle.
2. **Capture** — dithered camera preview, four corner registration ticks, ring shutter.
3. **Highlight** — dithered page on the paper mat (black backdrop dropped). Marker wash
   over selected words. Ruled tray below, selected text set in the serif.
4. **Save sheet** — `QUOTE` / `INSIGHT` / `IDEA` as outlined pills, selected one inverted.
   Tags typed onto a ruled line.
5. **Clip detail** — poster layout: huge serif quote, thick rule, caps attribution,
   an `INGREDIENTS:`-style meta block, related items with the match % as a marginal note.
6. **On-device AI** — the "Human Being" label applied almost literally: spec rows on
   rules, outlined icon grid for OCR / EMBEDDINGS / LLM status, hatched progress bar,
   barcode footer.

## Code dependency

`InsightTheme` prefers `dynamicLightColorScheme` / `dynamicDarkColorScheme` on Android 12+,
which discards this palette on most devices — see `ui/theme/Theme.kt`. **None of this
survives unless dynamic colour is dropped.** That is the single change the whole direction
rests on.

## Tooling state

Designs go on the Paper canvas via the Paper MCP (`http://127.0.0.1:29979/mcp`), which
only binds once Paper Desktop is running **with a file open**. Paper ships Linux builds
(AppImage/Deb/RPM). The MCP server registers at Claude Code startup, so Paper must already
be running when the session begins.
