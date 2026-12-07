import type { Lawn } from "./engine/lawn";
import { sfx } from "./sound";

// The round on tape: every call the game makes on the lawn, every sound, the HUD and the big
// moments, stamped with the time since the round was set up. Nothing is filmed while you play
// (that would cost frames on phones); a clip is made afterwards by replaying the tape on an
// off-screen lawn (see clips.ts). The tape is a few thousand small records at most.

/** Lawn methods that change what the lawn shows, and get replayed in a clip. */
export const REPLAYED = [
  "setActive", "telegraph", "raise", "lower", "escape", "hop", "slap", "eat", "cat", "lick", "setMood", "shakeIt", "clear",
  "setCatSkin", "setHeat", "accent"
] as const;
export type ReplayedCall = (typeof REPLAYED)[number];

export interface LawnCall {
  t: number;
  name: ReplayedCall;
  args: unknown[];
}

export type MomentKind = "clutch" | "multi" | "combo" | "fancy" | "lizard" | "best" | "daily" | "challenge" | "rank" | "fail" | "final";

export interface Moment {
  t: number;
  kind: MomentKind;
  /** the big caption on the clip ("CLUTCH!") */
  title: string;
  /** how clip-worthy it is */
  weight: number;
}

export interface Tape {
  calls: LawnCall[];
  sounds: { t: number; name: string; args: unknown[] }[];
  pops: { t: number; hole: number; text: string; kind: string }[];
  toasts: { t: number; text: string; kind: string }[];
  stamps: { t: number; text: string; kind: string }[];
  score: { t: number; v: number }[];
  timer: { t: number; v: number }[];
  combo: { t: number; v: number }[];
  moments: Moment[];
  musicFrom: number;
  /** tape time of the first touch (the round clock starts there) */
  liveFrom: number;
  end: number;
  skin: string;
  finalScore: number;
}

type Listener = (name: string, args: unknown[]) => void;

const SOUNDS = Object.keys(sfx).filter((k) => k !== "unlock");
// longest tape we keep: about ten minutes of play
const MAX_RECORDS = 60000;

export class TapeRecorder {
  private t0 = 0;
  private on = false;
  private count = 0;
  private pausedAt = 0;
  private tape: Tape = emptyTape();
  private readonly listeners: Listener[] = [];

  /** Hook the lawn and the sound effects; calls made while not recording only reach listeners. */
  attach(lawn: Lawn): void {
    const target = lawn as unknown as Record<string, (...a: unknown[]) => unknown>;
    let depth = 0;
    for (const name of REPLAYED) {
      const orig = target[name]!.bind(lawn);
      target[name] = (...args: unknown[]): unknown => {
        // only the game's own calls: calls the lawn makes on itself come back on replay anyway
        if (depth === 0) {
          for (const l of this.listeners) l(name, args);
          if (this.on) this.push(this.tape.calls, { t: this.now(), name, args: name === "setActive" ? [[...(args[0] as Iterable<number>)], args[1]] : args });
        }
        depth++;
        try {
          return orig(...args);
        } finally {
          depth--;
        }
      };
    }
    const pop = target.pop!.bind(lawn);
    target.pop = (...args: unknown[]): unknown => {
      if (this.on) this.push(this.tape.pops, { t: this.now(), hole: args[0] as number, text: String(args[1] ?? ""), kind: String(args[2] ?? "") });
      return pop(...args);
    };
    const sounds = sfx as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of SOUNDS) {
      const orig = sounds[name]!;
      sounds[name] = (...args: unknown[]): unknown => {
        if (this.on) this.push(this.tape.sounds, { t: this.now(), name, args });
        return orig(...args);
      };
    }
  }

  /** Called for every lawn call the game makes (tutorial tips watch critters coming up). */
  listen(fn: Listener): void {
    this.listeners.push(fn);
  }

  /** A new round is being set up: start a fresh tape. */
  start(skin: string): void {
    this.tape = emptyTape();
    this.tape.skin = skin;
    this.t0 = performance.now();
    this.pausedAt = 0;
    this.count = 0;
    this.on = true;
  }

  get recording(): boolean {
    return this.on;
  }

  now(): number {
    return (this.pausedAt || performance.now()) - this.t0;
  }

  /**
   * The tutorial stopped the round: the tape stops too, so a clip never shows a frozen lawn.
   * Anything recorded meanwhile lands on the moment the round stopped.
   */
  pause(): void {
    if (!this.pausedAt) this.pausedAt = performance.now();
  }

  resume(): void {
    if (!this.pausedAt) return;
    this.t0 += performance.now() - this.pausedAt;
    this.pausedAt = 0;
  }

  /** The first touch: the round clock starts (and the tune with it). */
  begin(): void {
    if (!this.on) return;
    this.tape.liveFrom = this.now();
    if (this.tape.musicFrom < 0) this.tape.musicFrom = this.tape.liveFrom;
  }

  toast(text: string, kind: string): void {
    if (this.on) this.push(this.tape.toasts, { t: this.now(), text, kind });
  }

  stamp(text: string, kind: string): void {
    if (this.on) this.push(this.tape.stamps, { t: this.now(), text, kind });
  }

  score(v: number): void {
    if (this.on) this.push(this.tape.score, { t: this.now(), v });
  }

  /** remaining catch window, 0..1; sampled about ten times a second */
  timer(v: number): void {
    if (!this.on) return;
    const last = this.tape.timer[this.tape.timer.length - 1];
    const t = this.now();
    if (last && t - last.t < 90 && Math.abs(last.v - v) < 0.15) return;
    this.push(this.tape.timer, { t, v });
  }

  combo(v: number): void {
    if (this.on) this.push(this.tape.combo, { t: this.now(), v });
  }

  moment(kind: MomentKind, title: string, weight: number): void {
    if (this.on) this.tape.moments.push({ t: this.now(), kind, title, weight });
  }

  /** The round is over; the tape runs `tailMs` longer for the final stamp. Returns the tape. */
  finish(finalScore: number, tailMs: number): Tape {
    this.tape.finalScore = finalScore;
    this.tape.end = this.now() + tailMs;
    return this.tape;
  }

  /** Stop recording (replaying a clip must never record itself). */
  stop(): void {
    this.on = false;
  }

  private push<T>(list: T[], rec: T): void {
    if (++this.count > MAX_RECORDS) return;
    list.push(rec);
  }
}

function emptyTape(): Tape {
  return {
    calls: [], sounds: [], pops: [], toasts: [], stamps: [], score: [], timer: [], combo: [], moments: [],
    musicFrom: -1, liveFrom: 0, end: 0, skin: "grey", finalScore: 0
  };
}

export const CLIP_BEFORE_MS = 4800;
export const CLIP_AFTER_MS = 2200;

/**
 * The best few moments to cut, heaviest first, never two in the same clip. A round without a
 * standout moment still gets its final seconds.
 */
export function highlights(tape: Tape, max = 3): Moment[] {
  const picked: Moment[] = [];
  const sorted = [...tape.moments].sort((a, b) => b.weight - a.weight || b.t - a.t);
  for (const m of sorted) {
    if (picked.length >= max) break;
    if (picked.some((p) => Math.abs(p.t - m.t) < CLIP_BEFORE_MS)) {
      // fold a lighter moment into a heavier clip nearby: the clip shows it anyway
      continue;
    }
    picked.push(m);
  }
  if (!picked.length && tape.end > 2000) {
    picked.push({ t: Math.max(0, tape.end - 1400 - 600), kind: "final", title: tape.finalScore ? `${tape.finalScore} MICE!` : "SO CLOSE!", weight: 1 });
  }
  return picked;
}

export const CLIP_MIME_TYPES = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4;codecs=avc1.4D401F,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm"
];

export function clipMime(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return null;
  return CLIP_MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Whether this browser can record clips at all. */
export function clipSupported(): boolean {
  return typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype && clipMime() !== null;
}

/** "0:42" */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
