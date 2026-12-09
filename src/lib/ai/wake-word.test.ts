import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WAKE_RESTART, WakeWordListener, afterWakeWord, recognitionLang, restartDelay,
  type Recognition, type RecognitionCtor,
} from "@/lib/ai/wake-word";

describe("wake word", () => {
  it("detects the wake phrase and returns the command that follows it", () => {
    expect(afterWakeWord("Hey Nucleus, apply casual leave for Rahul tomorrow")).toBe("apply casual leave for Rahul tomorrow");
    expect(afterWakeWord("ok nucleus show my payslips")).toBe("show my payslips");
    expect(afterWakeWord("Nucleus")).toBe("");
  });
  it("accepts common recogniser spellings of Nucleus", () => {
    expect(afterWakeWord("hey nucleas open leave")).toBe("open leave");
    expect(afterWakeWord("hey new cleus open leave")).toBe("open leave");
    expect(afterWakeWord("hey nuclear open leave")).toBe("open leave");
  });
  it("ignores speech without the wake phrase", () => {
    expect(afterWakeWord("apply leave for tomorrow")).toBeNull();
    expect(afterWakeWord("the nucleusx team")).toBeNull();
    expect(afterWakeWord("the nuclear plant report")).toBeNull();
  });
  it("completes a bare page language to a regional recogniser locale", () => {
    expect(recognitionLang("en", "en-GB")).toBe("en-GB");
    expect(recognitionLang("en", "fr-FR")).toBe("en-IN");
    expect(recognitionLang("hi-IN", "en-US")).toBe("hi-IN");
    expect(recognitionLang("", "en-US")).toBe("en-US");
  });
  it("restarts at once after a normal end and backs off after quick failures", () => {
    expect(restartDelay(0)).toBe(WAKE_RESTART.healthyDelayMs);
    expect(restartDelay(1)).toBe(WAKE_RESTART.baseDelayMs * 2);
    expect(restartDelay(20)).toBe(WAKE_RESTART.maxDelayMs);
  });
});

class FakeRecognition implements Recognition {
  static instances: FakeRecognition[] = [];
  static available = vi.fn(async () => "downloadable");
  static install = vi.fn(async () => true);
  continuous = false; interimResults = false; lang = ""; processLocally = false;
  onresult: Recognition["onresult"] = null; onerror: Recognition["onerror"] = null; onend: Recognition["onend"] = null;
  starts = 0; aborted = false;
  constructor() { FakeRecognition.instances.push(this); }
  start(): void { this.starts += 1; }
  stop(): void {}
  abort(): void { this.aborted = true; }
  hear(text: string): void {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] });
  }
}
const ctor = FakeRecognition as unknown as RecognitionCtor;

describe("WakeWordListener state machine", () => {
  let clock = 0;
  beforeEach(() => { vi.useFakeTimers(); clock = 0; FakeRecognition.instances = []; });
  afterEach(() => { vi.useRealTimers(); });

  it("wakes on the first interim hearing, stops listening and reports the heard time", () => {
    const onWake = vi.fn(); const onHeard = vi.fn();
    const listener = new WakeWordListener(onWake, vi.fn(), { ctor, now: () => clock, onHeard });
    listener.start("en-IN");
    const rec = FakeRecognition.instances[0]!;
    expect(rec.processLocally).toBe(true);
    expect(rec.interimResults).toBe(true);
    clock = 1234;
    rec.hear("hey nucleus show my leave");
    expect(onHeard).toHaveBeenCalledWith(1234);
    expect(onWake).toHaveBeenCalledWith("show my leave");
    expect(rec.aborted).toBe(true);
    expect(listener.active).toBe(false);
    rec.hear("hey nucleus again");
    expect(onWake).toHaveBeenCalledTimes(1);
  });

  it("restarts within the healthy delay after a normal end (no 500 ms deaf gap)", () => {
    const listener = new WakeWordListener(vi.fn(), vi.fn(), { ctor, now: () => clock });
    listener.start("en-IN");
    const rec = FakeRecognition.instances[0]!;
    clock = 10_000; rec.onend?.();
    vi.advanceTimersByTime(WAKE_RESTART.healthyDelayMs);
    expect(rec.starts).toBe(2);
    expect(listener.active).toBe(true);
  });

  it("gives up as unavailable after repeated quick ends", () => {
    const onBlocked = vi.fn();
    const listener = new WakeWordListener(vi.fn(), onBlocked, { ctor, now: () => clock });
    listener.start("en-IN");
    const rec = FakeRecognition.instances[0]!;
    for (let i = 0; i < WAKE_RESTART.maxQuickEnds; i++) { rec.onend?.(); vi.advanceTimersByTime(WAKE_RESTART.maxDelayMs); }
    expect(onBlocked).toHaveBeenCalledWith("unavailable");
    expect(listener.active).toBe(false);
  });

  it("stops at once on a missing on-device language pack and installs it on request", async () => {
    const onBlocked = vi.fn();
    const listener = new WakeWordListener(vi.fn(), onBlocked, { ctor, now: () => clock });
    listener.start("en-IN");
    const rec = FakeRecognition.instances[0]!;
    rec.onerror?.({ error: "language-not-supported" });
    rec.onend?.();
    vi.advanceTimersByTime(WAKE_RESTART.maxDelayMs);
    expect(onBlocked).toHaveBeenCalledWith("language-not-supported");
    expect(rec.starts).toBe(1);
    await expect(listener.installOnDevice()).resolves.toBe(true);
    expect(FakeRecognition.install).toHaveBeenCalledWith({ langs: ["en-IN"], processLocally: true });
  });

  it("reports a blocked microphone and does not restart", () => {
    const onBlocked = vi.fn();
    const listener = new WakeWordListener(vi.fn(), onBlocked, { ctor, now: () => clock });
    listener.start("en-IN");
    FakeRecognition.instances[0]!.onerror?.({ error: "not-allowed" });
    expect(onBlocked).toHaveBeenCalledWith("not-allowed");
    expect(listener.active).toBe(false);
  });
});
