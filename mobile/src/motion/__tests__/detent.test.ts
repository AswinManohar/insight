import { selectionDetent } from "../detent"

describe("selectionDetent", () => {
    it("is silent when nothing changed", () => {
        expect(selectionDetent(4, 4)).toEqual({ tick: false, trayIn: false, trayOut: false })
        expect(selectionDetent(-1, -1)).toEqual({ tick: false, trayIn: false, trayOut: false })
    })

    it("ticks once when the last-hit word moves to a new index", () => {
        expect(selectionDetent(4, 5)).toEqual({ tick: true, trayIn: false, trayOut: false })
        expect(selectionDetent(5, 4)).toEqual({ tick: true, trayIn: false, trayOut: false })
    })

    it("brings the tray in on the first word hit and ticks for that word too", () => {
        expect(selectionDetent(-1, 0)).toEqual({ tick: true, trayIn: true, trayOut: false })
    })

    it("sends the tray out when the selection is cleared, with no tick", () => {
        expect(selectionDetent(7, -1)).toEqual({ tick: false, trayIn: false, trayOut: true })
    })
})
