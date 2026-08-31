/**
 * The only file importing expo-haptics. Every call is fire-and-forget and swallowed on
 * failure: haptics are off system-wide for many users and silent on most Android hardware,
 * so the visual must always stand alone and a haptic error must never reach a user flow.
 */
import * as Haptics from "expo-haptics"

function fire(p: Promise<void>): void {
    p.catch(() => {})
}

/** A value ticked past a step — a new word under the finger, a picker detent. */
export function tick(): void {
    fire(Haptics.selectionAsync())
}

/** Something snapped home — the tray appeared, a span committed, a sheet detent caught. */
export function snap(): void {
    fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light))
}

/** A heavy object landed or a destructive action fired. */
export function thud(): void {
    fire(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium))
}

export function success(): void {
    fire(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
}

export function failure(): void {
    fire(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error))
}
