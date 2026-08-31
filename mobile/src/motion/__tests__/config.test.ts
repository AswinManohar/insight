import { DURATION, EASE, SPRING } from "../config"

describe("motion config", () => {
    it("springs use Apple's duration/dampingRatio form, nothing overshoots past a hard edge", () => {
        expect(SPRING.settle).toEqual({ duration: 400, dampingRatio: 1 })
        expect(SPRING.sheet.dampingRatio).toBeLessThan(1)
        expect(SPRING.sheet.duration).toBe(300)
        expect(SPRING.clamped.overshootClamping).toBe(true)
    })

    it("entrance curves are ease-out (never start slow); only inOut may", () => {
        for (const name of ["out", "sheet"] as const) {
            const [x1, y1] = EASE[name]
            expect(y1).toBeGreaterThan(x1)
        }
        expect(EASE.inOut[3]).toBe(1)
    })

    it("UI durations stay under the 300ms ceiling; press feedback under 150ms", () => {
        expect(DURATION.press).toBeLessThanOrEqual(150)
        expect(DURATION.press).toBeGreaterThanOrEqual(100)
        expect(DURATION.toggle).toBeLessThanOrEqual(200)
        expect(DURATION.enter).toBeLessThanOrEqual(300)
    })
})
