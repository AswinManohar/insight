import { existsSync } from "node:fs"
import { join } from "node:path"

import { ALPHA, BUTTON, COLOR, FONT, RADIUS, RULE, SPACE, TYPE } from "../theme"

const APP_JSON = require("../../../app.json")

describe("theme tokens", () => {
    it("holds the direction palette: two tones plus the marker, all valid hex", () => {
        for (const v of Object.values(COLOR)) expect(v).toMatch(/^#[0-9A-F]{6}$/)
        expect(COLOR.ink).toBe("#1E1E1C")
        expect(COLOR.marker).toBe("#F4D35E")
        expect(Object.keys(COLOR)).toHaveLength(6)
    })

    it("keeps spacing on the 4pt grid", () => {
        for (const v of Object.values(SPACE)) expect(v % 4).toBe(0)
    })

    it("keeps every text style's line-height at or above its size, on a known family, never with a synthetic weight", () => {
        const families = new Set<string>(Object.values(FONT))
        for (const t of Object.values(TYPE)) {
            expect(t.lineHeight).toBeGreaterThanOrEqual(t.fontSize)
            expect(families.has(t.fontFamily)).toBe(true)
            expect(t).not.toHaveProperty("fontWeight")
        }
    })

    it("ships every font family as a file named by its PostScript name and registered with expo-font", () => {
        const plugin = APP_JSON.expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-font")
        const registered: string[] = plugin[1].fonts
        for (const family of Object.values(FONT)) {
            const entry = registered.find((f) => f.endsWith(`/${family}.ttf`) || f.endsWith(`/${family}.otf`))
            expect(entry).toBeDefined()
            expect(existsSync(join(__dirname, "../../..", entry as string))).toBe(true)
        }
    })

    it("reserves the serif for the wordmark and the hand for notes", () => {
        const serifUsers = Object.entries(TYPE).filter(([, t]) => t.fontFamily === FONT.wordmark).map(([k]) => k)
        const noteUsers = Object.entries(TYPE).filter(([, t]) => t.fontFamily === FONT.note).map(([k]) => k)
        expect(serifUsers).toEqual(["wordmark"])
        expect(noteUsers).toEqual(["note"])
    })

    it("has one pill button shape and ordered rule weights", () => {
        expect(RADIUS.pill).toBeGreaterThan(RADIUS.panel)
        expect(RULE.thick).toBeGreaterThan(RULE.thin)
        expect(BUTTON.paddingVertical).toBeLessThan(BUTTON.paddingHorizontal)
        expect(ALPHA.hairline).toBeLessThan(ALPHA.muted)
    })
})
