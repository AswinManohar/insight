import type { LlmGateway } from "./types"
import { QuotaGate } from "./quota"

/**
 * Shape of "the thing that generates text from a prompt" — restated here so this file has no
 * import on `@react-native-firebase/ai` (see `cloudLlmFirebase.ts` for why, and `engineNative.ts`
 * / `opSqliteDriver.ts` for the same pattern elsewhere in this codebase).
 */
export interface TextGenerator {
    generate(prompt: string, temperature: number): Promise<string>
}

export interface CloudLlmConfig {
    /** Firebase anonymous UID. Scopes the daily quota. */
    userId: string
    model: string
    temperature: number
    dailyQuota: number
}

export const DEFAULT_CLOUD_LLM_CONFIG: Omit<CloudLlmConfig, "userId"> = {
    model: "gemini-2.5-flash",
    temperature: 0.2,
    dailyQuota: 30,
}

/**
 * `LlmGateway` backed by Gemini via Firebase AI Logic. Readiness depends on network
 * reachability, remaining daily quota, and initialisation state — never on the model itself,
 * which is only reached from `generate()`.
 */
export class CloudLlm implements LlmGateway {
    private readonly generator: TextGenerator
    private readonly quota: QuotaGate
    private readonly config: CloudLlmConfig
    private readonly isOnline: () => boolean
    private initialised: boolean
    private quotaExhausted = false

    /**
     * @param generator Thin binding to the real model call (see the Firebase TODO below).
     * @param quota Daily call counter, shared across gateways for this user id.
     * @param config Model name, temperature, quota and user id — no Remote Config wiring yet.
     * @param isOnline Network reachability check, injected so this class has no platform
     *   dependency. Real wiring points this at `@react-native-community/netinfo` (not yet
     *   installed) or equivalent; defaults to always-online.
     * @param initialised Whether the underlying binding (auth, App Check) is ready to call.
     *   Defaults to true; pass false while anonymous sign-in is still in flight.
     */
    constructor(
        generator: TextGenerator,
        quota: QuotaGate,
        config: CloudLlmConfig,
        isOnline: () => boolean = () => true,
        initialised: boolean = true,
    ) {
        this.generator = generator
        this.quota = quota
        this.config = config
        this.isOnline = isOnline
        this.initialised = initialised
    }

    /** Marks the gateway initialised once anonymous sign-in / App Check attachment completes. */
    setInitialised(initialised: boolean): void {
        this.initialised = initialised
    }

    get isReady(): boolean {
        return this.unavailableReason == null
    }

    get unavailableReason(): string | null {
        if (!this.initialised) return "Getting ready — organising locally for now."
        if (!this.isOnline()) return "Offline — organised locally."
        if (this.quotaExhausted) return this.quotaExhaustedMessage()
        return null
    }

    /**
     * Refreshes the cached quota-exhausted flag from storage. `isReady`/`unavailableReason`
     * must be synchronous to satisfy `LlmGateway`, but quota lives in async storage — so the
     * flag is a cache, refreshed here and as a side effect of `generate()`. Callers that
     * display quota state (e.g. on app resume, or after local midnight) should call this first.
     */
    async refreshQuota(): Promise<void> {
        this.quotaExhausted = !(await this.quota.canSpend(this.config.userId))
    }

    private quotaExhaustedMessage(): string {
        const resets = this.quota.resetsAt()
        const time = resets.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
        return `Daily limit reached — organised locally (resets at ${time}).`
    }

    async generate(prompt: string, temperature?: number): Promise<string> {
        await this.refreshQuota()
        const reason = this.unavailableReason
        if (reason != null) throw new Error(reason)
        const result = await this.generator.generate(prompt, temperature ?? this.config.temperature)
        await this.quota.recordSuccess(this.config.userId)
        await this.refreshQuota()
        return result
    }
}

/*
 * TODO before this can run on device:
 * - Create the Firebase project, add the Android (and iOS) apps, download
 *   google-services.json / GoogleService-Info.plist (git-ignored).
 * - Reinstall @react-native-firebase/app, @react-native-firebase/auth, @react-native-firebase/ai.
 * - Re-add their config plugins to app.json.
 * - Enable Anonymous Auth in the Firebase console and sign in silently on first launch to get
 *   the `userId` this class needs.
 * - Enable App Check (Play Integrity in release, debug provider for dev/emulator builds).
 * - Write a `cloudLlmFirebase.ts`: the only file that imports `@react-native-firebase/ai`,
 *   implementing `TextGenerator` by calling `getGenerativeModel(...).generateContent(...)`.
 * - Wire an `isOnline` check (e.g. `@react-native-community/netinfo`, not yet installed).
 */
