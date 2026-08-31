import TextRecognition from "@react-native-ml-kit/text-recognition"
import { OcrPage } from "./model"
import { toPage } from "./engine"

/**
 * The only file that imports the native ML Kit binding — kept separate from `engine.ts` so
 * that `toPage` stays importable (and testable) under Jest without loading a native module.
 *
 * Known device-level risk, unverified without a device: the Kotlin engine ran ML Kit against
 * an in-memory bitmap with rotation fixed at 0. This reads a file URI instead, and ML Kit
 * applies EXIF orientation itself when decoding a URI — so word boxes may not line up with
 * the displayed image until that is checked on a real device.
 */
export async function recognize(imageUri: string, width: number, height: number): Promise<OcrPage> {
    const result = await TextRecognition.recognize(imageUri)
    return toPage(result, width, height)
}
