import { sfx } from "./sound";
import { track } from "./analytics";

// Just-in-time tutorial: the first time something new shows up, a small bubble points at it and
// says what it does, once per device. Nothing pauses and no rule changes: the bubble rides along
// with the critter for a couple of seconds and never takes a tap.

export type TipId =
  | "timer" | "combo" | "whiff" | "porcupine" | "snake" | "fancy" | "lizard" | "auto" | "fulltime" | "freeze" | "hole";

const TEXT: Record<TipId, string> = {
  timer: "Catch a mouse before this bar runs out. Every catch tops it up!",
  combo: "Quick catches chain a combo: more points!",
  whiff: "Empty hole! Misses cost a little time.",
  porcupine: "Porcupine! Don't touch: sore paw 🦔",
  snake: "Snake! It bites, and gulps mice next to it",
  fancy: "Mouse of the day! It hops: catch 20 for the Daily",
  lizard: "Lizard! Quick, worth 2 mice",
  auto: "Power-up! Auto-catch grabs every mouse for a while",
  fulltime: "Power-up! Refills the whole bar",
  freeze: "Power-up! Freezes the lawn and the clock",
  hole: "A new hole is coming: the lawn keeps growing"
};

const KEY = "tilcayo.tips";
const SHOW_MS = 2600;

function readSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export class Tips {
  private seen = readSeen();
  private busyUntil = 0;
  private follow = 0;
  private readonly el: HTMLElement;
  private readonly textEl: HTMLElement;

  constructor(private readonly field: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "tip";
    this.el.hidden = true;
    this.el.setAttribute("role", "status");
    this.textEl = document.createElement("span");
    this.el.append(this.textEl);
    field.append(this.el);
  }

  has(id: TipId): boolean {
    return this.seen.has(id);
  }

  /** True once the very first lessons are done (a returning player). */
  get veteran(): boolean {
    return this.seen.has("timer");
  }

  /**
   * Show a tip pointing at a spot on the lawn (`at` is called every frame, in px from the field's
   * corner) or under an element. Returns false if another tip is still up (try again next time).
   */
  show(id: TipId, at: (() => { x: number; y: number } | null) | HTMLElement): boolean {
    if (this.seen.has(id)) return false;
    const now = performance.now();
    if (now < this.busyUntil) return false;
    this.seen.add(id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.seen]));
    } catch {
      /* storage unavailable */
    }
    this.busyUntil = now + SHOW_MS;
    this.textEl.textContent = TEXT[id];
    this.el.dataset.id = id;
    this.el.hidden = false;
    this.el.classList.remove("is-on");
    void this.el.offsetWidth;
    this.el.classList.add("is-on");
    sfx.tip();
    track("tutorial_tip", { tip: id });
    cancelAnimationFrame(this.follow);
    const place = (): void => {
      if (performance.now() > this.busyUntil) {
        this.el.hidden = true;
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
          this.follow = requestAnimationFrame(place);
          return;
        }
        x = p.x;
        y = p.y - 34;
        // too close to the top: hang the bubble under the critter instead
        if (y < 110) {
          y = p.y + 40;
          below = true;
        }
      }
      const half = Math.min(this.el.offsetWidth / 2, f.width / 2 - 8);
      const cx = Math.max(half + 8, Math.min(f.width - half - 8, x));
      this.el.style.left = `${cx}px`;
      this.el.style.top = `${y}px`;
      this.el.style.setProperty("--arrow", `${x - cx}px`);
      this.el.classList.toggle("is-below", below);
      this.follow = requestAnimationFrame(place);
    };
    place();
    return true;
  }

  hide(): void {
    this.busyUntil = 0;
    cancelAnimationFrame(this.follow);
    this.el.hidden = true;
  }
}
