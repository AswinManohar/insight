import { Stack } from "expo-router"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { useReducedMotion } from "react-native-reanimated"

export default function RootLayout() {
    // Screen transitions are the platform's own; reduced motion swaps the push for a fade.
    const reduced = useReducedMotion()
    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <Stack
                screenOptions={{
                    headerShown: false,
                    animation: reduced ? "fade" : "default",
                }}
            />
        </GestureHandlerRootView>
    )
}
