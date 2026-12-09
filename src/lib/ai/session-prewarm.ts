/**
 * Pre-warmed voice session tokens, so "Hey Nucleus" does not wait for a token mint.
 *
 * A minted Gemini token may be used once and must open its socket within two minutes (NEW_SESSION_TTL_MINUTES in
 * src/server/ai/nucleus/session.ts). The prewarmer keeps at most one unused session, treats it as stale well before
 * that deadline, hands it out exactly once, and otherwise falls back to a fresh request. A failed warm-up is not an
 * error: the next activation simply fetches on demand. Clock and fetcher are injected so the latency gain is
 * measurable in a unit test.
 */

/** A cached session older than this is not used (the server allows 120 s to open the socket). */
export const PREWARM_MAX_AGE_MS = 90_000;

/** After a failed warm-up, wait before trying again: 30 s, doubling to 10 min. 401/403 (not allowed) waits the full 10 min. */
export const PREWARM_BACKOFF_BASE_MS = 30_000;
export const PREWARM_BACKOFF_MAX_MS = 600_000;

export type Taken<T> = { session: T; prewarmed: boolean; waitedMs: number };

export class SessionPrewarmer<T> {
  private cached: { session: T; at: number } | null = null;
  private inflight: Promise<T | null> | null = null;
  private failures = 0;
  private blockedUntil = 0;

  constructor(
    private readonly fetchWarm: () => Promise<T>,
    private readonly fetchCold: () => Promise<T>,
    private readonly now: () => number = () => Date.now(),
    private readonly maxAgeMs: number = PREWARM_MAX_AGE_MS,
  ) {}

  /** True when a usable pre-warmed session is held right now. */
  get ready(): boolean {
    return this.cached !== null && this.now() - this.cached.at < this.maxAgeMs;
  }

  /** Mint a session ahead of use, unless a fresh one is held or a mint is already running. Never throws. */
  warm(): Promise<T | null> {
    if (this.ready) return Promise.resolve(this.cached?.session ?? null);
    if (this.inflight) return this.inflight;
    if (this.now() < this.blockedUntil) return Promise.resolve(null);
    const started = this.now();
    this.inflight = this.fetchWarm()
      .then((session) => {
        this.cached = { session, at: started };
        this.failures = 0;
        this.blockedUntil = 0;
        return session;
      })
      .catch((error: unknown) => {
        const status = (error as { status?: number } | null)?.status;
        this.failures += 1;
        const wait = status === 401 || status === 403 ? PREWARM_BACKOFF_MAX_MS : Math.min(PREWARM_BACKOFF_BASE_MS * 2 ** (this.failures - 1), PREWARM_BACKOFF_MAX_MS);
        this.blockedUntil = this.now() + wait;
        return null;
      })
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  /**
   * The session to open now: the held one (single use, then forgotten), else the one being minted, else a fresh
   * cold request. `waitedMs` is how long the caller waited for it.
   */
  async take(): Promise<Taken<T>> {
    const started = this.now();
    if (this.ready && this.cached) {
      const { session } = this.cached;
      this.cached = null;
      return { session, prewarmed: true, waitedMs: 0 };
    }
    this.cached = null;
    if (this.inflight) {
      const session = await this.inflight;
      if (session !== null) {
        this.cached = null;
        return { session, prewarmed: true, waitedMs: this.now() - started };
      }
    }
    const session = await this.fetchCold();
    return { session, prewarmed: false, waitedMs: this.now() - started };
  }

  /** Forget any held session (sign-out, permission change). */
  clear(): void {
    this.cached = null;
    this.failures = 0;
    this.blockedUntil = 0;
  }
}
