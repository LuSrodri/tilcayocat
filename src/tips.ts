import { sfx } from "./sound";
import { track } from "./analytics";

// Just-in-time tutorial. The first time something new shows up (the mouse, the clock, a combo, a new
// hole, each critter and each power-up), the round stops, the lawn dims around it and your own cat
// explains it in a speech bubble: what to do and what not to do, each with a tiny looping example
// (your paw, the real critter, what happens). One tap and the round carries on exactly where it
// stopped; no rule changes. Each lesson is shown once per device.
//
// The very first lesson (the waiting mouse) doesn't stop anything: the round hasn't started yet,
// so it sits beside the mouse until the first touch.

export type TipId =
  | "start" | "timer" | "combo" | "whiff" | "porcupine" | "snake" | "fancy" | "lizard" | "auto" | "fulltime" | "freeze" | "hole";

/** Pictures the examples are made of (rendered from the real 3D models by the lawn). */
export type ArtKind = "paw" | "cat" | "mouse" | "fancy" | "lizard" | "porcupine" | "snake" | "auto" | "fulltime" | "freeze";

type DemoKind =
  | "catch" | "ouch" | "wait" | "whiff" | "escape" | "hop" | "beside" | "timerUp" | "timerOut" | "comboUp" | "comboBreak" | "mound" | "moundTap";

interface Demo {
  kind: DemoKind;
  critter?: ArtKind;
  /** what pops out at the moment of truth ("+1", "OUCH!", "−0.3s") */
  fx?: string;
}

interface Lesson {
  /** what the cat says */
  say: string;
  /** picture next to the words */
  icon: ArtKind | "timer" | "combo" | "hole";
  tone: "plain" | "danger" | "gold" | "power";
  do: { text: string; demo: Demo };
  dont: { text: string; demo: Demo };
}

const POWER_DONT = (critter: ArtKind): { text: string; demo: Demo } => ({
  text: "Let it sink: a coin stays out under 3 s",
  demo: { kind: "escape", critter, fx: "gone!" }
});

const LESSONS: Record<Exclude<TipId, "whiff">, Lesson> = {
  start: {
    say: "Psst! A mouse! Tap it to start",
    icon: "mouse",
    tone: "plain",
    do: { text: "Tap a mouse while it's out: +1 and more time", demo: { kind: "catch", critter: "mouse", fx: "+1" } },
    dont: { text: "Tap an empty hole: it costs 0.3 s", demo: { kind: "whiff", fx: "−0.3s" } }
  },
  timer: {
    say: "That bar up there is your time!",
    icon: "timer",
    tone: "plain",
    do: { text: "Keep catching: every catch tops it up", demo: { kind: "timerUp", critter: "mouse", fx: "+1" } },
    dont: { text: "Let it run out: the round is over", demo: { kind: "timerOut", fx: "TIME'S UP" } }
  },
  combo: {
    say: "Ooh, a combo! Keep it going!",
    icon: "combo",
    tone: "gold",
    do: { text: "Catch again within 1.5 s: every 5 in a row pays more", demo: { kind: "comboUp", critter: "mouse" } },
    dont: { text: "Miss or let a mouse escape: the combo breaks", demo: { kind: "comboBreak", critter: "mouse", fx: "×0" } }
  },
  hole: {
    say: "Look, a new hole is coming!",
    icon: "hole",
    tone: "plain",
    do: { text: "Get ready: mice pop out of new holes too", demo: { kind: "mound", critter: "mouse", fx: "+1" } },
    dont: { text: "Tap the mound: nothing's in there yet", demo: { kind: "moundTap", fx: "…" } }
  },
  porcupine: {
    say: "Porcupine! Paws off!",
    icon: "porcupine",
    tone: "danger",
    do: { text: "Leave it alone: it ducks back in", demo: { kind: "wait", critter: "porcupine", fx: "phew" } },
    dont: { text: "Tap it: sore paw, 2 s of licking", demo: { kind: "ouch", critter: "porcupine", fx: "OUCH!" } }
  },
  snake: {
    say: "Snake! It bites, and gulps mice next to it",
    icon: "snake",
    tone: "danger",
    do: { text: "Catch the mice beside it, fast", demo: { kind: "beside", critter: "snake", fx: "+1" } },
    dont: { text: "Tap the snake: CHOMP, 3 s of licking", demo: { kind: "ouch", critter: "snake", fx: "CHOMP!" } }
  },
  fancy: {
    say: "The mouse of the day! Catch it!",
    icon: "fancy",
    tone: "gold",
    do: { text: "Chase it as it hops hole to hole: 100 points, and 20 a day finish the Daily", demo: { kind: "hop", critter: "fancy", fx: "+100" } },
    dont: { text: "Let it hop away: after a few hops it's gone", demo: { kind: "escape", critter: "fancy", fx: "bye!" } }
  },
  lizard: {
    say: "Your lizard! Quick, it's worth 2 mice",
    icon: "lizard",
    tone: "gold",
    do: { text: "Tap it right away: +2", demo: { kind: "catch", critter: "lizard", fx: "+2" } },
    dont: { text: "Wait: it dives back in very fast", demo: { kind: "escape", critter: "lizard", fx: "too slow" } }
  },
  auto: {
    say: "A power-up coin! Auto-catch!",
    icon: "auto",
    tone: "power",
    do: { text: "Tap the coin: your cat grabs every mouse for 6 s", demo: { kind: "catch", critter: "auto", fx: "AUTO!" } },
    dont: POWER_DONT("auto")
  },
  fulltime: {
    say: "A power-up coin! Full time!",
    icon: "fulltime",
    tone: "power",
    do: { text: "Tap the coin: your time bar fills right up", demo: { kind: "catch", critter: "fulltime", fx: "FULL!" } },
    dont: POWER_DONT("fulltime")
  },
  freeze: {
    say: "A power-up coin! Freeze!",
    icon: "freeze",
    tone: "power",
    do: { text: "Tap the coin: the lawn and the clock freeze for 4 s", demo: { kind: "catch", critter: "freeze", fx: "FREEZE!" } },
    dont: POWER_DONT("freeze")
  }
};

const CALLOUTS: Partial<Record<TipId, string>> = {
  whiff: "Empty hole! Misses cost a little time."
};

const KEY = "tilcayo.lessons";
const CALLOUT_MS = 2600;
// a lesson can't be closed before this, so a tap meant for the lawn doesn't skip it unread
const READ_MS = 700;

/** Where a lesson points: an element, or a spot on the lawn (px from the field's corner). */
export type TipTarget = HTMLElement | (() => { x: number; y: number } | null);

export interface TipsOptions {
  /** a picture for the examples ("" while the lawn is still loading) */
  art(kind: ArtKind): string;
  /** stop / restart the round around a lesson */
  pause(): void;
  /** `now`: carry on at once (the round is being thrown away), else after a short breath */
  resume(now: boolean): void;
}

function readSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Tips {
  private seen = readSeen();
  private readonly field: HTMLElement;
  private readonly opts: TipsOptions;

  // quick callout bubble (no pause)
  private readonly bubble: HTMLElement;
  private readonly bubbleText: HTMLElement;
  private bubbleUntil = 0;
  private bubbleRaf = 0;

  // lesson layer
  private readonly layer: HTMLElement;
  private readonly card: HTMLElement;
  private current: TipId | null = null;
  private modal = false;
  private shownAt = 0;
  private follow = 0;
  private target: TipTarget | null = null;
  private queue: { id: TipId; at: TipTarget }[] = [];
  private closing = 0;
  // the round is stopped for us (set by pause, cleared by resume)
  private holding = false;

  constructor(field: HTMLElement, opts: TipsOptions) {
    this.field = field;
    this.opts = opts;

    this.bubble = el("div", "tip");
    this.bubble.hidden = true;
    this.bubble.setAttribute("role", "status");
    this.bubbleText = el("span");
    this.bubble.append(this.bubbleText);
    field.append(this.bubble);

    this.layer = el("div", "lesson");
    this.layer.hidden = true;
    this.card = el("div", "lesson__card");
    this.card.setAttribute("role", "dialog");
    this.card.setAttribute("aria-labelledby", "lessonSay");
    this.layer.append(el("div", "lesson__dim"), el("div", "lesson__ring"), this.card);
    document.body.append(this.layer);

    // a tap anywhere closes a lesson once it has been up long enough to read
    this.layer.addEventListener("pointerdown", (ev) => {
      if (!this.modal) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.dismiss();
    });
    window.addEventListener("keydown", (ev) => {
      if (!this.modal || this.layer.hidden) return;
      if (ev.key === "Enter" || ev.key === " " || ev.key === "Escape") {
        ev.preventDefault();
        this.dismiss();
      }
    });
    addEventListener("resize", () => this.place());
  }

  has(id: TipId): boolean {
    return this.seen.has(id);
  }

  /** A lesson is on screen and the round is stopped for it. */
  get open(): boolean {
    return this.modal && !this.layer.hidden;
  }

  private remember(id: TipId): void {
    this.seen.add(id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.seen]));
    } catch {
      /* storage unavailable */
    }
  }

  /** Mark a lesson as learned without showing it (e.g. the start lesson after the first catch). */
  learned(id: TipId): void {
    if (!this.seen.has(id)) this.remember(id);
  }

  /**
   * Show a lesson the first time `id` comes up: the round stops until the player taps. If another
   * lesson is up, this one waits its turn. Returns false if it was already learned.
   */
  show(id: TipId, at: TipTarget): boolean {
    if (this.seen.has(id)) return false;
    if (id in CALLOUTS) return this.callout(id, at);
    if (this.current === id || this.queue.some((q) => q.id === id)) return true;
    if (this.current) {
      this.queue.push({ id, at });
      return true;
    }
    this.remember(id);
    this.holding = true;
    this.opts.pause();
    this.open_(id, at, true);
    return true;
  }

  /**
   * The start lesson: beside the waiting mouse, without stopping anything (the round hasn't begun).
   * It stays until endIntro(); returns false once learned.
   */
  intro(at: TipTarget): boolean {
    if (this.seen.has("start")) return false;
    this.open_("start", at, false);
    return true;
  }

  endIntro(): void {
    if (this.current === "start") this.close(true);
  }

  /** Everything away at once (a new round, the end of one); a stopped round is let go. */
  hide(): void {
    this.queue = [];
    this.bubbleUntil = 0;
    cancelAnimationFrame(this.bubbleRaf);
    this.bubble.hidden = true;
    if (this.current || !this.layer.hidden) this.close(true);
    this.release(true);
  }

  private release(now: boolean): void {
    if (!this.holding) return;
    this.holding = false;
    this.opts.resume(now);
  }

  // ---- lessons -----------------------------------------------------------------------------

  private open_(id: TipId, at: TipTarget, modal: boolean): void {
    const lesson = LESSONS[id as Exclude<TipId, "whiff">];
    window.clearTimeout(this.closing);
    this.current = id;
    this.modal = modal;
    this.target = at;
    this.shownAt = performance.now();
    this.card.replaceChildren(...this.build(id, lesson, modal));
    this.layer.dataset.tone = lesson.tone;
    this.layer.classList.toggle("is-modal", modal);
    this.layer.classList.remove("is-out", "is-ready");
    this.layer.hidden = false;
    // restart the entrance animations
    void this.layer.offsetWidth;
    this.layer.classList.add("is-in");
    window.setTimeout(() => {
      if (this.current === id) this.layer.classList.add("is-ready");
    }, READ_MS);
    if (modal) {
      sfx.tip();
      window.setTimeout(() => this.card.querySelector<HTMLButtonElement>(".lesson__ok")?.focus({ preventScroll: true }), 60);
    }
    track("tutorial_tip", { tip: id });
    cancelAnimationFrame(this.follow);
    const loop = (): void => {
      this.place();
      this.follow = requestAnimationFrame(loop);
    };
    loop();
  }

  private dismiss(): void {
    if (!this.current || !this.modal) return;
    if (performance.now() - this.shownAt < READ_MS) return;
    track("tutorial_ok", { tip: this.current, read_ms: Math.round(performance.now() - this.shownAt) });
    const next = this.queue.shift();
    if (next && !this.seen.has(next.id)) {
      // straight on to the next lesson; the round stays stopped
      this.remember(next.id);
      this.close(false, () => this.open_(next.id, next.at, true));
      return;
    }
    this.close(false, () => this.release(false));
  }

  private close(now: boolean, then?: () => void): void {
    this.current = null;
    this.modal = false;
    cancelAnimationFrame(this.follow);
    window.clearTimeout(this.closing);
    if (now || reduceMotion) {
      this.layer.hidden = true;
      this.layer.classList.remove("is-in", "is-out", "is-ready");
      then?.();
      return;
    }
    this.layer.classList.add("is-out");
    this.closing = window.setTimeout(() => {
      this.layer.hidden = true;
      this.layer.classList.remove("is-in", "is-out", "is-ready");
      then?.();
    }, 180);
  }

  private build(id: TipId, lesson: Lesson, modal: boolean): HTMLElement[] {
    const art = this.opts.art;
    const cat = el("span", "lesson__cat");
    const catImg = art("cat");
    if (catImg) {
      const img = el("img");
      img.src = catImg;
      img.alt = "";
      cat.append(img);
    } else {
      cat.textContent = "🐱";
    }

    const say = el("p", "lesson__say");
    say.id = "lessonSay";
    say.append(this.icon(lesson.icon));
    const words = el("span", "lesson__words");
    // the words come out one after another, as if the cat were saying them
    lesson.say.split(" ").forEach((w, i) => {
      const s = el("span", "", w);
      s.style.setProperty("--i", String(i));
      words.append(s, " ");
    });
    say.append(words);

    const rows = el("div", "lesson__rows");
    rows.append(this.row("do", lesson.do.text, lesson.do.demo), this.row("dont", lesson.dont.text, lesson.dont.demo));

    const out: HTMLElement[] = [cat, say, rows];
    if (modal) {
      const ok = el("button", "lesson__ok", "Got it!");
      ok.type = "button";
      ok.addEventListener("click", () => this.dismiss());
      out.push(ok);
    } else {
      out.push(el("p", "lesson__foot", "The round starts with your first tap"));
    }
    this.card.dataset.id = id;
    return out;
  }

  private icon(kind: Lesson["icon"]): HTMLElement {
    const box = el("span", `lesson__icon lesson__icon--${kind}`);
    if (kind === "timer") {
      box.append(el("i"));
    } else if (kind === "combo") {
      box.textContent = "×3";
    } else if (kind === "hole") {
      box.append(el("i"));
    } else {
      const src = this.opts.art(kind);
      if (src) {
        const img = el("img");
        img.src = src;
        img.alt = "";
        box.append(img);
      }
    }
    return box;
  }

  private row(kind: "do" | "dont", text: string, demo: Demo): HTMLElement {
    const row = el("div", `lesson__row is-${kind}`);
    row.append(this.demo(demo, kind));
    const p = el("p", "lesson__text");
    p.append(el("b", "", kind === "do" ? "Do" : "Don't"), " ", text);
    row.append(p);
    return row;
  }

  /** A tiny looping example: holes, the critter, your paw, what happens. All CSS-animated. */
  private demo(d: Demo, kind: "do" | "dont"): HTMLElement {
    const art = this.opts.art;
    const box = el("div", `demo demo--${d.kind}`);
    box.setAttribute("aria-hidden", "true");
    const pit = (cls: string, critter?: ArtKind): HTMLElement => {
      const p = el("span", `demo__pit ${cls}`);
      p.append(el("span", "demo__hole"));
      if (critter) {
        const c = el("span", "demo__critter");
        const src = art(critter);
        if (src) {
          const img = el("img");
          img.src = src;
          img.alt = "";
          c.append(img);
        } else {
          c.append(el("i", "demo__blob"));
        }
        p.append(c);
      }
      return p;
    };

    switch (d.kind) {
      case "hop":
        box.append(pit("is-a", d.critter), pit("is-b", d.critter));
        break;
      case "beside":
        box.append(pit("is-a", d.critter), pit("is-b", "mouse"));
        break;
      case "whiff":
      case "timerOut":
        box.append(pit("is-main"));
        break;
      case "mound":
      case "moundTap": {
        const p = pit("is-main", d.kind === "mound" ? d.critter : undefined);
        p.append(el("span", "demo__mound"));
        box.append(p);
        break;
      }
      default:
        box.append(pit("is-main", d.critter));
    }

    if (d.kind === "timerUp" || d.kind === "timerOut") {
      const bar = el("span", "demo__bar");
      bar.append(el("i"));
      box.append(bar);
    }
    if (d.kind === "comboUp") {
      const n = el("span", "demo__combo");
      for (const v of ["×1", "×2", "×3"]) n.append(el("b", "", v));
      box.append(n);
    }
    if (d.kind === "comboBreak") {
      const n = el("span", "demo__combo is-break");
      for (const v of ["×2", "×0"]) n.append(el("b", "", v));
      box.append(n);
    }

    // escapes, waits and time-outs happen without the paw coming down
    const pawWaits = d.kind === "wait" || d.kind === "escape" || d.kind === "comboBreak";
    if (d.kind !== "timerOut") {
      const paw = el("span", `demo__paw${pawWaits ? " is-waiting" : ""}`);
      const src = art("paw");
      if (src) {
        const img = el("img");
        img.src = src;
        img.alt = "";
        paw.append(img);
      } else {
        paw.textContent = "🐾";
      }
      box.append(paw);
    }
    if (d.fx) box.append(el("span", "demo__fx", d.fx));
    box.append(el("span", `demo__mark is-${kind}`, kind === "do" ? "✓" : "✕"));
    return box;
  }

  /** Spotlight on the target; the bubble on whichever side has room, its tail pointing at it. */
  private place(): void {
    if (!this.current || !this.target) return;
    const vw = innerWidth;
    const vh = innerHeight;
    let x: number;
    let y: number;
    // spotlight half-width / half-height: a pill around an element, a circle around a critter
    let rx: number;
    let r: number;
    if (this.target instanceof HTMLElement) {
      const b = this.target.getBoundingClientRect();
      x = b.left + b.width / 2;
      y = b.top + b.height / 2;
      rx = b.width / 2 + 12;
      r = b.height / 2 + 12;
    } else {
      const p = this.target();
      if (!p) return;
      const f = this.field.getBoundingClientRect();
      x = f.left + p.x;
      y = f.top + p.y;
      r = rx = Math.max(46, Math.min(vw, vh) * 0.11);
    }
    this.layer.style.setProperty("--sx", `${x}px`);
    this.layer.style.setProperty("--sy", `${y}px`);
    this.layer.style.setProperty("--srx", `${rx}px`);
    this.layer.style.setProperty("--sry", `${r}px`);

    const w = this.card.offsetWidth;
    const h = this.card.offsetHeight;
    const m = 12;
    // the cat's face sticks out above the card's top edge
    const head = 28;
    const gap = 18;
    const roomBelow = vh - (y + r + gap) - m;
    const roomAbove = y - r - gap - m - head;
    const roomRight = vw - (x + rx + gap) - m;
    const roomLeft = x - rx - gap - m;
    const clampTop = (t: number): number => Math.max(m + head, Math.min(vh - h - m, t));
    let top: number;
    let left: number | undefined;
    let side: "below" | "above" | "right" | "left" | "free";
    if (roomBelow >= h && (roomBelow >= roomAbove || roomAbove < h)) {
      top = y + r + gap;
      side = "below";
    } else if (roomAbove >= h) {
      top = y - r - gap - h;
      side = "above";
    } else if (Math.max(roomRight, roomLeft) >= w) {
      // short landscape screens: beside the target instead
      side = roomRight >= roomLeft ? "right" : "left";
      top = clampTop(y - h / 2);
      left = side === "right" ? x + rx + gap : x - rx - gap - w;
    } else {
      // no room anywhere: the far edge, no tail
      top = y > vh / 2 ? m + head : vh - h - m;
      side = "free";
    }
    left ??= Math.max(m, Math.min(vw - w - m, x - w / 2));
    this.card.style.left = `${left}px`;
    this.card.style.top = `${clampTop(top)}px`;
    this.card.dataset.side = side;
    // the tail stays on the card's edge, pointing at the target
    if (side === "left" || side === "right") {
      const t = parseFloat(this.card.style.top);
      this.card.style.setProperty("--tail-y", `${Math.max(24, Math.min(h - 24, y - t))}px`);
    } else {
      this.card.style.setProperty("--tail", `${Math.max(28, Math.min(w - 28, x - left))}px`);
    }
  }

  // ---- quick callouts (no pause) --------------------------------------------------------------

  private callout(id: TipId, at: TipTarget): boolean {
    const now = performance.now();
    if (now < this.bubbleUntil || this.current) return false;
    this.remember(id);
    this.bubbleUntil = now + CALLOUT_MS;
    this.bubbleText.textContent = CALLOUTS[id] ?? "";
    this.bubble.dataset.id = id;
    this.bubble.hidden = false;
    this.bubble.classList.remove("is-on");
    void this.bubble.offsetWidth;
    this.bubble.classList.add("is-on");
    sfx.tip();
    track("tutorial_tip", { tip: id });
    cancelAnimationFrame(this.bubbleRaf);
    const place = (): void => {
      if (performance.now() > this.bubbleUntil) {
        this.bubble.hidden = true;
        return;
      }
      const f = this.field.getBoundingClientRect();
      let x: number;
      let y: number;
      let below = false;
      if (at instanceof HTMLElement) {
        const r = at.getBoundingClientRect();
        x = r.left + r.width / 2 - f.left;
        y = Math.max(8, r.bottom - f.top + 10);
        below = true;
      } else {
        const p = at();
        if (!p) {
          this.bubbleRaf = requestAnimationFrame(place);
          return;
        }
        x = p.x;
        y = p.y - 34;
        if (y < 110) {
          y = p.y + 40;
          below = true;
        }
      }
      const half = Math.min(this.bubble.offsetWidth / 2, f.width / 2 - 8);
      const cx = Math.max(half + 8, Math.min(f.width - half - 8, x));
      this.bubble.style.left = `${cx}px`;
      this.bubble.style.top = `${y}px`;
      this.bubble.style.setProperty("--arrow", `${x - cx}px`);
      this.bubble.classList.toggle("is-below", below);
      this.bubbleRaf = requestAnimationFrame(place);
    };
    place();
    return true;
  }
}
