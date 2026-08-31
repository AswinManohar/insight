import { ReactNode } from "react"
import { Pressable, PressableProps, StyleProp, ViewStyle } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"

import { DURATION, PRESS_SCALE } from "./config"
import { easeOut } from "./curves"

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

interface Props extends Omit<PressableProps, "style" | "children"> {
    style?: StyleProp<ViewStyle>
    children: ReactNode
}

/**
 * The one pressable. Feedback on press-in (scale 0.97, 120ms), commit on press-out — the
 * scale carries label and icon with it, which is what makes it read as physical. The same
 * on both platforms; no ripple, this is not a Material app. Meets the 44pt target via
 * `hitSlop` rather than growing the visual.
 */
export function PressScale({ style, children, onPressIn, onPressOut, ...rest }: Props) {
    const scale = useSharedValue(1)
    const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }))
    return (
        <AnimatedPressable
            hitSlop={8}
            pressRetentionOffset={12}
            {...rest}
            onPressIn={(e) => {
                scale.set(withTiming(PRESS_SCALE, { duration: DURATION.press, easing: easeOut }))
                onPressIn?.(e)
            }}
            onPressOut={(e) => {
                scale.set(withTiming(1, { duration: DURATION.press, easing: easeOut }))
                onPressOut?.(e)
            }}
            style={[style, animated]}
        >
            {children}
        </AnimatedPressable>
    )
}
