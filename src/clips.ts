import { Lawn, type Mood } from "./engine/lawn";
import type { SkinId } from "./shop";
import { sfx, music, audioTap, releaseAudioTap } from "./sound";
import { CLIP_AFTER_MS, CLIP_BEFORE_MS, clipMime, type Moment, type MomentKind, type Tape } from "./tape";

// The cuts factory: turns a moment of the round into a vertical 9:16 video ready for Shorts,
// Reels and TikTok. The round's tape is replayed on a second, off-screen lawn framed for a
// phone screen, and every frame is composed on a canvas with the HUD, the pops, the big stamps,
// a hook caption up top, the site at the bottom and an end card with the challenge link. The
// canvas and the game's sound are recorded live with MediaRecorder, so a clip takes as long to
// make as it lasts (about ten seconds).

const CSS_W = 360;
const CSS_H = 640;
const SCALE = 2;
export const CLIP_W = CSS_W * SCALE;
export const CLIP_H = CSS_H * SCALE;
const OUTRO_MS = 1900;
const FONT = "Fredoka, 'Bricolage Grotesque', system-ui, sans-serif";

export interface ClipOptions {
  tape: Tape;
  moment: Moment;
  /** the 720×1280 canvas the clip is composed on (shown live as a preview) */
  canvas: HTMLCanvasElement;
  /** device quality level of the main lawn (0 best .. 3 lightest) */
  quality: number;
  rank: string;
  challengeUrl: string;
  /** a portrait of the player's cat (data URL) */
  catImage: string;
  onProgress(p: number): void;
  signal: AbortSignal;
}

export interface Clip {
  blob: Blob;
  type: string;
  ext: "mp4" | "webm";
  ms: number;
}

// The hook: a line up top in the first seconds so people stay for the payoff.
const HOOKS: Record<MomentKind, string> = {
  clutch: "Watch the timer… ⏱️",
  multi: "Watch this paw 🐾",
  combo: "Can't stop. Won't stop. 🔥",
  fancy: "The mouse of the day 🎩",
  lizard: "Too quick to catch? 🦎",
  best: "Going for the record… 👀",
  daily: "The 20th fancy mouse… 🎩",
  challenge: "My friend's score is going down 😼",
  rank: "Rank up incoming… ⚡",
  fail: "Don't touch it. DON'T. 😬",
  final: "One more round… 🐭"
};

interface Snapshot {
  active: number[];
  occ: Map<number, { kind: string; variant: number | null }>;
  mood: Mood;
  heat: number;
  skin: SkinId;
  lickUntil: number;
}

/** What the lawn looked like at tape time `at`, rebuilt from the calls before it. */
function snapshot(tape: Tape, at: number): Snapshot {
  const s: Snapshot = { active: [], occ: new Map(), mood: "", heat: 0, skin: tape.skin as SkinId, lickUntil: 0 };
  for (const c of tape.calls) {
    if (c.t >= at) break;
    const a = c.args;
    switch (c.name) {
      case "setActive":
        s.active = a[0] as number[];
        for (const h of [...s.occ.keys()]) if (!s.active.includes(h)) s.occ.delete(h);
        break;
      case "raise":
        s.occ.set(a[0] as number, { kind: a[1] as string, variant: (a[2] as number | null) ?? null });
        break;
      case "lower":
      case "escape":
        s.occ.delete(a[0] as number);
        break;
      case "hop": {
        const o = s.occ.get(a[0] as number);
        s.occ.delete(a[0] as number);
        if (o) s.occ.set(a[1] as number, o);
        break;
      }
      case "slap":
        if (a[2] === "catch" || a[2] === "collect") s.occ.delete(a[0] as number);
        break;
      case "eat":
        s.occ.delete(a[1] as number);
        break;
      case "clear":
        s.occ.clear();
        break;
      case "setMood":
        s.mood = a[0] as Mood;
        break;
      case "setHeat":
        s.heat = a[0] as number;
        break;
      case "setCatSkin":
        s.skin = a[1] as SkinId;
        break;
      case "lick":
        s.lickUntil = c.t + (a[1] as number);
        break;
    }
  }
  return s;
}

/** The latest value of a sampled track at time `t` (tracks are in time order). */
function valueAt(track: { t: number; v: number }[], t: number, fallback: number): { v: number; since: number } {
  let lo = 0;
  let hi = track.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.t <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found < 0 ? { v: fallback, since: -1e9 } : { v: track[found]!.v, since: track[found]!.t };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t: number): number => {
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};
const clamp01 = (t: number): number => Math.max(0, Math.min(1, t));

/** Where a clip of this moment starts and ends on the tape. */
export function clipWindow(tape: Tape, m: Moment): { from: number; to: number } {
  let to = Math.min(tape.end, m.t + CLIP_AFTER_MS);
  let from = Math.max(0, m.t - CLIP_BEFORE_MS);
  if (to - from < 4000) {
    from = Math.max(0, to - 6000);
    to = Math.min(tape.end, from + 7000);
  }
  return { from, to };
}

export async function makeClip(o: ClipOptions): Promise<Clip> {
  const mime = clipMime();
  if (!mime) throw new Error("This browser can't record video");
  const { tape, moment, canvas, signal } = o;
  const calls = tape.calls.slice();
  const sounds = tape.sounds.slice();
  const { from, to } = clipWindow(tape, moment);
  const total = to - from + OUTRO_MS;

  // the off-screen lawn, sized like a phone held upright
  const box = document.createElement("div");
  box.className = "clip-stage";
  box.style.cssText = `position:fixed;left:0;top:0;width:${CSS_W}px;height:${CSS_H}px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden;contain:strict`;
  document.body.append(box);
  const lawn = new Lawn({
    container: box,
    cats: 1,
    insets: () => ({ top: 168, bottom: 92, left: 12, right: 12 }),
    capture: { pixelRatio: SCALE, quality: Math.min(1, o.quality) }
  });
  let recorder: MediaRecorder | null = null;
  let raf = 0;
  let musicOn = false;
  const cleanup = (): void => {
    cancelAnimationFrame(raf);
    if (musicOn) music.stop();
    if (recorder && recorder.state !== "inactive") recorder.stop();
    releaseAudioTap();
    lawn.dispose();
    box.remove();
  };
  const aborted = (): Error => new DOMException("Clip cancelled", "AbortError");

  try {
    const [logo, cat] = await Promise.all([
      loadImage("/brand/logo-wordmark-sm.webp").then((img) => img ?? loadImage("/brand/logo-wordmark-sm.png")),
      loadImage(o.catImage),
      lawn.ready,
      document.fonts?.load(`700 40px ${FONT}`).catch(() => undefined)
    ]);
    if (signal.aborted) throw aborted();

    // set the scene as it was when the clip starts
    const s = snapshot(tape, from);
    lawn.setCatSkin(1, s.skin);
    lawn.setActive(s.active, false);
    lawn.setMood(s.mood);
    lawn.setHeat(s.heat);
    for (const [hole, occ] of s.occ) lawn.raise(hole, occ.kind as Parameters<Lawn["raise"]>[1], occ.variant);
    if (s.lickUntil > from) lawn.lick(1, s.lickUntil - from);
    lawn.refit(true);
    let ci = calls.findIndex((c) => c.t >= from);
    if (ci < 0) ci = calls.length;
    let si = sounds.findIndex((c) => c.t >= from);
    if (si < 0) si = sounds.length;
    // let the lawn settle for a few frames before the camera rolls
    await new Promise<void>((r) => setTimeout(r, 160));
    if (signal.aborted) throw aborted();

    const ctx = canvas.getContext("2d")!;
    canvas.width = CLIP_W;
    canvas.height = CLIP_H;
    const stream = canvas.captureStream(30);
    const audio = audioTap();
    for (const track of audio?.getAudioTracks() ?? []) stream.addTrack(track);
    const chunks: Blob[] = [];
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 });
    recorder.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    const done = new Promise<void>((resolve) => recorder!.addEventListener("stop", () => resolve(), { once: true }));

    const hud = new HudPainter(ctx, tape, lawn, moment, logo, cat, o, from, to);
    hud.draw(from);
    recorder.start(250);
    const t0 = performance.now();
    if (tape.musicFrom >= 0 && tape.musicFrom <= from) {
      music.start();
      musicOn = true;
    }

    await new Promise<void>((resolve, reject) => {
      const step = (): void => {
        if (signal.aborted) return reject(aborted());
        const elapsed = performance.now() - t0;
        const at = from + Math.min(elapsed, to - from);
        while (ci < calls.length && calls[ci]!.t <= at && calls[ci]!.t <= to) {
          const c = calls[ci++]!;
          (lawn as unknown as Record<string, (...a: unknown[]) => void>)[c.name]!(...c.args);
        }
        while (si < sounds.length && sounds[si]!.t <= at && sounds[si]!.t <= to) {
          const c = sounds[si++]!;
          (sfx as unknown as Record<string, (...a: unknown[]) => void>)[c.name]?.(...c.args);
        }
        if (!musicOn && tape.musicFrom >= 0 && at >= tape.musicFrom && at < to) {
          music.start();
          musicOn = true;
        }
        if (musicOn && elapsed >= to - from) {
          music.stop();
          musicOn = false;
        }
        hud.draw(from + elapsed);
        o.onProgress(Math.min(1, elapsed / total));
        if (elapsed >= total) return resolve();
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      // a hidden tab stops drawing, which would freeze the clip
      const onHide = (): void => {
        if (document.hidden) reject(new DOMException("Keep the game open while the clip is being made", "AbortError"));
      };
      document.addEventListener("visibilitychange", onHide, { once: true });
    });
    recorder.stop();
    await done;
    for (const tr of stream.getVideoTracks()) tr.stop();
    const type = recorder.mimeType || mime;
    return { blob: new Blob(chunks, { type: type.split(";")[0] }), type, ext: type.includes("mp4") ? "mp4" : "webm", ms: total };
  } finally {
    cleanup();
  }
}

// ---- the overlay drawn on every frame ----------------------------------------------------

const TOAST_COLORS: Record<string, [string, string]> = {
  combo: ["#fff3c4", "#ff8fb1"],
  rank: ["#ffffff", "#7fe0c3"],
  seal: ["#fff3c4", "#ffae42"],
  fancy: ["#fff3c4", "#ffd66b"],
  freeze: ["#ffffff", "#9fe3ff"],
  grid: ["#ffffff", "#7fe0c3"],
  fulltime: ["#c8ffd4", "#7ddc7a"],
  ouch: ["#ffd0d0", "#ff6b6b"],
  challenge: ["#ffffff", "#ff8fb1"]
};

const POP_STYLE: Record<string, { size: number; fill: string; stroke: string }> = {
  "": { size: 20, fill: "#fff3d6", stroke: "#8a4418" },
  catch: { size: 20, fill: "#fff3d6", stroke: "#8a4418" },
  fancy: { size: 26, fill: "#fff3b0", stroke: "#9b2c5a" },
  whiff: { size: 15, fill: "#ffd0d0", stroke: "#7a2020" },
  prick: { size: 20, fill: "#ffd2b8", stroke: "#7a2a00" },
  bite: { size: 20, fill: "#ffd2b8", stroke: "#7a2a00" },
  gulp: { size: 20, fill: "#d6ffc0", stroke: "#1f5a1a" },
  collect: { size: 15, fill: "#ffffff", stroke: "#0d5a50" },
  lick: { size: 14, fill: "#ffd6e4", stroke: "#5a1a30" }
};

const STAMP_COLORS: Record<string, [string, string]> = {
  clutch: ["#fff6c9", "#ff5a5a"],
  multi: ["#ffffff", "#ff8fb1"],
  over: ["#ffffff", "#ffae42"],
  challenge: ["#ffffff", "#7fe0c3"],
  best: ["#fff6c9", "#ffd66b"]
};

class HudPainter {
  private lastScore = 0;
  private bumpAt = -1e9;
  private shakeUntil = 0;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly tape: Tape,
    private readonly lawn: Lawn,
    private readonly moment: Moment,
    private readonly logo: HTMLImageElement | null,
    private readonly cat: HTMLImageElement | null,
    private readonly o: ClipOptions,
    private readonly from: number,
    private readonly to: number
  ) {
    this.lastScore = valueAt(tape.score, from, 0).v;
  }

  draw(at: number): void {
    const ctx = this.ctx;
    const tape = this.tape;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    // a stamp shakes the whole frame for a moment
    let jx = 0;
    let jy = 0;
    if (at < this.shakeUntil) {
      const k = (this.shakeUntil - at) / 260;
      jx = (Math.random() - 0.5) * 14 * k;
      jy = (Math.random() - 0.5) * 14 * k;
    }
    ctx.fillStyle = "#2a1f33";
    ctx.fillRect(0, 0, CLIP_W, CLIP_H);
    ctx.drawImage(this.lawn.canvas, jx, jy, CLIP_W, CLIP_H);
    ctx.setTransform(SCALE, 0, 0, SCALE, jx, jy);
    const live = Math.min(at, this.to);

    // top and bottom scrims keep the text readable on any lawn
    let g = ctx.createLinearGradient(0, 0, 0, 190);
    g.addColorStop(0, "rgba(26, 16, 36, .94)");
    g.addColorStop(0.62, "rgba(26, 16, 36, .55)");
    g.addColorStop(1, "rgba(26, 16, 36, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(-10, -10, CSS_W + 20, 200);
    g = ctx.createLinearGradient(0, CSS_H - 110, 0, CSS_H);
    g.addColorStop(0, "rgba(26, 16, 36, 0)");
    g.addColorStop(1, "rgba(26, 16, 36, .92)");
    ctx.fillStyle = g;
    ctx.fillRect(-10, CSS_H - 110, CSS_W + 20, 120);

    if (this.logo) {
      const w = 168;
      const h = (w * this.logo.naturalHeight) / this.logo.naturalWidth;
      ctx.drawImage(this.logo, (CSS_W - w) / 2, 10, w, h);
    }

    // score
    const score = valueAt(tape.score, live, 0).v;
    if (score !== this.lastScore) {
      this.lastScore = score;
      this.bumpAt = at;
    }
    const bump = clamp01((at - this.bumpAt) / 300);
    const sc = 1 + 0.28 * Math.sin(bump * Math.PI) * (1 - bump);
    ctx.save();
    ctx.translate(CSS_W / 2, 108);
    ctx.scale(sc, sc);
    this.text(String(score), 0, 0, 46, "#ffd66b", "#4a2510", "center", 7);
    ctx.restore();
    this.text(score === 1 ? "MOUSE" : "MICE", CSS_W / 2, 124, 10, "#dccbc6", "rgba(0,0,0,.5)", "center", 3, 2.5);

    // the catch window
    const timer = valueAt(tape.timer, live, 1).v;
    const bx = 100;
    const bw = 160;
    ctx.fillStyle = "rgba(255,255,255,.16)";
    this.round(bx, 134, bw, 9, 4.5);
    ctx.fill();
    ctx.fillStyle = timer > 0.5 ? "#ffd66b" : timer > 0.25 ? "#ffc857" : "#ff6b6b";
    if (timer > 0.01) {
      this.round(bx, 134, Math.max(9, bw * timer), 9, 4.5);
      ctx.fill();
    }

    // combo badge
    const combo = valueAt(tape.combo, live, 0);
    if (combo.v >= 2 && live - combo.since < 1500) {
      const lv = combo.v >= 20 ? 3 : combo.v >= 10 ? 2 : combo.v >= 5 ? 1 : 0;
      const col = ["#ffd66b", "#ffae42", "#ff8fb1", "#7fe0c3"][lv]!;
      const k = clamp01((live - combo.since) / 200);
      ctx.save();
      ctx.translate(304, 96);
      ctx.rotate(-0.08);
      const s = 1 + 0.25 * (1 - easeOut(k));
      ctx.scale(s, s);
      this.text(`×${combo.v}`, 0, 0, 26, col, "#2a1030", "center", 6);
      this.text("COMBO", 0, 13, 8, "#fff6ea", "rgba(0,0,0,.6)", "center", 3, 2);
      ctx.restore();
    }

    // pops over the holes
    for (const p of tape.pops) {
      const age = live - p.t;
      if (age < 0) break;
      if (age > 900 || p.t < this.from - 900) continue;
      const k = age / 900;
      const st = POP_STYLE[p.kind] ?? POP_STYLE[""]!;
      const pos = this.lawn.critterPoint(p.hole);
      if (!pos) continue;
      const rise = k < 0.2 ? 0.6 + (k / 0.2) * 0.5 : 1.1 + ((k - 0.2) / 0.8) * 0.7;
      const scale = k < 0.2 ? 0.5 + (k / 0.2) * 0.62 : k < 0.35 ? 1.12 - ((k - 0.2) / 0.15) * 0.12 : 1;
      ctx.save();
      ctx.globalAlpha = k < 0.2 ? k / 0.2 : k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
      ctx.translate(pos.x, pos.y - 26 - rise * st.size);
      ctx.scale(scale, scale);
      this.text(p.text, 0, 0, st.size, st.fill, st.stroke, "center", 5);
      ctx.restore();
    }

    // toasts
    for (const t of tape.toasts) {
      const age = live - t.t;
      if (age < 0) break;
      if (age > 1400) continue;
      this.toast(t.text, t.kind, age / 1400);
    }

    // the hook line, while the clip finds its feet
    const hookAge = at - this.from;
    if (hookAge < 2600) {
      const a = Math.min(clamp01(hookAge / 200), clamp01((2600 - hookAge) / 300));
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `700 15px ${FONT}`;
      const text = HOOKS[this.moment.kind];
      const w = ctx.measureText(text).width + 26;
      ctx.fillStyle = "rgba(10, 6, 18, .72)";
      this.round((CSS_W - w) / 2, 152, w, 28, 14);
      ctx.fill();
      this.text(text, CSS_W / 2, 171, 15, "#ffffff", "rgba(0,0,0,0)", "center", 0);
      ctx.restore();
    }

    // stamps: CLUTCH!, TRIPLE!, TIME'S UP!
    for (const s of tape.stamps) {
      const age = live - s.t;
      if (age < 0) break;
      if (age > 1400) continue;
      if (age < 30 && this.shakeUntil < at) this.shakeUntil = at + 260;
      this.stamp(s.text, s.kind, age);
    }

    // the site, always
    this.text("catthemouse.co", CSS_W / 2, CSS_H - 34, 22, "#ffffff", "#2a1030", "center", 5);
    this.text("FREE 3D CAT GAME · PLAY IN YOUR BROWSER", CSS_W / 2, CSS_H - 16, 8.5, "#ffd66b", "rgba(0,0,0,.6)", "center", 3, 1.5);

    // end card
    const outro = at - this.to;
    if (outro > 0) this.endCard(outro);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  private endCard(age: number): void {
    const ctx = this.ctx;
    const a = clamp01(age / 280);
    ctx.save();
    ctx.globalAlpha = a * 0.86;
    ctx.fillStyle = "#1a1024";
    ctx.fillRect(-20, -20, CSS_W + 40, CSS_H + 40);
    ctx.restore();
    const k = easeOutBack(clamp01(age / 420));
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(CSS_W / 2, 300);
    ctx.scale(k, k);
    if (this.cat) ctx.drawImage(this.cat, -60, -190, 120, 120);
    const n = this.tape.finalScore;
    this.text(String(n), 0, -6, 72, "#ffd66b", "#4a2510", "center", 9);
    this.text(n === 1 ? "MOUSE CAUGHT" : "MICE CAUGHT", 0, 20, 13, "#fff6ea", "rgba(0,0,0,.5)", "center", 3, 3);
    this.text(this.o.rank, 0, 50, 16, "#7fe0c3", "rgba(0,0,0,.6)", "center", 4);
    this.text("Can your cat beat mine?", 0, 102, 22, "#ffffff", "#2a1030", "center", 5);
    ctx.font = `700 16px ${FONT}`;
    const url = this.o.challengeUrl.replace(/^https?:\/\//, "");
    const w = ctx.measureText(url).width + 34;
    const pulse = 1 + 0.04 * Math.sin(age / 140);
    ctx.scale(pulse, pulse);
    const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    g.addColorStop(0, "#ffd66b");
    g.addColorStop(1, "#ffae42");
    ctx.fillStyle = g;
    this.round(-w / 2, 120, w, 38, 19);
    ctx.fill();
    this.text(url, 0, 145, 16, "#2a1030", "rgba(0,0,0,0)", "center", 0);
    ctx.restore();
  }

  private toast(text: string, kind: string, k: number): void {
    const ctx = this.ctx;
    const [c1, c2] = TOAST_COLORS[kind] ?? ["#ffd66b", "#ffae42"];
    const alpha = k < 0.15 ? k / 0.15 : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
    const y = 218 + (k < 0.15 ? 20 * (1 - k / 0.15) : k > 0.8 ? -20 * ((k - 0.8) / 0.2) : 0);
    const s = k < 0.15 ? 0.7 + (k / 0.15) * 0.4 : k < 0.25 ? 1.1 - ((k - 0.15) / 0.1) * 0.1 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(CSS_W / 2, y);
    ctx.scale(s, s);
    ctx.font = `700 20px ${FONT}`;
    const w = Math.min(CSS_W - 30, ctx.measureText(text).width + 36);
    const g = ctx.createLinearGradient(-w / 2, -18, w / 2, 18);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    ctx.shadowColor = c2;
    ctx.shadowBlur = 18;
    ctx.fillStyle = g;
    this.round(-w / 2, -19, w, 38, 19);
    ctx.fill();
    ctx.shadowBlur = 0;
    this.text(text, 0, 7, 20, "#1a0d05", "rgba(0,0,0,0)", "center", 0, 0, w - 20);
    ctx.restore();
  }

  private stamp(text: string, kind: string, age: number): void {
    const ctx = this.ctx;
    const [fill, glow] = STAMP_COLORS[kind] ?? STAMP_COLORS.over!;
    if (age < 160) {
      ctx.save();
      ctx.globalAlpha = 0.45 * (1 - age / 160);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-20, -20, CSS_W + 40, CSS_H + 40);
      ctx.restore();
    }
    const k = easeOutBack(clamp01(age / 220));
    const s = 2.2 - 1.2 * k;
    const alpha = age > 1100 ? 1 - (age - 1100) / 300 : clamp01(age / 60);
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.translate(CSS_W / 2, 320);
    ctx.rotate(-0.12);
    ctx.scale(s, s);
    ctx.shadowColor = glow;
    ctx.shadowBlur = 26;
    this.text(text, 0, 0, 52, fill, "#2a1030", "center", 10, 0, CSS_W - 30);
    ctx.restore();
  }

  private text(
    text: string, x: number, y: number, size: number, fill: string, stroke: string,
    align: CanvasTextAlign, strokeW: number, spacing = 0, maxW?: number
  ): void {
    const ctx = this.ctx;
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${spacing}px`;
    if (strokeW > 0) {
      ctx.lineWidth = strokeW;
      ctx.strokeStyle = stroke;
      ctx.strokeText(text, x, y, maxW);
    }
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y, maxW);
    if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "0px";
  }

  private round(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }
}
