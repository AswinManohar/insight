/**
 * Visual vocabulary for the whole app — the counterpart of `motion/config.ts`. Pure values,
 * no react-native import, so every screen draws from one place and the tokens are unit-tested.
 *
 * Source of truth: docs/design-direction.md ("1-bit riso zine"). Two tones plus the marker;
 * inversion instead of elevation; heavy grotesque caps for apparatus, serif for the quotes.
 */
export const COLOR = {
    /** Light panel ground. */
    paper: "#EFEBE3",
    /** Warm greige, recessed ground. */
    mat: "#DED8CE",
    /** The page itself — the one true white in the app. */
    page: "#FFFFFF",
    /** Raised sheet / tray ground. */
    sheet: "#FCFBF6",
    /** Near-black, warm. Type, rules, inverted panels. */
    ink: "#1E1E1C",
    /** Highlighter only. Nowhere else. */
    marker: "#F4D35E",
} as const

/** Opacity steps for ink drawn over paper (rules, word outlines, disabled text). */
export const ALPHA = {
    hairline: 0.15,
    muted: 0.6,
} as const

/** 4pt grid. */
export const SPACE = {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
    /** Clearance under the status bar on a headerless screen. */
    top: 56,
} as const

export const RADIUS = {
    /** Panels and trays. */
    panel: 18,
    /** Buttons and tags. */
    pill: 999,
} as const

/** Rule weights — thick/thin pairs, never shadows. */
export const RULE = {
    thin: 1,
    thick: 1.5,
} as const

/**
 * Fonts are embedded natively by the expo-font config plugin (app.json). Each file is named
 * by its PostScript name, which is what makes the same `fontFamily` string resolve on both
 * platforms. One family per voice; the weight is baked into the family name — never set
 * `fontWeight` alongside these, Android would synthesise a second bold.
 */
export const FONT = {
    /** Apparatus: labels, tabs, pills, counts, buttons, meta. */
    mono: "IBMPlexMono-Medium",
    monoBold: "IBMPlexMono-SemiBold",
    /** Book voice: quotes, book title and author, screen titles. */
    book: "OpenRunde-Regular",
    bookMedium: "OpenRunde-Medium",
    bookSemibold: "OpenRunde-Semibold",
    bookBold: "OpenRunde-Bold",
    /** The `insight` wordmark, and nothing else. */
    wordmark: "InstrumentSerif-Italic",
    /** The user's own note on a highlight — stored and shown in their hand. */
    note: "Caveat-Medium",
} as const

/** Sizes are the Paper artboards scaled up for a phone; the boards' 8–9.5px labels don't survive on-device. */
export const TYPE = {
    caps: { fontFamily: FONT.monoBold, fontSize: 11, lineHeight: 14, letterSpacing: 2, textTransform: "uppercase" },
    label: { fontFamily: FONT.mono, fontSize: 13, lineHeight: 18, letterSpacing: 0.3 },
    wordmark: { fontFamily: FONT.wordmark, fontSize: 28, lineHeight: 32 },
    title: { fontFamily: FONT.bookBold, fontSize: 34, lineHeight: 36, letterSpacing: -0.7 },
    quote: { fontFamily: FONT.book, fontSize: 19, lineHeight: 26 },
    attribution: { fontFamily: FONT.bookSemibold, fontSize: 15, lineHeight: 20 },
    body: { fontFamily: FONT.bookMedium, fontSize: 16, lineHeight: 24 },
    note: { fontFamily: FONT.note, fontSize: 21, lineHeight: 26 },
} as const

/** Every button in the app is this shape: ink pill, paper label. */
export const BUTTON = {
    paddingHorizontal: 16,
    paddingVertical: 10,
} as const
