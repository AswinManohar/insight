/**
 * THROWAWAY PERFORMANCE SPIKE — not shipping code.
 *
 * Proves (or disproves) that the app's signature interaction — swipe-select words on an
 * OCR'd page — can hold 60fps in React Native. This is a go/no-go gate for a rewrite.
 *
 * The architectural bar being tested: hit-testing (`hitWord` from `src/ocr/selection.ts`)
 * runs entirely on the UI thread inside Reanimated worklets. The word array lives in a
 * shared value, the pan gesture's callbacks are worklets that call `hitWord` directly, and
 * the Skia overlay reads the selection via `useDerivedValue` — no React state and no
 * `scheduleOnRN` while dragging. JS is touched only once, on gesture end, to commit the
 * span — plus one haptic tick per *new* word, fired from a threshold reaction, never per frame.
 */
import { Canvas, Path, Rect, Skia } from "@shopify/react-native-skia"
import { useMemo, useState } from "react"
import { StyleSheet, Text, View } from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import {
    useAnimatedReaction,
    useDerivedValue,
    useFrameCallback,
    useSharedValue,
} from "react-native-reanimated"
import { scheduleOnRN } from "react-native-worklets"

import { selectionDetent } from "../src/motion/detent"
import * as haptics from "../src/motion/haptics"
import { PressScale } from "../src/motion/PressScale"
import { SelectionTray } from "../src/motion/SelectionTray"
import { hitWord } from "../src/ocr/selection"
import { Box, OcrWord } from "../src/ocr/model"
import { ALPHA, BUTTON, COLOR, RADIUS, RULE, SPACE, TYPE } from "../src/ui/theme"

const LINES = 25
const WORDS_PER_LINE = 20
const LINE_HEIGHT = 34
const WORD_HEIGHT = 24
const PAGE_PADDING = SPACE.lg

/** Deterministic pseudo-random word width so the layout looks like real, ragged text. */
function wordWidth(seed: number): number {
    const jitter = (seed * 2654435761) % 97
    return 40 + jitter
}

function makeSyntheticPage(): OcrWord[] {
    const words: OcrWord[] = []
    let index = 0
    for (let line = 0; line < LINES; line++) {
        let x = PAGE_PADDING
        const top = PAGE_PADDING + line * LINE_HEIGHT
        for (let col = 0; col < WORDS_PER_LINE; col++) {
            const width = wordWidth(index)
            const box: Box = {
                left: x,
                top,
                right: x + width,
                bottom: top + WORD_HEIGHT,
            }
            words.push({
                index,
                text: `w${index}`,
                box,
                lineIndex: line,
                blockIndex: 0,
            })
            x += width + 8
            index++
        }
    }
    return words
}

export default function PerfSpikeScreen() {
    const words = useMemo(() => makeSyntheticPage(), [])
    const wordsShared = useSharedValue<OcrWord[]>(words)

    // Selection range, driven entirely from worklets during the drag.
    const firstIndex = useSharedValue(-1)
    const lastIndex = useSharedValue(-1)

    // Index of the word currently under the finger — the detent the haptic ticks on.
    const cursorIndex = useSharedValue(-1)
    const trayShown = useSharedValue(0)

    const [committedCount, setCommittedCount] = useState(0)
    const [liveCount, setLiveCount] = useState(0)
    const [fpsLabel, setFpsLabel] = useState(0)

    // Committed on gesture end, purely to show a JS-thread readout. The snap haptic pairs
    // with the tray already being on screen — never the only feedback.
    const commit = (count: number) => {
        setCommittedCount(count)
        if (count > 0) haptics.snap()
    }

    const pan = Gesture.Pan()
        .onBegin((e) => {
            'worklet'
            const hit = hitWord(wordsShared.get(), e.x, e.y)
            const idx = hit ? hit.index : -1
            firstIndex.set(idx)
            lastIndex.set(idx)
            cursorIndex.set(idx)
        })
        .onUpdate((e) => {
            'worklet'
            const hit = hitWord(wordsShared.get(), e.x, e.y)
            if (hit === null) return
            cursorIndex.set(hit.index)
            if (firstIndex.get() < 0) {
                firstIndex.set(hit.index)
                lastIndex.set(hit.index)
            } else {
                firstIndex.set(Math.min(firstIndex.get(), hit.index))
                lastIndex.set(Math.max(lastIndex.get(), hit.index))
            }
        })
        .onEnd(() => {
            'worklet'
            const count = firstIndex.get() >= 0 ? lastIndex.get() - firstIndex.get() + 1 : 0
            scheduleOnRN(commit, count)
        })

    // One tick per word crossed, on the UI thread; the tray flag flips in the same frame as
    // the first hit so the haptic and the visual are causally simultaneous.
    useAnimatedReaction(
        () => cursorIndex.get(),
        (next, prev) => {
            const ev = selectionDetent(prev ?? -1, next)
            if (ev.trayIn) trayShown.set(1)
            if (ev.trayOut) trayShown.set(0)
            if (ev.tick) scheduleOnRN(haptics.tick)
        },
    )

    // Skia overlay: a single path unioning every selected word's rect, rebuilt on the UI
    // thread whenever the selection range changes. No React state involved.
    const highlightPath = useDerivedValue(() => {
        'worklet'
        const path = Skia.Path.Make()
        const lo = firstIndex.get()
        const hi = lastIndex.get()
        if (lo < 0) return path
        const list = wordsShared.get()
        for (let i = lo; i <= hi && i < list.length; i++) {
            const b = list[i].box
            path.addRect(Skia.XYWHRect(b.left, b.top, b.right - b.left, b.bottom - b.top))
        }
        return path
    })

    // FPS measured on the UI thread from raw frame timestamps — not the JS event loop.
    // The readout itself is updated via a throttled scheduleOnRN (twice a second): that's
    // just the HUD text and is unrelated to the hit-testing hot path the architectural bar
    // cares about, which stays worklet-only for the whole duration of the drag.
    const frameCount = useSharedValue(0)
    const windowStart = useSharedValue(0)
    const reportHud = (fps: number, selected: number) => {
        setFpsLabel(fps)
        setLiveCount(selected)
    }
    useFrameCallback((frameInfo) => {
        'worklet'
        if (windowStart.get() === 0) {
            windowStart.set(frameInfo.timestamp)
        }
        frameCount.set((n) => n + 1)
        const elapsed = frameInfo.timestamp - windowStart.get()
        if (elapsed >= 500) {
            const fps = Math.round((frameCount.get() * 1000) / elapsed)
            frameCount.set(0)
            windowStart.set(frameInfo.timestamp)
            const selected = firstIndex.get() >= 0 ? lastIndex.get() - firstIndex.get() + 1 : 0
            scheduleOnRN(reportHud, fps, selected)
        }
    })

    const reset = () => {
        firstIndex.set(-1)
        lastIndex.set(-1)
        cursorIndex.set(-1)
        setCommittedCount(0)
        setLiveCount(0)
    }

    return (
        <View style={styles.container}>
            <View style={styles.hud}>
                <Text style={styles.hudText}>{fpsLabel} fps</Text>
                <Text style={styles.hudText}>{liveCount} selected</Text>
                <Text style={styles.hudText}>committed: {committedCount}</Text>
                <PressScale onPress={reset} style={styles.button}>
                    <Text style={styles.buttonText}>reset</Text>
                </PressScale>
            </View>
            <GestureDetector gesture={pan}>
                <View style={styles.canvasWrap}>
                    <Canvas style={StyleSheet.absoluteFill}>
                        {words.map((w) => (
                            <Rect
                                key={w.index}
                                x={w.box.left}
                                y={w.box.top}
                                width={w.box.right - w.box.left}
                                height={w.box.bottom - w.box.top}
                                color={COLOR.ink}
                                style="stroke"
                                strokeWidth={RULE.thin}
                                opacity={ALPHA.hairline}
                            />
                        ))}
                        <Path path={highlightPath} color={COLOR.marker} opacity={ALPHA.muted} />
                    </Canvas>
                </View>
            </GestureDetector>
            <SelectionTray shown={trayShown} style={styles.tray}>
                <Text style={styles.caps}>selected</Text>
                <PressScale onPress={reset} style={styles.button}>
                    <Text style={styles.buttonText}>clear</Text>
                </PressScale>
            </SelectionTray>
        </View>
    )
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: COLOR.paper,
    },
    hud: {
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE.lg,
        paddingHorizontal: SPACE.lg,
        paddingTop: SPACE.top,
        paddingBottom: SPACE.md,
    },
    hudText: {
        ...TYPE.label,
        fontVariant: ["tabular-nums"],
        color: COLOR.ink,
    },
    caps: {
        ...TYPE.caps,
        color: COLOR.ink,
    },
    button: {
        ...BUTTON,
        marginLeft: "auto",
        backgroundColor: COLOR.ink,
        borderRadius: RADIUS.pill,
    },
    buttonText: {
        ...TYPE.label,
        color: COLOR.paper,
    },
    tray: {
        position: "absolute",
        left: SPACE.lg,
        right: SPACE.lg,
        bottom: SPACE.xl,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        padding: SPACE.lg,
        backgroundColor: COLOR.sheet,
        borderRadius: RADIUS.panel,
        borderWidth: RULE.thick,
        borderColor: COLOR.ink,
    },
    canvasWrap: {
        flex: 1,
        backgroundColor: COLOR.page,
    },
})
