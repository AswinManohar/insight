/**
 * Motion vocabulary for the whole app. Pure numbers — no react-native or reanimated import —
 * so the values are unit-tested and the same file can feed both Reanimated and CSS.
 *
 * Springs use Reanimated's duration/dampingRatio form (Apple's two designer parameters).
 * Easings are cubic-bezier control points; wrap them with `Easing.bezier(...c)` at the edge.
 */
export const SPRING = {
    /** Default settle with no overshoot: things that appear without a finger on them. */
    settle: { duration: 400, dampingRatio: 1 },
    /** Snap back / reposition after a drag; pass `velocity` from the gesture. */
    reposition: { duration: 400, dampingRatio: 0.8 },
    /** Sheet, drawer, tray. */
    sheet: { duration: 300, dampingRatio: 0.8 },
    /** Must not pass a hard edge (a tray sliding to y = 0). */
    clamped: { duration: 300, dampingRatio: 0.8, overshootClamping: true },
} as const

export type Bezier = readonly [number, number, number, number]

export const EASE: Record<"out" | "inOut" | "sheet", Bezier> = {
    out: [0.23, 1, 0.32, 1],
    inOut: [0.77, 0, 0.175, 1],
    sheet: [0.32, 0.72, 0, 1],
}

export const DURATION = {
    press: 120,
    toggle: 180,
    enter: 200,
} as const

/** Press feedback scale on every pressable. */
export const PRESS_SCALE = 0.97
