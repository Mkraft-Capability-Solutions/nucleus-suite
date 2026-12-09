import { INPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE } from './nucleus-live';

/**
 * Microphone capture and speech playback for Nucleus AI.
 * Ported from helper/src/lib/ai/nucleus-audio.ts
 *
 * Two separate AudioContexts: capture at 16 kHz (Gemini Live input),
 * playback at 24 kHz (Gemini Live output). Playback is gapless via a
 * scheduled queue. Barge-in drops the entire queue instantly.
 */

export const CAPTURE_WORKLET_URL = '/worklets/nucleus-pcm.js';

/** Root-mean-square level of a PCM chunk, 0..1, for the on-screen orb meter. */
export function chunkLevel(pcm: ArrayBuffer): number {
  const samples = new Int16Array(pcm);
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] / 0x8000;
    sum += value * value;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 4);
}

/**
 * Warm audio contexts, created once inside the first page gesture (pointerdown/keydown) and reused.
 * Constructing an AudioContext opens the audio device synchronously (measured ~380 ms on the first one in
 * Chromium), so doing it at wake time would block the main thread past the 300 ms activation budget.
 */
let warmOutput: AudioContext | null = null;
let warmInput: { context: AudioContext; worklet: Promise<void> } | null = null;

function audioContextAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.AudioContext === 'function';
}

/** Create (or resume) the shared playback context. MUST be called synchronously inside a user gesture. */
export function warmAudioOutput(): AudioContext | null {
  if (!audioContextAvailable()) return null;
  try {
    if (!warmOutput || warmOutput.state === 'closed') warmOutput = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
    if (warmOutput.state === 'suspended') void warmOutput.resume();
    return warmOutput;
  } catch {
    return null;
  }
}

/**
 * Create the shared 16 kHz capture context and load the PCM worklet ahead of use, suspended until a capture
 * starts. No microphone stream is opened here. MUST be called synchronously inside a user gesture.
 */
export function warmAudioInput(): void {
  if (!audioContextAvailable() || (warmInput && warmInput.context.state !== 'closed')) return;
  try {
    const context = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
    const worklet = context.audioWorklet.addModule(CAPTURE_WORKLET_URL).then(() => context.suspend());
    warmInput = { context, worklet: worklet.catch(() => undefined) };
  } catch {
    warmInput = null;
  }
}

/** Two-note wake chime (Hz, seconds): start offset per note, attack, release, note length, peak gain. */
const WAKE_CHIME = { notes: [660, 880], step: 0.09, attack: 0.02, release: 0.16, length: 0.18, peak: 0.08, floor: 0.0001 } as const;

/** Instant "I heard you" chime on the warm playback context; silently skipped when audio is unavailable. */
export function playWakeChime(context: AudioContext | null = warmOutput): void {
  if (!context || context.state === 'closed') return;
  try {
    if (context.state === 'suspended') void context.resume();
    const now = context.currentTime;
    WAKE_CHIME.notes.forEach((frequency, index) => {
      const at = now + index * WAKE_CHIME.step;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(WAKE_CHIME.floor, at);
      gain.gain.exponentialRampToValueAtTime(WAKE_CHIME.peak, at + WAKE_CHIME.attack);
      gain.gain.exponentialRampToValueAtTime(WAKE_CHIME.floor, at + WAKE_CHIME.release);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + WAKE_CHIME.length);
    });
  } catch {
    // Audio unavailable: the orb still switches to listening.
  }
}

export class MicrophoneCapture {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private shared = false;

  constructor(private readonly onChunk: (pcm: ArrayBuffer, level: number) => void) {}

  async start(): Promise<void> {
    if (this.context) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not expose a microphone to the page.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const warm = warmInput && warmInput.context.state !== 'closed' ? warmInput : null;
    const context = warm?.context ?? new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
    this.context = context;
    this.shared = warm !== null;
    if (warm) await warm.worklet;
    else await context.audioWorklet.addModule(CAPTURE_WORKLET_URL);
    const source = context.createMediaStreamSource(this.stream);
    const node = new AudioWorkletNode(context, 'nucleus-pcm', { numberOfInputs: 1, numberOfOutputs: 0 });
    node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      this.onChunk(event.data, chunkLevel(event.data));
    };
    source.connect(node);
    this.source = source;
    this.node = node;
    if (context.state === 'suspended') await context.resume();
  }

  async stop(): Promise<void> {
    this.node?.port.close();
    this.node?.disconnect();
    this.node = null;
    this.source?.disconnect();
    this.source = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    // The warm context is kept (suspended) for the next activation; a private one is closed.
    if (this.shared) await this.context?.suspend().catch(() => undefined);
    else await this.context?.close();
    this.context = null;
    this.shared = false;
  }
}

export class SpeechPlayer {
  private context: AudioContext | null = null;
  private playHead = 0;
  private active: AudioBufferSourceNode[] = [];

  /** `shared`: the warm playback context from {@link warmAudioOutput}; it is reused and never closed here. */
  constructor(private readonly shared: AudioContext | null = null) {}

  ensureContext(): AudioContext {
    if (!this.context) this.context = this.shared && this.shared.state !== 'closed' ? this.shared : new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
    return this.context;
  }

  unlock(): void {
    try {
      const context = this.ensureContext();
      if (context.state === 'suspended') void context.resume();
    } catch {
      // AudioContext init fallback
    }
  }

  async enqueue(pcm: ArrayBuffer): Promise<void> {
    const context = this.ensureContext();
    if (context.state === 'suspended') await context.resume();
    const samples = new Int16Array(pcm);
    if (samples.length === 0) return;
    const buffer = context.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) channel[index] = samples[index] / 0x8000;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const startAt = Math.max(context.currentTime, this.playHead);
    source.start(startAt);
    this.playHead = startAt + buffer.duration;
    this.active.push(source);
    source.onended = () => { this.active = this.active.filter((candidate) => candidate !== source); };
  }

  /** Barge-in: stop everything queued and reset the play head to now. */
  flush(): void {
    for (const source of this.active) { try { source.stop(); } catch { /* already ended */ } }
    this.active = [];
    this.playHead = this.context?.currentTime ?? 0;
  }

  async close(): Promise<void> {
    this.flush();
    if (this.context && this.context !== this.shared) await this.context.close();
    this.context = null;
    this.playHead = 0;
  }
}
