/**
 * Where the MiniLM weights live and whether they are there. Harness-only: nothing in the app
 * bundle imports this (the device gets the model as a Metro asset instead, see onnxEmbedder.ts).
 */
import { existsSync } from "node:fs"
import { join } from "node:path"

export const MODEL_ID = "Xenova/all-MiniLM-L6-v2"

/** `mobile/models`, resolved from this file rather than cwd so it works from any directory. */
export function modelsRoot(): string {
    return join(__dirname, "..", "..", "models")
}

export function modelDir(): string {
    return join(modelsRoot(), MODEL_ID)
}

export function vocabJsonPath(): string {
    return join(modelsRoot(), "vocab.json")
}

export function vocabTxtPath(): string {
    return join(modelDir(), "vocab.txt")
}

export function onnxPath(): string {
    return join(modelDir(), "onnx", "model_quantized.onnx")
}

export function isModelPresent(): boolean {
    return existsSync(onnxPath()) && existsSync(vocabJsonPath())
}

/** Fail fast with the command that fixes it — the harness never downloads anything itself. */
export function missingModelMessage(): string {
    return (
        `MiniLM weights not found under ${modelsRoot()} ` +
        `(expected onnx/model_quantized.onnx and models/vocab.json).\n` +
        `Run:  cd mobile && npm run models:fetch`
    )
}
