import { MODEL_ID, isModelPresent, missingModelMessage, modelDir, vocabJsonPath } from "../modelPaths"

describe("modelPaths", () => {
    it("points at the pinned model repo", () => {
        expect(MODEL_ID).toBe("Xenova/all-MiniLM-L6-v2")
        expect(modelDir().endsWith("models/Xenova/all-MiniLM-L6-v2")).toBe(true)
        expect(vocabJsonPath().endsWith("models/vocab.json")).toBe(true)
    })

    it("tells the reader exactly how to fix a missing model", () => {
        const m = missingModelMessage()
        expect(m).toContain("npm run models:fetch")
        expect(m).toContain("models/vocab.json")
    })

    it("reports the model as present once it has been fetched", () => {
        // The harness is offline-by-design; this asserts the check agrees with the filesystem.
        const fs = require("node:fs") as typeof import("node:fs")
        expect(isModelPresent()).toBe(fs.existsSync(vocabJsonPath()))
    })
})
