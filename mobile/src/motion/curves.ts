import { Easing } from "react-native-reanimated"

import { EASE } from "./config"

/** `EASE` control points wrapped for Reanimated. Kept separate so `config.ts` stays pure. */
export const easeOut = Easing.bezier(...EASE.out)
export const easeInOut = Easing.bezier(...EASE.inOut)
export const easeSheet = Easing.bezier(...EASE.sheet)
