/**
 * Decides what the selection gesture should *feel* like when the last-hit word index changes.
 * Pure and worklet-safe so it can run inside a `useAnimatedReaction` on the UI thread.
 *
 * - `tick`: a step detent was crossed → `Haptics.selectionAsync()` once (never per frame).
 * - `trayIn` / `trayOut`: the selection went from empty→non-empty or back → the tray moves.
 */
export interface DetentEvent {
    tick: boolean
    trayIn: boolean
    trayOut: boolean
}

export function selectionDetent(prevIndex: number, nextIndex: number): DetentEvent {
    'worklet'
    if (prevIndex === nextIndex) return { tick: false, trayIn: false, trayOut: false }
    const wasEmpty = prevIndex < 0
    const isEmpty = nextIndex < 0
    return {
        tick: !isEmpty,
        trayIn: wasEmpty && !isEmpty,
        trayOut: !wasEmpty && isEmpty,
    }
}
