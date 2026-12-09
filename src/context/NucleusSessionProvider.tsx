"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MicrophoneCapture, SpeechPlayer, chunkLevel, playWakeChime, warmAudioInput, warmAudioOutput } from '@/lib/ai/nucleus-audio';
import { NucleusLiveSession } from '@/lib/ai/nucleus-live';
import { findAction, validateDraft, submitDraft, type ActionDraft, type TraceEntry } from '@/lib/ai/nucleus-catalog';
import { publishNavigateAndFill } from '@/lib/ai/action-bus';
import { WakeWordListener, recognitionLang, wakeWordSupported } from '@/lib/ai/wake-word';
import { isServerTool } from '@/lib/ai/nucleus-tools';
import type { LiveFunctionCall, LiveFunctionResponse } from '@/lib/ai/nucleus-live';
import { navigationCatalog } from '@/lib/navigation-catalog';
import { spokenSleepIntent } from '@/lib/ai/assistant-intents';
import { SessionPrewarmer } from '@/lib/ai/session-prewarm';
import { useTranslation } from '@/context/I18nContext';
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * Nucleus AI live voice session — held above the router in the workspace layout.
 * Ported from helper/src/components/hrms/nucleus-session-provider.tsx
 *
 * The session (WebSocket + microphone) lives here, not in the VoiceNavigator modal,
 * so navigating between modules does not close the socket mid-sentence.
 */

export type OrbLevels = { user: number; assistant: number };
export type Status = 'idle' | 'connecting' | 'live' | 'error';
export type Turn = { role: 'user' | 'assistant'; text: string };
export type OpenedScreen = { moduleId: string; label: string; href: string; at: number };

export type SessionAttributes = {
  socketUrl: string;
  setup: Record<string, unknown>;
  runId: string | null;
  transcriptRecorded: boolean;
  model: string;
  actions: Array<{ name: string; summary: string }>;
  /** First name (or full name) the assistant greets the person with; null → neutral greeting. */
  greetingName?: string | null;
};

/** Chunks of microphone audio (~50 ms each) kept while the socket opens, so nothing said after the wake word is lost. */
const EARLY_AUDIO_CHUNKS = 160;
/** A chunk louder than this counts as speech: the person started talking before the socket was ready. */
const SPEECH_LEVEL = 0.05;
/** Time for the spoken farewell to finish playing before a "sleep" / "bye" closes the session. */
const FAREWELL_MS = 1_800;
/** Re-mint the pre-warmed session this often while hands-free listening is on and the tab is in use. */
const PREWARM_REFRESH_MS = 80_000;
/** Stop re-minting after this long without any interaction with the page. */
const PREWARM_IDLE_MS = 5 * 60_000;
/** The note that asks the model to speak its greeting (see buildSystemInstruction). */
const SESSION_START_NOTE = '[session-start]';

/** Whole-utterance spoken confirmation — not a substring search, to prevent "don't confirm" from confirming. */
const SPOKEN_CONFIRM = /^(?:ok(?:ay)?|yes|yeah|yep)?[,\s]*(?:please\s+)?(?:go\s+ahead\s+and\s+)?confirm(?:\s+(?:it|that|this))?(?:\s+please)?$/i;
const SPOKEN_CANCEL = /^(?:no|nope)?[,\s]*(?:please\s+)?cancel(?:\s+(?:it|that|this))?(?:\s+please)?$/i;

export function spokenDraftIntent(utterance: string): 'confirm' | 'cancel' | null {
  const cleaned = utterance.trim().replace(/[.!?]+$/g, '').trim();
  if (!cleaned || cleaned.length > 40) return null;
  if (SPOKEN_CONFIRM.test(cleaned)) return 'confirm';
  if (SPOKEN_CANCEL.test(cleaned)) return 'cancel';
  return null;
}

export type NucleusSessionValue = {
  status: Status;
  listening: boolean;
  notice: string | null;
  turns: Turn[];
  trace: TraceEntry[];
  draft: ActionDraft | null;
  draftResult: string | null;
  analysis: { tool: string; result: Record<string, unknown> } | null;
  screens: OpenedScreen[];
  session: SessionAttributes | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  sendText: (text: string) => void;
  confirmDraft: () => Promise<void>;
  cancelDraft: () => void;
  /** Prepare a draft from a tool call (voice or text chat). Opens the owning screen; never submits. */
  proposeDraft: (name: string, args: Record<string, unknown>) => { status: 'draft' | 'needs_more_info' | 'unknown'; missing?: Array<{ field: string; label: string }>; screen?: string };
  getLevels: () => OrbLevels;
  isMuted: boolean;
  toggleMute: () => void;
  /** Name to greet the signed-in person with (null until known, or when no name is recorded). */
  greetingName: string | null;
  /** The localized greeting for this person ("Hi Asha, what can I do for you?"). */
  greeting: string;
  /** Milliseconds from the wake word to visible listening feedback, and to a live socket, for the last activation. */
  wakeTimings: { feedbackMs: number; liveMs: number | null } | null;
  /** Hands-free: "Hey Nucleus" starts a voice session without a click. */
  wakeSupported: boolean;
  wakeEnabled: boolean;
  wakeListening: boolean;
  setWakeEnabled: (enabled: boolean) => void;
};

const NucleusSessionContext = createContext<NucleusSessionValue | null>(null);

export function useNucleusSession(): NucleusSessionValue {
  const value = useContext(NucleusSessionContext);
  if (!value) throw new Error('useNucleusSession must be used inside NucleusSessionProvider.');
  return value;
}

export function NucleusSessionProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const [greetingName, setGreetingName] = useState<string | null>(null);
  const greeting = greetingName
    ? t('assistant.volt_greeting_named', { name: greetingName })
    : t('assistant.volt_greeting_neutral', 'Hi, what can I do for you?');
  const greetingRef = useRef(greeting);
  useEffect(() => { greetingRef.current = greeting; }, [greeting]);
  const [wakeTimings, setWakeTimings] = useState<NucleusSessionValue['wakeTimings']>(null);
  const wokeAt = useRef<number | null>(null);
  const lastActivity = useRef<number>(0);
  const prewarmer = useRef<SessionPrewarmer<SessionAttributes> | null>(null);
  if (prewarmer.current === null) {
    const request = (prewarm: boolean) => async (): Promise<SessionAttributes> => {
      const response = await fetch('/api/v1/ai/nucleus/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prewarm, locale: typeof document !== 'undefined' ? document.documentElement.lang || undefined : undefined }),
      });
      const payload = await response.json().catch(() => null) as { data?: SessionAttributes; error?: { message?: string } } | null;
      if (!response.ok || !payload?.data) throw Object.assign(new Error(payload?.error?.message ?? `A voice session could not be opened (${response.status}).`), { status: response.status });
      return payload.data;
    };
    prewarmer.current = new SessionPrewarmer<SessionAttributes>(request(true), request(false));
  }
  const [status, setStatus] = useState<Status>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [draft, setDraft] = useState<ActionDraft | null>(null);
  const [draftResult, setDraftResult] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<{ tool: string; result: Record<string, unknown> } | null>(null);
  const [screens, setScreens] = useState<OpenedScreen[]>([]);
  const [session, setSession] = useState<SessionAttributes | null>(null);
  const isConnectingRef = useRef(false);
  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(false);
  const live = useRef<NucleusLiveSession | null>(null);
  const microphone = useRef<MicrophoneCapture | null>(null);
  const speaker = useRef<SpeechPlayer | null>(null);
  const runId = useRef<string | null>(null);
  // Audio levels stay in refs — never put through React (changes 60×/s during audio)
  const levels = useRef<OrbLevels>({ user: 0, assistant: 0 });
  const assistantDecay = useRef<number>(0);
  const pending = useRef<{ user: string; assistant: string }>({ user: '', assistant: '' });
  const draftRef = useRef<ActionDraft | null>(null);
  /** What was said after "Hey Nucleus", sent as the first request once the session is live. */
  const pendingCommand = useRef<string | null>(null);
  const proposeDraftRef = useRef<NucleusSessionValue['proposeDraft']>(() => ({ status: 'unknown' }));
  const confirmDraftRef = useRef<() => void>(() => {});
  const cancelDraftRef = useRef<() => void>(() => {});

  useEffect(() => { draftRef.current = draft; }, [draft]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      return next;
    });
  }, []);

  const getLevels = useCallback((): OrbLevels => {
    if (assistantDecay.current > 0) {
      assistantDecay.current -= 1;
      if (assistantDecay.current === 0) levels.current.assistant = 0;
    }
    return levels.current;
  }, []);

  const appendFragment = useCallback((role: 'user' | 'assistant', text: string) => {
    pending.current[role] += text;
    setTurns((current) => {
      const last = current.at(-1);
      if (last && last.role === role) {
        return [...current.slice(0, -1), { role, text: pending.current[role] }];
      }
      return [...current, { role, text: pending.current[role] }];
    });
  }, []);

  const persistTurn = useCallback(async (role: string, text: string) => {
    if (!runId.current || !text.trim()) return;
    try {
      await fetch('/api/v1/ai/nucleus/transcript', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ runId: runId.current, role, text: text.slice(0, 8000) }),
      });
    } catch { /* conversation matters more than its copy */ }
  }, []);

  const teardown = useCallback(async () => {
    isConnectingRef.current = false;
    live.current?.close();
    live.current = null;
    await microphone.current?.stop();
    microphone.current = null;
    await speaker.current?.close();
    speaker.current = null;
    levels.current = { user: 0, assistant: 0 };
    assistantDecay.current = 0;
    setStatus('idle');
    // The next activation should not wait for a mint either.
    if (Date.now() - lastActivity.current < PREWARM_IDLE_MS) {
      void prewarmer.current?.warm().then((warmed) => { if (warmed) setGreetingName(warmed.greetingName ?? null); });
    }
  }, []);

  useEffect(() => () => void teardown(), [teardown]);

  const connect = useCallback(async () => {
    // Prevent duplicate concurrent live sessions
    if (isConnectingRef.current || live.current) return;
    isConnectingRef.current = true;
    setStatus('connecting');
    setNotice(null);
    setDraftResult(null);

    // Inside the click, before any await (browser audio-gesture rule): unlock the speaker and ask for
    // the microphone now, so listening starts at once while the session is opened in parallel.
    const player = new SpeechPlayer(warmAudioOutput());
    player.unlock();
    speaker.current = player;
    const early: ArrayBuffer[] = [];
    let spokeEarly = false;
    let socketRef: NucleusLiveSession | null = null;
    const capture = new MicrophoneCapture((pcm, level) => {
      levels.current.user = level;
      // Suppress the feedback loop while muted or while the assistant is speaking through speakers.
      if (isMutedRef.current || assistantDecay.current !== 0) return;
      if (socketRef?.isReady) socketRef.sendAudio(pcm);
      else if (early.length < EARLY_AUDIO_CHUNKS) {
        early.push(pcm); // ~8 s spoken before the socket was ready
        if (level > SPEECH_LEVEL) spokeEarly = true;
      }
    });
    microphone.current = capture;
    const micReady = capture.start();
    // Optimistic feedback: the microphone is already capturing into the early buffer, so the greeting is shown
    // now, before any network round trip. The model's spoken greeting replaces this text once it arrives.
    if (!pendingCommand.current) {
      pending.current.assistant = '';
      setTurns((current) => [...current, { role: 'assistant', text: greetingRef.current }]);
    }
    // Feedback latency is measured to the frame after the "connecting" state is committed (two frames ≈ painted).
    if (wokeAt.current !== null) {
      const heardAt = wokeAt.current;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        setWakeTimings((current) => ({ feedbackMs: Math.round(performance.now() - heardAt), liveMs: current?.liveMs ?? null }));
      }));
    }
    const sessionRequest = prewarmer.current!.take(); // assigned during the first render, before any effect runs

    try {
      const [taken] = await Promise.all([sessionRequest, micReady]);
      const attributes = taken.session;
      setSession(attributes);
      if (attributes.greetingName !== undefined) setGreetingName(attributes.greetingName ?? null);
      runId.current = attributes.runId;
      // A pre-warmed session was minted without a transcript run; open it now, without holding up the socket.
      if (taken.prewarmed && !attributes.runId) {
        void fetch('/api/v1/ai/nucleus/run', { method: 'POST', headers: { 'content-type': 'application/json' } })
          .then(async (r) => (r.ok ? ((await r.json()) as { data?: { runId?: string | null } }) : null))
          .then((body) => { if (body?.data?.runId) runId.current = body.data.runId; })
          .catch(() => undefined);
      }

      // Tool dispatcher: read tools → server analyze endpoint; navigation → router.push; write tools → draft card
      const dispatch = async (calls: LiveFunctionCall[]): Promise<LiveFunctionResponse[]> => {
        const responses: LiveFunctionResponse[] = [];
        for (const call of calls) {
          const args = (call.args ?? {}) as Record<string, unknown>;

          if (call.name === 'open_screen' || call.name.startsWith('navigate_')) {
            const moduleId = String(args.moduleId ?? args.screen ?? args.id ?? call.name.replace('navigate_', ''));
            const item = navigationCatalog.find((c) => c.id === moduleId);
            const href = item?.href ?? `/${moduleId}`;
            const label = item?.label ?? moduleId;
            setScreens((current) => [
              { moduleId, label, href, at: Date.now() },
              ...current.filter((c) => c.moduleId !== moduleId),
            ].slice(0, 4));
            router.push(href);
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('nucleus:navigate_tab', { detail: moduleId }));
            }
            setTrace((t) => ([{ tool: call.name, outcome: 'ok' as const, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
            responses.push({ id: call.id, name: call.name, response: { ok: true, screen: label, href } });
            continue;
          }

          if (call.name === 'fill_form') {
            // NAVIGATE_AND_FILL: confirm the register accepts new records before telling the model a form is open.
            const screenId = String(args.screenId ?? '');
            const pairs = Array.isArray(args.fields) ? (args.fields as Array<{ name?: unknown; value?: unknown }>) : [];
            const values = Object.fromEntries(pairs.filter((f) => typeof f.name === 'string').slice(0, 40).map((f) => [String(f.name), String(f.value ?? '').slice(0, 500)]));
            const meta = await fetch(`/api/v1/ops/modules/${encodeURIComponent(screenId)}/records?pageSize=1`, { cache: 'no-store' })
              .then(async (r) => ({ ok: r.ok, body: (await r.json().catch(() => null)) as { meta?: { writable?: boolean } } | null }))
              .catch(() => ({ ok: false, body: null }));
            if (meta.ok && meta.body?.meta?.writable !== false) {
              publishNavigateAndFill(screenId, values, 'fill_form');
              setTrace((t) => ([{ tool: call.name, outcome: 'ok' as const, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
              responses.push({ id: call.id, name: call.name, response: { status: 'form_opening', shown: `The ${screenId} screen is opening with its form pre-filled.`, instruction: 'Ask the person to review and submit it themselves. Nothing has been submitted.' } });
            } else {
              setTrace((t) => ([{ tool: call.name, outcome: 'error' as const, detail: screenId, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
              responses.push({ id: call.id, name: call.name, response: { error: `${screenId} has no form the assistant can fill (or this person may not use it). Nothing is on screen; offer to open the screen instead.` } });
            }
            continue;
          }

          if (isServerTool(call.name)) {
            try {
              // Read/analysis tools go to server
              const response = await analyzeViaApi(call.name, args, runId.current);
              if (response && typeof response === 'object') {
                setAnalysis({ tool: call.name, result: response as Record<string, unknown> });
              }
              setTrace((t) => ([{ tool: call.name, outcome: 'ok' as const, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
              responses.push({ id: call.id, name: call.name, response: { result: response } });
            } catch (err) {
              const message = userErrorMessage(err);
              setTrace((t) => ([{ tool: call.name, outcome: 'error' as const, detail: message, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
              responses.push({ id: call.id, name: call.name, response: { error: message } });
            }
            continue;
          }

          // Write tools prepare a confirmation card (never a submission); the reply states exactly what is on screen.
          const proposed = proposeDraftRef.current(call.name, args);
          if (proposed.status === 'draft') {
            setTrace((t) => ([{ tool: call.name, outcome: 'draft' as const, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
            responses.push({ id: call.id, name: call.name, response: { status: 'awaiting_confirmation', shown: `A confirmation card is shown in the Nucleus Volt Assistant panel and the ${proposed.screen} screen was opened.`, instruction: 'Read the draft back briefly and ask the person to confirm or cancel on the card. Nothing has been submitted.' } });
          } else if (proposed.status === 'needs_more_info') {
            setTrace((t) => ([{ tool: call.name, outcome: 'needs_more_info' as const, detail: (proposed.missing ?? []).map((f) => f.label).join(', '), at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
            responses.push({ id: call.id, name: call.name, response: { status: 'needs_more_info', missing: proposed.missing, instruction: 'Nothing is on screen yet. Ask the person for these values.' } });
          } else {
            setTrace((t) => ([{ tool: call.name, outcome: 'error' as const, at: Date.now() }, ...t] as TraceEntry[]).slice(0, 25));
            responses.push({ id: call.id, name: call.name, response: { error: `No tool called ${call.name} exists. Nothing is on screen.` } });
          }
        }
        return responses;
      };

      const socket = new NucleusLiveSession(attributes.socketUrl, attributes.setup, {
        onReady: () => {
          setStatus('live');
          if (wokeAt.current !== null) {
            const at = wokeAt.current;
            wokeAt.current = null;
            setWakeTimings((current) => ({ feedbackMs: current?.feedbackMs ?? 0, liveMs: Math.round(performance.now() - at) }));
          }
          // Send what the person said while the connection was opening.
          const buffered = early.splice(0);
          for (const pcm of buffered) socketRef?.sendAudio(pcm);
          // Ask for the spoken greeting unless the person already said what they want.
          if (!pendingCommand.current && !spokeEarly) socketRef?.sendText(SESSION_START_NOTE);
        },
        onUserText: (text) => appendFragment('user', text),
        onModelText: (text) => appendFragment('assistant', text),
        onAudio: (pcm) => {
          levels.current.assistant = Math.max(levels.current.assistant, chunkLevel(pcm));
          assistantDecay.current = 14;
          void player.enqueue(pcm);
        },
        onInterrupted: () => { player.flush(); levels.current.assistant = 0; assistantDecay.current = 0; },
        onTurnComplete: () => {
          const spoken = pending.current.user;
          void persistTurn('user', spoken);
          void persistTurn('assistant', pending.current.assistant);
          pending.current = { user: '', assistant: '' };
          setTurns((t) => [...t]);
          // "Sleep" / "bye": let the farewell play, then close cleanly (hands-free listening resumes).
          if (spokenSleepIntent(spoken)) {
            window.setTimeout(() => void teardown(), FAREWELL_MS);
            return;
          }
          if (draftRef.current) {
            const intent = spokenDraftIntent(spoken);
            if (intent === 'confirm') confirmDraftRef.current();
            if (intent === 'cancel') cancelDraftRef.current();
          }
        },
        onToolCall: dispatch,
        onNotice: (message) => setNotice(message),
        onError: (message) => { setNotice(message); setStatus('error'); },
        onClose: (reason) => { setNotice(reason); setStatus('idle'); },
      });
      live.current = socket;
      socketRef = socket;
      socket.connect();
    } catch (caught) {
      setNotice(userErrorMessage(caught));
      setStatus('error');
      await teardown();
    }
  }, [appendFragment, persistTurn, router, teardown]);

  const disconnect = useCallback(async () => {
    await teardown();
    setStatus('idle');
  }, [teardown]);

  const sendText = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !live.current?.isReady) return;
    appendFragment('user', trimmed);
    pending.current.user = '';
    void persistTurn('user', trimmed);
    live.current.sendText(trimmed);
    if (spokenSleepIntent(trimmed)) window.setTimeout(() => void teardown(), FAREWELL_MS);
  }, [appendFragment, persistTurn, teardown]);

  const proposeDraft = useCallback((name: string, args: Record<string, unknown>) => {
    const action = findAction(name);
    if (!action) return { status: 'unknown' as const };
    const validation = validateDraft(action, args);
    if (validation.missing.length > 0) return { status: 'needs_more_info' as const, missing: validation.missing };
    const prepared: ActionDraft = { action, fields: validation.fields, body: validation.body };
    draftRef.current = prepared;
    setDraftResult(null);
    setDraft(prepared);
    // Open the screen that owns the action so the person sees where the record will land.
    publishNavigateAndFill(action.screen, validation.body, action.name);
    return { status: 'draft' as const, screen: action.screen };
  }, []);

  const confirmDraft = useCallback(async () => {
    const prepared = draftRef.current;
    if (!prepared) return;
    draftRef.current = null;
    setDraft(null);
    const outcome = await submitDraft(prepared);
    setDraftResult(outcome.message);
    void persistTurn('action', `${prepared.action.name}: ${outcome.ok ? 'confirmed' : 'refused'} — ${outcome.message}`);
    live.current?.sendText(
      outcome.ok
        ? `The person confirmed the ${prepared.action.name} draft and the system accepted it. ${outcome.message}`
        : `The person confirmed the ${prepared.action.name} draft but the system refused it: ${outcome.message}`,
    );
  }, [persistTurn]);

  const cancelDraft = useCallback(() => {
    const prepared = draftRef.current;
    if (!prepared) return;
    draftRef.current = null;
    setDraft(null);
    setDraftResult('Cancelled. Nothing was written.');
    live.current?.sendText(`The person cancelled the ${prepared.action.name} draft. Ask what they would like to change.`);
  }, []);

  useEffect(() => {
    proposeDraftRef.current = proposeDraft;
  }, [proposeDraft]);

  // Hands-free wake word. Preference is per browser (a convenience, not a security setting).
  const [wakeSupported] = useState(() => wakeWordSupported());
  const [wakeEnabled, setWakeEnabledState] = useState<boolean>(() => {
    try { return typeof window !== 'undefined' && window.localStorage.getItem('nucleus_wake_word') !== 'off'; } catch { return true; }
  });
  const [wakeListening, setWakeListening] = useState(false);
  const wakeEnabledRef = useRef(wakeEnabled);
  useEffect(() => { wakeEnabledRef.current = wakeEnabled; }, [wakeEnabled]);
  // Browsers allow microphone/audio only after the person has interacted with the page once; listen
  // for "Hey Nucleus" from that moment on (any click or key press anywhere, no need to touch the mic).
  const [pageActivated, setPageActivated] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive));
  useEffect(() => {
    if (pageActivated) return;
    const activate = () => setPageActivated(true);
    window.addEventListener('pointerdown', activate, { once: true });
    window.addEventListener('keydown', activate, { once: true });
    return () => { window.removeEventListener('pointerdown', activate); window.removeEventListener('keydown', activate); };
  }, [pageActivated]);
  // Pre-warm once the page is active: the first "Hey Nucleus" or orb click then opens the socket without waiting for
  // a token mint, and the greeting name is known before the assistant opens. While hands-free listening is on and
  // the page is in use, keep one fresh session ready; stop after a few idle minutes (no endless background mints).
  useEffect(() => {
    if (!pageActivated) return;
    const touch = () => { lastActivity.current = Date.now(); };
    touch();
    const warm = () => void prewarmer.current?.warm().then((warmed) => { if (warmed) setGreetingName(warmed.greetingName ?? null); });
    warm();
    window.addEventListener('pointerdown', touch, { passive: true });
    window.addEventListener('keydown', touch);
    const refresh = window.setInterval(() => {
      const idle = Date.now() - lastActivity.current > PREWARM_IDLE_MS;
      if (wakeEnabledRef.current && !idle && document.visibilityState === 'visible' && !live.current && !isConnectingRef.current) warm();
    }, PREWARM_REFRESH_MS);
    return () => {
      window.clearInterval(refresh);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [pageActivated]);
  const setWakeEnabled = useCallback((enabled: boolean) => {
    setWakeEnabledState(enabled);
    try { window.localStorage.setItem('nucleus_wake_word', enabled ? 'on' : 'off'); } catch { /* storage unavailable */ }
  }, []);
  // Warm the audio path inside every gesture (idempotent; the browser gesture rule): the wake chime and the session's
  // speaker/microphone then reuse open contexts instead of opening the audio device (~380 ms) at wake time.
  const wakeListener = useRef<WakeWordListener | null>(null);
  const needsOnDeviceInstall = useRef(false);
  const [wakeGeneration, setWakeGeneration] = useState(0);
  useEffect(() => {
    const warmOnGesture = () => {
      warmAudioOutput();
      warmAudioInput();
      if (needsOnDeviceInstall.current && wakeListener.current) {
        needsOnDeviceInstall.current = false;
        void wakeListener.current.installOnDevice().then((installed) => {
          if (installed) { setNotice(null); setWakeGeneration((g) => g + 1); }
        });
      }
    };
    window.addEventListener('pointerdown', warmOnGesture, { capture: true });
    window.addEventListener('keydown', warmOnGesture, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', warmOnGesture, { capture: true });
      window.removeEventListener('keydown', warmOnGesture, { capture: true });
    };
  }, []);
  useEffect(() => {
    // 'error' (a dropped socket) must not leave hands-free listening off until a reload.
    if (!wakeSupported || !wakeEnabled || !pageActivated || (status !== 'idle' && status !== 'error')) return;
    const listener = new WakeWordListener(
      (rest) => {
        pendingCommand.current = rest || null;
        setWakeListening(false);
        // Feedback first: connect() switches the orb to "connecting" synchronously and needs no network for it.
        void connect();
        playWakeChime();
      },
      (reason) => {
        setWakeListening(false);
        if (reason === 'language-not-supported') {
          needsOnDeviceInstall.current = true;
          setNotice(tRef.current('assistant.wake_needs_language_pack', 'Hands-free listening needs the browser\'s on-device speech pack. Click anywhere to install it.'));
          return;
        }
        setNotice(reason === 'unavailable'
          ? tRef.current('assistant.wake_unavailable', 'Hands-free listening is not available in this browser. Click the orb to talk.')
          : tRef.current('assistant.wake_mic_blocked', 'Microphone access is blocked, so "Hey Nucleus" cannot listen. Allow the microphone for this site.'));
      },
      { onHeard: (at) => { wokeAt.current = at; } },
    );
    wakeListener.current = listener;
    listener.start(recognitionLang(document.documentElement.lang, navigator.language));
    const started = window.setTimeout(() => setWakeListening(listener.active), 0);
    return () => { window.clearTimeout(started); listener.stop(); setWakeListening(false); };
  }, [wakeSupported, wakeEnabled, pageActivated, status, connect, wakeGeneration]);
  // Forward what was said after "Hey Nucleus" as the first request once the session is live.
  useEffect(() => {
    if (status !== 'live' || !pendingCommand.current) return;
    const command = pendingCommand.current;
    pendingCommand.current = null;
    live.current?.sendText(command);
    appendFragment('user', command);
  }, [status, appendFragment]);

  useEffect(() => {
    confirmDraftRef.current = () => void confirmDraft();
    cancelDraftRef.current = cancelDraft;
  }, [confirmDraft, cancelDraft]);

  const value: NucleusSessionValue = {
    // Optimistic: while connecting, the microphone is already capturing into the early buffer.
    status, listening: status === 'live' || status === 'connecting', notice, turns, trace,
    draft, draftResult, analysis, screens, session,
    connect, disconnect, sendText, confirmDraft, cancelDraft, proposeDraft, getLevels,
    isMuted, toggleMute,
    wakeSupported, wakeEnabled, wakeListening, setWakeEnabled,
    greetingName, greeting, wakeTimings,
  };

  return (
    <NucleusSessionContext.Provider value={value}>
      {children}
    </NucleusSessionContext.Provider>
  );
}

async function analyzeViaApi(tool: string, args: Record<string, unknown>, runId: string | null): Promise<unknown> {
  const response = await fetch('/api/v1/ai/nucleus/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tool, args, ...(runId ? { runId } : {}) }),
  });
  const payload = await response.json().catch(() => null) as { data?: { result?: unknown }; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message ?? `The ${tool} tool failed (${response.status}).`);
  return payload?.data?.result ?? null;
}
