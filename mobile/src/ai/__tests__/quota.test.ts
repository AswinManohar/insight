import { KeyValueStore, QuotaGate } from "../quota"

function fakeStore(initial: Record<string, string> = {}): KeyValueStore {
    const data = new Map(Object.entries(initial))
    return {
        async getItem(key) {
            return data.has(key) ? data.get(key)! : null
        },
        async setItem(key, value) {
            data.set(key, value)
        },
    }
}

describe("QuotaGate", () => {
    it("starts at zero used with full quota available", async () => {
        const gate = new QuotaGate(fakeStore(), { now: () => new Date(2026, 0, 1, 10), limit: 3 })
        expect(await gate.usedToday("u1")).toBe(0)
        expect(await gate.canSpend("u1")).toBe(true)
    })

    it("records a success and reflects it in usedToday", async () => {
        const store = fakeStore()
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 10), limit: 3 })
        await gate.recordSuccess("u1")
        expect(await gate.usedToday("u1")).toBe(1)
        await gate.recordSuccess("u1")
        expect(await gate.usedToday("u1")).toBe(2)
    })

    it("refuses spend once the limit is reached, allows the last call under it", async () => {
        const store = fakeStore()
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 10), limit: 2 })
        expect(await gate.canSpend("u1")).toBe(true)
        await gate.recordSuccess("u1")
        expect(await gate.canSpend("u1")).toBe(true) // last allowed call
        await gate.recordSuccess("u1")
        expect(await gate.canSpend("u1")).toBe(false) // now refused
        expect(await gate.usedToday("u1")).toBe(2)
    })

    it("rolls over at local midnight, not UTC midnight", async () => {
        const store = fakeStore()
        let now = new Date(2026, 0, 1, 23, 59)
        const gate = new QuotaGate(store, { now: () => now, limit: 5 })
        await gate.recordSuccess("u1")
        await gate.recordSuccess("u1")
        expect(await gate.usedToday("u1")).toBe(2)

        now = new Date(2026, 0, 2, 0, 1) // one local day later
        expect(await gate.usedToday("u1")).toBe(0)
        expect(await gate.canSpend("u1")).toBe(true)
    })

    it("does not carry forward a previous day's stored value", async () => {
        // Pre-seed a count under yesterday's key only; today's key is untouched.
        const store = fakeStore({ "quota:u1:2025-12-31": "10" })
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 8), limit: 5 })
        expect(await gate.usedToday("u1")).toBe(0)
    })

    it("scopes the count by user id — switching users starts a fresh count", async () => {
        const store = fakeStore()
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 8), limit: 5 })
        await gate.recordSuccess("alice")
        await gate.recordSuccess("alice")
        expect(await gate.usedToday("alice")).toBe(2)
        expect(await gate.usedToday("bob")).toBe(0)
    })

    it("treats corrupt stored data as zero used today", async () => {
        const store = fakeStore({ "quota:u1:2026-01-01": "not-a-number" })
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 8), limit: 5 })
        expect(await gate.usedToday("u1")).toBe(0)
        expect(await gate.canSpend("u1")).toBe(true)
    })

    it("treats a negative stored value as zero used today", async () => {
        const store = fakeStore({ "quota:u1:2026-01-01": "-4" })
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 8), limit: 5 })
        expect(await gate.usedToday("u1")).toBe(0)
    })

    it("reports the next local midnight as the reset time", async () => {
        const gate = new QuotaGate(fakeStore(), { now: () => new Date(2026, 0, 1, 15, 30), limit: 5 })
        const resets = gate.resetsAt()
        expect(resets.getFullYear()).toBe(2026)
        expect(resets.getMonth()).toBe(0)
        expect(resets.getDate()).toBe(2)
        expect(resets.getHours()).toBe(0)
        expect(resets.getMinutes()).toBe(0)
    })

    it("uses the real clock when no `now` is given", async () => {
        const gate = new QuotaGate(fakeStore())
        expect(await gate.usedToday("u1")).toBe(0)
        expect(await gate.canSpend("u1")).toBe(true)
    })

    it("uses the default limit of 30 when none is given", async () => {
        const store = fakeStore()
        const gate = new QuotaGate(store, { now: () => new Date(2026, 0, 1, 8) })
        for (let i = 0; i < 30; i++) {
            await gate.recordSuccess("u1")
        }
        expect(await gate.canSpend("u1")).toBe(false)
    })
})
