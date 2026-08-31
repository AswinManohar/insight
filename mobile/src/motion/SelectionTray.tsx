import { ReactNode } from "react"
import { StyleProp, ViewStyle } from "react-native"
import Animated, {
    ReduceMotion,
    SharedValue,
    useAnimatedStyle,
    useSharedValue,
    withSpring,
} from "react-native-reanimated"

import { SPRING } from "./config"

interface Props {
    /** 1 = shown, 0 = hidden. Driven from a worklet so React never re-renders mid-drag. */
    shown: SharedValue<number>
    style?: StyleProp<ViewStyle>
    children: ReactNode
}

/**
 * The "Selected — N lines" tray on the Highlight screen. Slides up by its own measured
 * height on the first word hit and back down on Clear — measured, not hardcoded, so font
 * scaling can't leave it half-visible. The spring is clamped so it never passes y = 0.
 * Reduced motion collapses the spring to a jump; opacity still explains the state.
 */
export function SelectionTray({ shown, style, children }: Props) {
    const height = useSharedValue(0)
    const animated = useAnimatedStyle(() => {
        const visible = shown.get() > 0
        return {
            transform: [
                {
                    translateY: withSpring(visible ? 0 : height.get() + 16, {
                        ...SPRING.clamped,
                        reduceMotion: ReduceMotion.System,
                    }),
                },
            ],
            opacity: withSpring(visible ? 1 : 0, SPRING.settle),
        }
    })
    return (
        <Animated.View
            style={[style, animated]}
            onLayout={(e) => height.set(e.nativeEvent.layout.height)}
        >
            {children}
        </Animated.View>
    )
}
