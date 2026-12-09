/**
 * Hands-free activation: listens for "Hey Nucleus" / "Nucleus" with the browser's speech recognition
 * and calls onWake with whatever was said after the wake word ("Hey Nucleus, apply leave for Rahul"
 * → "apply leave for Rahul"). On-device recognition is requested where the browser offers it.
 *
 * Only the wake phrase is acted on; nothing is stored or sent to Nucleus servers by this listener.
 * Browsers still require one interaction with the page (or a granted microphone permission) before
 * audio can start; the first start may show the browser's microphone prompt.
 *
 * On-device recognition (Chrome `processLocally`) fails with `language-not-supported` until the browser's
 * language pack is installed. The listener then asks the browser to install it (on the next page gesture, as
 * the browser requires) instead of silently switching to server-side recognition: audio is PII.
 */
type RecognitionResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
export type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string; processLocally?: boolean;
  onresult: ((event: { resultIndex: number; results: RecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type OnDeviceOptions = { langs: string[]; processLocally: true };
export type RecognitionCtor = (new () => Recognition) & {
  available?: (options: OnDeviceOptions) => Promise<string>;
  install?: (options: OnDeviceOptions) => Promise<boolean>;
};

/** Why hands-free listening stopped: blocked by permission, no recognition service, or no on-device language pack. */
export type WakeBlockedReason = 'not-allowed' | 'service-not-allowed' | 'unavailable' | 'language-not-supported';

/**
 * The wake phrase, including what speech recognisers commonly return for "Nucleus" ("nucleas", "nuclius",
 * "new cleus"). Looser hearings ("nuclear", "new clear us") count only after a greeting, so ordinary speech
 * containing "nuclear" does not wake the assistant.
 */
const WAKE = /\b(?:(?:hey|hi|hello|ok|okay)[\s,]+(?:nucleus|nucleas|nucleous|nuclius|nucleos|new\s?cleus|nuclear|new\s?clear\s?us)|nucleus|nucleas|nucleous|nuclius)\b[\s,.!?]*/i;

/** Restart timing (ms): a recogniser that ran normally restarts at once; quick failures back off exponentially. */
export const WAKE_RESTART = { quickEndMs: 3_000, maxQuickEnds: 5, healthyDelayMs: 50, baseDelayMs: 500, maxDelayMs: 10_000 } as const;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function wakeWordSupported(): boolean {
  return recognitionCtor() !== null;
}

/** Text after the wake phrase, or null when the phrase was not said. */
export function afterWakeWord(transcript: string): string | null {
  const match = WAKE.exec(transcript);
  if (!match) return null;
  return transcript.slice(match.index + match[0].length).trim();
}

/** Delay before restarting after the recogniser ended, given how many quick ends happened in a row. */
export function restartDelay(quickEnds: number): number {
  if (quickEnds === 0) return WAKE_RESTART.healthyDelayMs;
  return Math.min(WAKE_RESTART.maxDelayMs, WAKE_RESTART.baseDelayMs * 2 ** quickEnds);
}

/** On-device recognisers ship packs per regional locale; a bare "en" is completed from the browser locale. */
export function recognitionLang(pageLang: string, browserLang = 'en-IN'): string {
  const lang = (pageLang || '').trim();
  if (!lang) return browserLang || 'en-IN';
  if (lang.includes('-')) return lang;
  return browserLang.toLowerCase().startsWith(`${lang.toLowerCase()}-`) ? browserLang : `${lang}-${lang === 'en' ? 'IN' : lang.toUpperCase()}`;
}

export type WakeListenerOptions = {
  /** Injected for tests; defaults to the browser's SpeechRecognition. */
  ctor?: RecognitionCtor | null;
  now?: () => number;
  /** Called the moment the recogniser first reports speech containing the wake phrase (for latency marks). */
  onHeard?: (at: number) => void;
};

export class WakeWordListener {
  private recognition: Recognition | null = null;
  private running = false;
  private woke = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  /** Restarts that ended within a few seconds; too many in a row means recognition is unavailable here. */
  private quickEnds = 0;
  private startedAt = 0;
  private lang = 'en-IN';
  private readonly ctor: RecognitionCtor | null;
  private readonly now: () => number;

  constructor(
    private readonly onWake: (rest: string) => void,
    private readonly onBlocked: (reason: WakeBlockedReason) => void,
    private readonly options: WakeListenerOptions = {},
  ) {
    this.ctor = options.ctor === undefined ? recognitionCtor() : options.ctor;
    this.now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  start(lang: string): void {
    if (this.running || !this.ctor) return;
    this.lang = lang || 'en-IN';
    const recognition = new this.ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = this.lang;
    if ('processLocally' in recognition) recognition.processLocally = true;
    recognition.onresult = (event) => {
      if (this.woke) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        const rest = afterWakeWord(result[0]?.transcript ?? '');
        // Act on the first (interim) hearing of the wake word: the live session's microphone captures
        // whatever follows, so there is no need to wait for the recogniser's final result.
        if (rest !== null) {
          this.options.onHeard?.(this.now());
          this.woke = true;
          this.stop();
          this.onWake(rest);
          return;
        }
      }
    };
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') { this.halt(); this.onBlocked(event.error); return; }
      if (event.error === 'language-not-supported') { this.halt(); this.onBlocked('language-not-supported'); }
      // 'no-speech', 'aborted', 'network', 'audio-capture': onend follows and the restart policy applies.
    };
    // Recognition stops by itself after silence; keep listening while enabled (restart at once when it ran
    // normally, back off when it keeps ending at once) and give up instead of restarting in a loop.
    recognition.onend = () => {
      if (!this.running) return;
      this.quickEnds = this.now() - this.startedAt < WAKE_RESTART.quickEndMs ? this.quickEnds + 1 : 0;
      if (this.quickEnds >= WAKE_RESTART.maxQuickEnds) { this.halt(); this.onBlocked('unavailable'); return; }
      this.restartTimer = setTimeout(() => {
        if (!this.running) return;
        try { this.startedAt = this.now(); recognition.start(); } catch { this.running = false; }
      }, restartDelay(this.quickEnds));
    };
    this.recognition = recognition;
    this.running = true;
    this.woke = false;
    this.quickEnds = 0;
    try { this.startedAt = this.now(); recognition.start(); } catch { this.running = false; }
  }

  /**
   * Ask the browser to install its on-device language pack (after `language-not-supported`). Browsers require a
   * user gesture: call from a click/keydown handler. Resolves true when the pack is (now) available.
   */
  async installOnDevice(): Promise<boolean> {
    const ctor = this.ctor;
    if (!ctor?.install) return false;
    const options: OnDeviceOptions = { langs: [this.lang], processLocally: true };
    try {
      const state = ctor.available ? await ctor.available(options) : 'downloadable';
      if (state === 'available') return true;
      if (state === 'unavailable') return false;
      return await ctor.install(options);
    } catch {
      return false;
    }
  }

  stop(): void {
    this.halt();
    try { this.recognition?.abort(); } catch { /* already stopped */ }
    this.recognition = null;
  }

  private halt(): void {
    this.running = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  get active(): boolean { return this.running; }
}
