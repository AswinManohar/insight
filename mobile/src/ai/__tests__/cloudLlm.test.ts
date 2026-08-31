import { CloudLlm, CloudLlmConfig, TextGenerator } from "../cloudLlm"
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

function config(overrides: Partial<CloudLlmConfig> = {}): CloudLlmConfig {
    return { userId: "u1", model: "gemini-2.5-flash", temperature: 0.2, dailyQuota: 2, ...overrides }
}

describe("CloudLlm", () => {
    const now = () => new Date(2026, 0, 1, 10)

    it("is ready when online, initialised, and under quota", async () => {
        const quota = new QuotaGate(fakeStore(), { now, limit: 2 })
        const generator: TextGenerator = { generate: async () => "ok" }
        const llm = new CloudLlm(generator, quota, config())
        await llm.refreshQuota()
        expect(llm.isReady).toBe(true)
        expect(llm.unavailableReason).toBeNull()
    })

    it("is not ready and reports offline when isOnline returns false", async () => {
        const quota = new QuotaGate(fakeStore(), { now, limit: 2 })
        const generator: TextGenerator = { generate: async () => "ok" }
        const llm = new CloudLlm(generator, quota, config(), () => false)
        expect(llm.isReady).toBe(false)
        expect(llm.unavailableReason).toBe("Offline — organised locally.")
    })

    it("is not ready and reports 'getting ready' when not yet initialised", async () => {
        const quota = new QuotaGate(fakeStore(), { now, limit: 2 })
        const generator: TextGenerator = { generate: async () => "ok" }
        const llm = new CloudLlm(generator, quota, config(), () => true, false)
        expect(llm.isReady).toBe(false)
        expect(llm.unavailableReason).toBe("Getting ready — organising locally for now.")
        llm.setInitialised(true)
        expect(llm.isReady).toBe(true)
    })

    it("is not ready and reports the reset time once quota is exhausted", async () => {
        const store = fakeStore()
        const quota = new QuotaGate(store, { now, limit: 1 })
        const generator: TextGenerator = { generate: async () => "ok" }
        const llm = new CloudLlm(generator, quota, config({ dailyQuota: 1 }))

        await llm.generate("prompt") // consumes the only allowed call
        await llm.refreshQuota()

        expect(llm.isReady).toBe(false)
        expect(llm.unavailableReason).toMatch(/^Daily limit reached — organised locally \(resets at .+\)\.$/)
    })

    it("allows exactly the last call at the limit boundary, then refuses the next", async () => {
        const store = fakeStore()
        const quota = new QuotaGate(store, { now, limit: 2 })
        const generator: TextGenerator = { generate: async () => "ok" }
        const llm = new CloudLlm(generator, quota, config({ dailyQuota: 2 }))

        await expect(llm.generate("first")).resolves.toBe("ok")
        await expect(llm.generate("second")).resolves.toBe("ok") // last allowed call
        await expect(llm.generate("third")).rejects.toThrow(/Daily limit reached/)
    })

    it("records quota only on a successful call", async () => {
        const store = fakeStore()
        const quota = new QuotaGate(store, { now, limit: 5 })
        const generator: TextGenerator = { generate: async () => "ok" }
        const llm = new CloudLlm(generator, quota, config({ dailyQuota: 5 }))

        await llm.generate("prompt")
        expect(await quota.usedToday("u1")).toBe(1)
    })

    it("does not record quota when the underlying generator throws", async () => {
        const store = fakeStore()
        const quota = new QuotaGate(store, { now, limit: 5 })
        const generator: TextGenerator = { generate: async () => { throw new Error("network error") } }
        const llm = new CloudLlm(generator, quota, config({ dailyQuota: 5 }))

        await expect(llm.generate("prompt")).rejects.toThrow("network error")
        expect(await quota.usedToday("u1")).toBe(0)
    })

    it("passes the given temperature to the generator, defaulting to config", async () => {
        const store = fakeStore()
        const quota = new QuotaGate(store, { now, limit: 5 })
        const calls: number[] = []
        const generator: TextGenerator = {
            generate: async (_prompt, temperature) => {
                calls.push(temperature)
                return "ok"
            },
        }
        const llm = new CloudLlm(generator, quota, config({ temperature: 0.2, dailyQuota: 5 }))

        await llm.generate("prompt")
        await llm.generate("prompt", 0.9)

        expect(calls).toEqual([0.2, 0.9])
    })

    it("throws with the offline reason and does not call the generator when offline", async () => {
        const store = fakeStore()
        const quota = new QuotaGate(store, { now, limit: 5 })
        let called = false
        const generator: TextGenerator = { generate: async () => { called = true; return "ok" } }
        const llm = new CloudLlm(generator, quota, config({ dailyQuota: 5 }), () => false)

        await expect(llm.generate("prompt")).rejects.toThrow("Offline — organised locally.")
        expect(called).toBe(false)
    })
})
