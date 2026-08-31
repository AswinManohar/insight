/**
 * Free daily allowance of cloud LLM calls, counted per user id and reset at local midnight.
 * Pure logic over an injected key-value store and clock so it is testable without any
 * platform dependency — see `RemoteConfigSettings`/AsyncStorage wiring for the real store.
 */

/** Minimal async key-value store — implemented by AsyncStorage (or a fake) at the call site. */
export interface KeyValueStore {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
}

const DEFAULT_LIMIT = 30

function localDayKey(d: Date): string {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, "0")
    const day = String(d.getDate()).padStart(2, "0")
    return `${y}-${m}-${day}`
}

/** Local midnight at the start of the day *after* `d`. */
function nextLocalMidnight(d: Date): Date {
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0)
    return next
}

export class QuotaGate {
    private readonly store: KeyValueStore
    private readonly now: () => Date
    private readonly limit: number

    constructor(store: KeyValueStore, opts?: { now?: () => Date; limit?: number }) {
        this.store = store
        this.now = opts?.now ?? (() => new Date())
        this.limit = opts?.limit ?? DEFAULT_LIMIT
    }

    private key(userId: string): string {
        return `quota:${userId}:${localDayKey(this.now())}`
    }

    /** Calls used so far today for `userId`. Corrupt/missing storage reads as zero. */
    async usedToday(userId: string): Promise<number> {
        const raw = await this.store.getItem(this.key(userId))
        if (raw == null) return 0
        const n = Number(raw)
        return Number.isFinite(n) && n >= 0 ? n : 0
    }

    /** Whether `userId` has quota remaining right now. */
    async canSpend(userId: string): Promise<boolean> {
        return (await this.usedToday(userId)) < this.limit
    }

    /** Records one successful call. Call only after the call actually succeeded. */
    async recordSuccess(userId: string): Promise<void> {
        const used = await this.usedToday(userId)
        await this.store.setItem(this.key(userId), String(used + 1))
    }

    /** When the quota next resets for `userId` — the next local midnight. */
    resetsAt(): Date {
        return nextLocalMidnight(this.now())
    }
}
