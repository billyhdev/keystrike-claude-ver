// The rally state machine. Pure and time-driven: feed it timestamps and keystrokes, read events and views.
// The same class will run on the server in milestone 4; clients only ever see their own side's view.
import { CONFIG, type Config, type Grade, type SetType, type Lane, type BlockRow } from './config';
import { mulberry32, hashSeed, pick, randInt, type Rng } from './rng';
import { WordDealer } from './words';
import { gradeWord, gradeReaction, dropGrade } from './grading';
import { blockOdds, rollOutcome, type Outcome, type Odds } from './odds';
import {
  serveDials, receiveDials, setOptions, laneDials, stackLen, flightMs, spikeDials, digDials,
  type ServeType, type SetOption, type Dials,
} from './pressure';

export type Side = 0 | 1;
export const other = (s: Side): Side => (s === 0 ? 1 : 0);

export type PromptKind = 'serve' | 'receive' | 'set' | 'lane' | 'stack' | 'spike' | 'overdrive' | 'flash' | 'cover' | 'dig';

export interface Prompt {
  id: number;
  side: Side;
  kind: PromptKind;
  word: string;
  /** What the word selects, placed in the scene by the client: serve:float, set:quick, lane:L, zone:M2, dig:R1 ... */
  target: string;
  startAt: number; // the window's clock starts here (stimulus)
  shownAt: number; // the word becomes visible here (late reveal)
  windowMs: number;
  drift: number;
  reaction: boolean; // single key graded in milliseconds
  untimed: boolean; // block lane and stack words: live until take-off
}

export type Phase =
  | 'idle' | 'prerally' | 'serve' | 'receive' | 'attack' | 'flight' | 'spike' | 'overdrive'
  | 'contact' | 'cover' | 'dig' | 'point' | 'setOver' | 'matchOver';

export type PointReason =
  | 'service fault' | 'ace' | 'ball handling' | 'hitting error' | 'stuff block' | 'tooled' | 'kill' | 'tip';

export type EngineEvent =
  | { t: 'rally'; at: number; rally: number; server: Side; tier: number }
  | { t: 'prompts'; at: number; side: Side; kind: PromptKind }
  | { t: 'lock'; at: number; side: Side; id: number }
  | { t: 'key'; at: number; side: Side; ok: boolean; id: number | null }
  | { t: 'bail'; at: number; side: Side; what: 'word' | 'block' | 'bank' }
  | { t: 'grade'; at: number; side: Side; kind: PromptKind; grade: Grade; target: string }
  | { t: 'serve'; at: number; side: Side; type: ServeType; grade: Grade; target: string }
  | { t: 'pass'; at: number; side: Side; grade: Grade; via: 'receive' | 'dig' | 'cover' | 'free'; target: string }
  | { t: 'set'; at: number; side: Side; type: SetType; lane: Lane; grade: Grade; flightMs: number }
  | { t: 'freeBall'; at: number; side: Side }
  | { t: 'commit'; at: number; side: Side; lane: Lane }
  | { t: 'stack'; at: number; side: Side; level: number }
  | { t: 'read'; at: number; side: Side }
  | { t: 'feint'; at: number; side: Side; lean: SetType }
  | { t: 'takeoff'; at: number; side: Side; lane: Lane; blockLane: Lane | null; blockLevel: number }
  | { t: 'overdriveOffer'; at: number; side: Side }
  | { t: 'spike'; at: number; side: Side; zone: string; grade: Grade; overdrive: boolean; tip: boolean }
  | { t: 'flash'; at: number; side: Side; grade: Grade }
  | { t: 'block'; at: number; outcome: Outcome; row: BlockRow; odds: Odds }
  | { t: 'cross'; at: number; stamina: number }
  | { t: 'point'; at: number; winner: Side; reason: PointReason; score: [number, number] }
  | { t: 'setOver'; at: number; winner: Side; sets: [number, number] }
  | { t: 'matchOver'; at: number; winner: Side };

interface Task {
  side: Side;
  kind: PromptKind;
  prompts: Prompt[];
  bailable: boolean;
  onDone: (p: Prompt, grade: Grade, t: number) => void;
  onMiss: (t: number) => void;
  onBail?: (t: number) => void;
  respawn?: (t: number) => void;
}

interface Typing {
  locked: number | null;
  cursor: number;
  typos: number;
  recoverUntil: number;
}

export interface BlockState {
  lane: Lane | null;
  level: number;
  committedAt: number | null;
  bailedAt: number | null;
}

export interface SetState {
  type: SetType;
  lane: Lane;
  grade: Grade;
  releasedAt: number;
}

export interface PromptView extends Prompt {
  remainingMs: number; // until the window (not grace) closes; Infinity if untimed
  expiresAt: number;
}

export interface SideView {
  side: Side;
  prompts: PromptView[];
  locked: number | null;
  cursor: number;
  typos: number;
  recovering: boolean;
  /** Defender only: stuff chance if the hitter comes to the committed lane. */
  stuffChance: number | null;
  overdriveOffer: { until: number } | null;
  /** What this side can see of the other side's bodies. Never words or keys. */
  tells: Tells;
}

/**
 * Body tells, derived from what the other player is typing but carrying none of it: only the
 * animation a watcher would see. This is all a remote client will ever receive about the opponent.
 */
export interface Tells {
  /** Server's toss height: high toss = jump serve. Cannot be hidden. */
  toss: ServeType | null;
  /** Setter pulled off the net by a C pass: a high outside ball is likely. Cannot be hidden. */
  setterOffNet: boolean;
  /** Which set the setter's body shows (may be a feint). Null while neutral. */
  lean: SetType | null;
  /** Hitter's approach angle: the lane of the zone they are aiming at. */
  approach: Lane | null;
  /** Hitter's arm swing slows: aiming short (a front-row zone). */
  tipArm: boolean;
}

const NO_TELLS: Tells = { toss: null, setterOffNet: false, lean: null, approach: null, tipArm: false };

export interface EngineOptions {
  seed: number;
  config?: Config;
  firstServer?: Side;
  pace?: number;
}

export class RallyEngine {
  readonly cfg: Config;
  readonly seed: number;
  readonly dealer = new WordDealer();
  now = 0;

  // Public match state
  phase: Phase = 'idle';
  score: [number, number] = [0, 0];
  sets: [number, number] = [0, 0];
  setIndex = 0;
  server: Side;
  rally = 0;
  tier = 0;
  stamina = 0;
  flow: [number, number] = [0, 0];
  offense: Side | null = null;
  pass: Grade = 'A';
  set: SetState | null = null;
  block: BlockState = { lane: null, level: 0, committedAt: null, bailedAt: null };
  tendencies: [Record<SetType, number>, Record<SetType, number>] = [emptyTend(), emptyTend()];
  lastPoint: { winner: Side; reason: PointReason } | null = null;
  winner: Side | null = null;
  /** Multiplies every window, flight and pause (not reaction grades). Set per match from config or the menu. */
  pace: number;

  private rng: Rng = Math.random;
  private nextId = 1;
  private tasks: [Task | null, Task | null] = [null, null];
  private typing: [Typing, Typing] = [freshTyping(), freshTyping()];
  private timers: { at: number; seq: number; fn: (t: number) => void }[] = [];
  private timerSeq = 0;
  private gen = 0; // bumps on every rally to drop stale timers
  private events: EngineEvent[] = [];
  private attack: { zone: string; grade: Grade; overdrive: boolean; aimHands: boolean; tip: boolean; lane: Lane } | null = null;
  private overdriveOffer: { until: number; spike: { zone: string; grade: Grade; aimHands: boolean } } | null = null;
  private feint: { lean: SetType; at: number } | null = null;

  constructor(opts: EngineOptions) {
    this.cfg = opts.config ?? CONFIG;
    this.seed = opts.seed >>> 0;
    this.server = opts.firstServer ?? 0;
    this.pace = opts.pace ?? this.cfg.timing.pace;
  }

  // ---------------------------------------------------------------- public API

  start(t: number) {
    this.now = t;
    this.score = [0, 0];
    this.sets = [0, 0];
    this.setIndex = 0;
    this.winner = null;
    this.beginRally(t);
  }

  /** Advance game time, firing every timer due up to t. */
  update(t: number) {
    while (true) {
      let next: (typeof this.timers)[number] | null = null;
      for (const tm of this.timers) if (tm.at <= t && (!next || tm.at < next.at || (tm.at === next.at && tm.seq < next.seq))) next = tm;
      if (!next) break;
      this.timers.splice(this.timers.indexOf(next), 1);
      this.now = Math.max(this.now, next.at);
      next.fn(this.now);
    }
    this.now = Math.max(this.now, t);
  }

  /** A keystroke from one player. key is a single character, ' ' for bail, or 'Enter'. */
  input(side: Side, key: string, t: number) {
    t = Math.max(t, this.now);
    this.update(t);
    const ty = this.typing[side];
    if (t < ty.recoverUntil) return;
    if (key === ' ') return this.bail(side, t);
    if (key === 'Enter') {
      if (this.overdriveOffer && this.offense === side && ty.locked === null) this.bankOverdrive(t);
      return;
    }
    const k = key.toLowerCase();
    if (!/^[a-z]$/.test(k)) return;
    const task = this.tasks[side];
    if (!task) return;
    const visible = task.prompts.filter((p) => t >= p.shownAt && !this.expired(p, t));
    if (ty.locked === null) {
      const p = visible.find((q) => q.word[0] === k);
      if (!p) {
        this.emit({ t: 'key', at: t, side, ok: false, id: null });
        return;
      }
      ty.locked = p.id;
      ty.cursor = 1;
      ty.typos = 0;
      this.emit({ t: 'lock', at: t, side, id: p.id });
      this.emit({ t: 'key', at: t, side, ok: true, id: p.id });
      if (p.word.length === 1) this.complete(task, p, t);
      return;
    }
    const p = task.prompts.find((q) => q.id === ty.locked);
    if (!p) return;
    if (p.word[ty.cursor] === k) {
      ty.cursor++;
      this.emit({ t: 'key', at: t, side, ok: true, id: p.id });
      if (ty.cursor >= p.word.length) this.complete(task, p, t);
    } else {
      ty.typos++;
      this.emit({ t: 'key', at: t, side, ok: false, id: p.id });
    }
  }

  drainEvents(): EngineEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  view(side: Side, t = this.now): SideView {
    const task = this.tasks[side];
    const ty = this.typing[side];
    const prompts: PromptView[] = [];
    if (task) {
      for (const p of task.prompts) {
        if (t < p.shownAt || this.expired(p, t)) continue;
        prompts.push({
          ...p,
          remainingMs: p.untimed ? Infinity : p.startAt + p.windowMs - t,
          expiresAt: this.deadline(p),
        });
      }
    }
    let stuffChance: number | null = null;
    if (this.offense !== null && side !== this.offense && this.block.lane && ['attack', 'flight', 'spike', 'overdrive', 'contact'].includes(this.phase)) {
      stuffChance = blockOdds({ row: Math.min(this.block.level, 3) as BlockRow, spikeGrade: 'B', flashGrade: null, aimAtHands: false, overdrive: false }, this.cfg)[0];
    }
    return {
      side,
      prompts,
      locked: ty.locked,
      cursor: ty.cursor,
      typos: ty.typos,
      recovering: t < ty.recoverUntil,
      stuffChance,
      overdriveOffer: this.overdriveOffer && this.offense === side ? { until: this.overdriveOffer.until } : null,
      tells: this.tellsOf(other(side), t),
    };
  }

  /** The tells a watcher sees on side `s` right now. */
  tellsOf(s: Side, t = this.now): Tells {
    const out: Tells = { ...NO_TELLS };
    const task = this.tasks[s];
    const ty = this.typing[s];
    const locked = task && ty.locked !== null ? task.prompts.find((p) => p.id === ty.locked) ?? null : null;
    const shows = (p: Prompt, cleanFraction: number, maxTypos: number) => {
      // On pace for a clean grade: neutral body until the last letter(s). Otherwise the tell is out at once.
      const projected = ((t - p.startAt) / Math.max(1, ty.cursor)) * p.word.length;
      const clean = ty.typos <= maxTypos && projected <= p.windowMs * cleanFraction;
      return !clean || p.word.length - ty.cursor <= this.cfg.tells.revealLettersLeft;
    };
    if (this.phase === 'serve' && this.server === s && locked?.kind === 'serve') out.toss = locked.target.split(':')[1] as ServeType;
    if (this.offense === s && this.phase === 'attack') {
      out.setterOffNet = this.pass === 'C';
      if (this.feint) out.lean = this.feint.lean;
      if (locked && locked.target.startsWith('set:') && shows(locked, this.cfg.tells.setCleanFraction, 1)) out.lean = locked.target.split(':')[1] as SetType;
    }
    if (this.offense === s && this.phase === 'spike' && locked?.target.startsWith('zone:') && shows(locked, this.cfg.tells.spikeCleanFraction, 0)) {
      const zone = locked.target.split(':')[1];
      out.approach = zone === 'hands' ? this.set?.lane ?? null : (zone[0] as Lane);
      out.tipArm = zone.endsWith('1');
    }
    return out;
  }

  /** Current task kind for a side (for HUD and bots). */
  taskKind(side: Side): PromptKind | null {
    return this.tasks[side]?.kind ?? null;
  }

  // ---------------------------------------------------------------- internals: typing

  private emit(e: EngineEvent) {
    this.events.push(e);
  }

  private schedule(at: number, fn: (t: number) => void) {
    const gen = this.gen;
    this.timers.push({ at, seq: this.timerSeq++, fn: (t) => gen === this.gen && fn(t) });
  }

  private deadline(p: Prompt) {
    if (p.untimed) return Infinity;
    return p.startAt + p.windowMs + (p.reaction ? 0 : this.cfg.grading.graceMs);
  }

  private expired(p: Prompt, t: number) {
    return t > this.deadline(p);
  }

  private setTask(task: Task | null, side: Side) {
    this.tasks[side] = task;
    this.typing[side].locked = null;
    this.typing[side].cursor = 0;
    this.typing[side].typos = 0;
    if (!task) return;
    this.emit({ t: 'prompts', at: this.now, side, kind: task.kind });
    // A timer per prompt deadline: a locked word that runs out is a miss; when every option is gone, a miss.
    for (const p of task.prompts) this.watchPrompt(task, p);
  }

  private watchPrompt(task: Task, p: Prompt) {
    if (p.untimed) return;
    this.schedule(this.deadline(p) + 0.001, (t) => {
      if (this.tasks[task.side] !== task || !task.prompts.includes(p)) return;
      const ty = this.typing[task.side];
      const lockedHere = ty.locked === p.id;
      if (p.target === 'feint') {
        // A fake that runs out is simply dropped: the real sets are still live.
        if (lockedHere) Object.assign(ty, { locked: null, cursor: 0, typos: 0 });
        task.prompts = task.prompts.filter((q) => q !== p);
        this.emit({ t: 'prompts', at: t, side: task.side, kind: task.kind });
        return;
      }
      const anyAlive = task.prompts.some((q) => !this.expired(q, t));
      if (lockedHere || (ty.locked === null && !anyAlive)) this.miss(task, t);
    });
  }

  private complete(task: Task, p: Prompt, t: number) {
    const ty = this.typing[task.side];
    const elapsed = t - p.startAt;
    const grade = p.untimed ? 'B' : p.reaction ? gradeReaction(elapsed, this.cfg) : gradeWord(elapsed, p.windowMs, ty.typos, this.cfg);
    if (this.tasks[task.side] === task) this.setTask(null, task.side);
    if (p.target === 'feint') return task.onDone(p, 'B', t); // not a touch: no grade, no flow
    if (grade === 'MISS') return this.miss(task, t);
    if (grade === 'S' && !p.untimed) this.addFlow(task.side, this.cfg.flow.perS);
    if (!p.untimed) this.emit({ t: 'grade', at: t, side: task.side, kind: p.kind, grade, target: p.target });
    task.onDone(p, grade, t);
  }

  private miss(task: Task, t: number) {
    if (this.tasks[task.side] === task) this.setTask(null, task.side);
    this.addFlow(task.side, -this.cfg.flow.perMiss);
    this.emit({ t: 'grade', at: t, side: task.side, kind: task.kind, grade: 'MISS', target: '' });
    task.onMiss(t);
  }

  private bail(side: Side, t: number) {
    const task = this.tasks[side];
    if (!task || !task.bailable) return;
    this.typing[side].recoverUntil = t + this.cfg.timing.bailRecoveryMs;
    this.typing[side].locked = null;
    this.typing[side].cursor = 0;
    this.typing[side].typos = 0;
    if (task.onBail) return task.onBail(t);
    this.emit({ t: 'bail', at: t, side, what: 'word' });
    task.respawn?.(t);
  }

  private addFlow(side: Side, n: number) {
    this.flow[side] = Math.max(0, Math.min(this.cfg.flow.max, this.flow[side] + n));
  }

  private prompt(side: Side, kind: PromptKind, word: string, target: string, startAt: number, d: Partial<Dials> & { windowMs: number }, extra: Partial<Prompt> = {}): Prompt {
    // Pace stretches word windows; reaction keys stay graded in real milliseconds.
    const k = extra.reaction ? 1 : this.pace;
    return {
      id: this.nextId++, side, kind, word, target, startAt,
      shownAt: startAt + (d.lateMs ?? 0) * this.pace, windowMs: d.windowMs * k, drift: d.drift ?? 0,
      reaction: false, untimed: false, ...extra,
    };
  }

  /** Draw words for several options at once, with no shared first letters. */
  private drawWords(specs: { len: number; rare?: boolean }[]): string[] {
    const firsts: string[] = [];
    return specs.map((s) => {
      const w = this.dealer.draw(s.len, this.rng, { avoidFirst: firsts, requireOneOf: s.rare ? this.cfg.rareLetters : undefined });
      firsts.push(w[0]);
      return w;
    });
  }

  // ---------------------------------------------------------------- rally flow

  private beginRally(t: number) {
    this.gen++;
    this.timers = [];
    this.rally++;
    this.rng = mulberry32(hashSeed(this.seed, this.rally));
    this.tier = pick(this.rng, this.cfg.timing.tierOffsets);
    this.stamina = 0;
    this.offense = null;
    this.set = null;
    this.attack = null;
    this.overdriveOffer = null;
    this.block = { lane: null, level: 0, committedAt: null, bailedAt: null };
    this.setTask(null, 0);
    this.setTask(null, 1);
    this.phase = 'prerally';
    this.emit({ t: 'rally', at: t, rally: this.rally, server: this.server, tier: this.tier });
    this.schedule(t + this.cfg.timing.rallyStartDelayMs * this.pace, (tt) => this.startServe(tt));
  }

  private startServe(t: number) {
    this.phase = 'serve';
    const s = this.server;
    const types: ServeType[] = ['float', 'jump'];
    const dials = types.map((ty) => serveDials(ty, this.tier, this.cfg));
    const make = (start: number) => {
      const words = this.drawWords(dials.map((d) => ({ len: d.len })));
      return types.map((ty, i) => this.prompt(s, 'serve', words[i], `serve:${ty}`, start, dials[i]));
    };
    const task: Task = {
      side: s, kind: 'serve', prompts: make(t), bailable: true,
      onDone: (p, grade, tt) => {
        const type = p.target.split(':')[1] as ServeType;
        const landing = pick(this.rng, ['L', 'M', 'R'] as Lane[]);
        this.emit({ t: 'serve', at: tt, side: s, type, grade, target: landing });
        this.startReceive(tt, type, grade, landing);
      },
      onMiss: (tt) => this.point(other(s), 'service fault', tt),
    };
    task.respawn = (tt) => this.replacePrompts(task, make(task.prompts[0].startAt), tt);
    this.setTask(task, s);
  }

  private replacePrompts(task: Task, prompts: Prompt[], _t: number) {
    task.prompts = prompts;
    this.emit({ t: 'prompts', at: this.now, side: task.side, kind: task.kind });
    for (const p of prompts) this.watchPrompt(task, p);
  }

  private startReceive(t: number, serve: ServeType, serveGrade: Grade, landing: Lane) {
    this.phase = 'receive';
    const r = other(this.server);
    const d = receiveDials(serve, serveGrade, this.tier, this.cfg);
    const make = (start: number) => [this.prompt(r, 'receive', this.drawWords([{ len: d.len }])[0], `receive:${landing}`, start, d)];
    const task: Task = {
      side: r, kind: 'receive', prompts: make(t), bailable: true,
      onDone: (_p, grade, tt) => {
        this.emit({ t: 'pass', at: tt, side: r, grade, via: 'receive', target: landing });
        this.startAttack(r, grade, tt);
      },
      onMiss: (tt) => this.point(this.server, 'ace', tt),
    };
    task.respawn = () => this.replacePrompts(task, make(task.prompts[0].startAt), t);
    this.setTask(task, r);
  }

  private startAttack(off: Side, pass: Grade, t: number) {
    this.phase = 'attack';
    this.offense = off;
    this.pass = pass;
    this.set = null;
    this.attack = null;
    this.overdriveOffer = null;
    this.feint = null;
    this.block = { lane: null, level: 0, committedAt: null, bailedAt: null };
    const def = other(off);

    // Setter: one word per available set, placed over its hitter.
    const opts = setOptions(pass, this.stamina, this.tier, (lo, hi) => randInt(this.rng, lo, hi), this.cfg);
    const makeSets = (start: number, only?: SetOption[], withFeint = false) => {
      const list = only ?? opts;
      const specs = list.map((o) => ({ len: o.len, rare: o.rare as boolean | undefined }));
      if (withFeint) specs.push({ len: this.cfg.feint.len, rare: undefined });
      const words = this.drawWords(specs);
      const prompts = list.map((o, i) => this.prompt(off, 'set', words[i], `set:${o.type}`, start, { windowMs: o.windowMs }));
      if (withFeint && list.length > 1) {
        const shortest = Math.min(...list.map((o) => o.windowMs));
        prompts.push(this.prompt(off, 'set', words[list.length], 'feint', start, { windowMs: shortest * this.cfg.feint.windowFraction }));
      }
      return prompts;
    };
    const setTask: Task = {
      side: off, kind: 'set', prompts: makeSets(t, undefined, true), bailable: true,
      onDone: (p, grade, tt) => {
        if (p.target === 'feint') {
          // A false lean toward one of the real options; the clock on the real sets keeps running.
          const lean = pick(this.rng, opts.map((o) => o.type));
          this.feint = { lean, at: tt };
          this.emit({ t: 'feint', at: tt, side: off, lean });
          setTask.prompts = setTask.prompts.filter((q) => q !== p);
          return this.setTask(setTask, off);
        }
        this.releaseSet(opts.find((o) => `set:${o.type}` === p.target)!, grade, tt);
      },
      onMiss: (tt) => this.point(def, 'ball handling', tt),
    };
    setTask.respawn = (tt) => {
      // Mid-set switch: fresh words for the options whose windows are still open; the clock keeps running.
      const start = setTask.prompts[0].startAt;
      const alive = opts.filter((o) => start + o.windowMs + this.cfg.grading.graceMs > tt);
      this.replacePrompts(setTask, makeSets(start, alive), tt);
    };
    this.setTask(setTask, off);

    // Defender: lane words, delayed by a clean pass.
    const ld = laneDials(pass, this.stamina, this.cfg);
    this.startLaneTask(def, t + ld.delayMs * this.pace);
  }

  private startLaneTask(def: Side, at: number) {
    const ld = laneDials(this.pass, this.stamina, this.cfg);
    const lanes: Lane[] = ['L', 'M', 'R'];
    const words = this.drawWords(lanes.map(() => ({ len: ld.len })));
    const task: Task = {
      side: def, kind: 'lane',
      prompts: lanes.map((l, i) => this.prompt(def, 'lane', words[i], `lane:${l}`, at, { windowMs: 0 }, { untimed: true })),
      bailable: true,
      onDone: (p, _g, tt) => this.commit(def, p.target.split(':')[1] as Lane, tt),
      onMiss: () => {},
    };
    task.respawn = (tt) => this.startLaneTask(def, tt);
    this.setTask(task, def);
  }

  private commit(def: Side, lane: Lane, t: number) {
    this.block.lane = lane;
    this.block.level = 0;
    this.block.committedAt = t;
    this.emit({ t: 'commit', at: t, side: def, lane });
    this.startStackTask(def, t);
  }

  private startStackTask(def: Side, t: number) {
    if (this.block.level >= 3) return this.setTask(null, def);
    const word = this.drawWords([{ len: stackLen(this.stamina, this.cfg) }])[0];
    const task: Task = {
      side: def, kind: 'stack',
      prompts: [this.prompt(def, 'stack', word, `stack:${this.block.lane}`, t, { windowMs: 0 }, { untimed: true })],
      bailable: true,
      onDone: (_p, _g, tt) => {
        this.block.level++;
        this.emit({ t: 'stack', at: tt, side: def, level: this.block.level });
        this.startStackTask(def, tt);
      },
      onMiss: () => {},
      onBail: (tt) => this.abandonBlock(def, tt),
    };
    this.setTask(task, def);
  }

  private abandonBlock(def: Side, t: number) {
    this.block = { lane: null, level: 0, committedAt: null, bailedAt: t };
    this.emit({ t: 'bail', at: t, side: def, what: 'block' });
    this.startLaneTask(def, t);
  }

  private releaseSet(opt: SetOption, grade: Grade, t: number) {
    const off = this.offense!;
    const def = other(off);
    this.tendencies[off][opt.type]++;
    const fl = flightMs(opt.type, this.pass, this.cfg);
    this.set = { type: opt.type, lane: opt.lane, grade, releasedAt: t };
    this.emit({ t: 'set', at: t, side: off, type: opt.type, lane: opt.lane, grade, flightMs: fl * this.pace });

    if (this.block.lane === opt.lane) {
      this.addFlow(def, this.cfg.flow.perRead);
      this.emit({ t: 'read', at: t, side: def });
    }

    // Out of system twice over: a C set on a C pass cannot be attacked.
    if (this.pass === 'C' && grade === 'C') {
      this.setTask(null, def);
      this.phase = 'flight';
      this.emit({ t: 'freeBall', at: t, side: off });
      this.schedule(t + 900 * this.pace, (tt) => {
        this.cross(tt);
        this.emit({ t: 'pass', at: tt, side: def, grade: this.cfg.freeBallPass, via: 'free', target: 'M' });
        this.startAttack(def, this.cfg.freeBallPass, tt);
      });
      return;
    }

    if (opt.type === 'dump') {
      // The setter's word was the attack: no stack time, straight to the contact flash.
      this.setTask(null, def);
      const zones = this.openZones().filter((z) => z.endsWith('1'));
      const zone = pick(this.rng, zones.length ? zones : ['M1']);
      return this.startContact({ zone, grade, overdrive: false, aimHands: false, tip: true, lane: 'R' }, t);
    }

    this.phase = 'flight';
    this.schedule(t + fl * this.pace, (tt) => this.takeoff(tt));
  }

  private openZones(): string[] {
    const set = this.set;
    const closed = set && this.block.lane === set.lane ? this.cfg.zoneCloseOrder[set.lane].slice(0, this.block.level) : [];
    return this.cfg.zones.filter((z) => !closed.includes(z));
  }

  private takeoff(t: number) {
    const off = this.offense!;
    const def = other(off);
    const set = this.set!;
    this.setTask(null, def); // the block is frozen at take-off
    const abandoned = this.block.lane === null && this.block.bailedAt !== null && t - this.block.bailedAt <= this.cfg.spike.abandonRecentMs * this.pace;
    this.emit({ t: 'takeoff', at: t, side: off, lane: set.lane, blockLane: this.block.lane, blockLevel: this.block.level });
    this.phase = 'spike';
    const d = spikeDials({
      setGrade: set.grade, hitterLane: set.lane, blockLane: this.block.lane, blockLevel: this.block.level,
      abandoned, stamina: this.stamina, tier: this.tier,
    }, this.cfg);
    if (this.feint) d.windowMs *= 1 - this.cfg.feint.spikeWindowCost; // the fake spent part of the hitter's time
    const targets = this.cfg.zones.filter((z) => !d.closedZones.includes(z)).map((z) => `zone:${z}`);
    if (d.handsOpen) targets.push('zone:hands');
    const make = (start: number) => {
      const words = this.drawWords(targets.map(() => ({ len: d.len })));
      return targets.map((tg, i) => this.prompt(off, 'spike', words[i], tg, start, d));
    };
    const task: Task = {
      side: off, kind: 'spike', prompts: make(t), bailable: true,
      onDone: (p, grade, tt) => {
        const zone = p.target.split(':')[1];
        const spike = { zone, grade, aimHands: zone === 'hands' };
        if (tt - p.startAt < p.windowMs * this.cfg.overdrive.offerBelowFraction) this.offerOverdrive(spike, tt);
        else this.startContact({ ...spike, overdrive: false, tip: false, lane: set.lane }, tt);
      },
      onMiss: (tt) => this.point(def, 'hitting error', tt),
    };
    task.respawn = (tt) => this.replacePrompts(task, make(task.prompts[0].startAt), tt);
    this.setTask(task, off);
  }

  private offerOverdrive(spike: { zone: string; grade: Grade; aimHands: boolean }, t: number) {
    const off = this.offense!;
    this.phase = 'overdrive';
    this.overdriveOffer = { until: t + this.cfg.overdrive.startWithinMs * this.pace, spike };
    this.emit({ t: 'overdriveOffer', at: t, side: off });
    const word = this.drawWords([{ len: this.cfg.overdrive.len + this.stamina }])[0];
    const lane = this.set!.lane;
    const task: Task = {
      side: off, kind: 'overdrive',
      prompts: [this.prompt(off, 'overdrive', word, 'overdrive', t, { windowMs: this.cfg.overdrive.windowMs })],
      bailable: true,
      onDone: (_p, _g, tt) => {
        this.overdriveOffer = null;
        this.startContact({ ...spike, overdrive: true, tip: false, lane }, tt);
      },
      onMiss: (tt) => {
        this.overdriveOffer = null;
        this.startContact({ ...spike, grade: dropGrade(spike.grade), overdrive: false, tip: false, lane }, tt);
      },
      onBail: (tt) => this.bankOverdrive(tt),
    };
    this.setTask(task, off);
    this.schedule(t + this.cfg.overdrive.startWithinMs * this.pace, (tt) => {
      if (this.tasks[off] === task && this.typing[off].locked === null) this.bankOverdrive(tt);
    });
  }

  private bankOverdrive(t: number) {
    const off = this.offense!;
    const offer = this.overdriveOffer;
    if (!offer) return;
    this.overdriveOffer = null;
    this.setTask(null, off);
    this.emit({ t: 'bail', at: t, side: off, what: 'bank' });
    this.startContact({ ...offer.spike, overdrive: false, tip: false, lane: this.set!.lane }, t);
  }

  private startContact(a: { zone: string; grade: Grade; overdrive: boolean; aimHands: boolean; tip: boolean; lane: Lane }, t: number) {
    const off = this.offense!;
    const def = other(off);
    this.phase = 'contact';
    this.attack = a;
    this.emit({ t: 'spike', at: t, side: off, zone: a.zone, grade: a.grade, overdrive: a.overdrive, tip: a.tip });
    const task: Task = {
      side: def, kind: 'flash',
      prompts: [this.prompt(def, 'flash', this.dealer.letter(this.rng), 'flash', t, { windowMs: this.cfg.flash.windowMs }, { reaction: true })],
      bailable: false,
      onDone: (_p, grade, tt) => this.resolveBlock(grade, tt),
      onMiss: (tt) => this.resolveBlock('MISS', tt),
    };
    this.setTask(task, def);
  }

  private resolveBlock(flashGrade: Grade, t: number) {
    const off = this.offense!;
    const def = other(off);
    const a = this.attack!;
    this.emit({ t: 'flash', at: t, side: def, grade: flashGrade });
    const row: BlockRow = this.block.lane === a.lane ? (Math.min(this.block.level, 3) as BlockRow) : 'wrong';
    const odds = blockOdds({ row, spikeGrade: a.grade, flashGrade, aimAtHands: a.aimHands, overdrive: a.overdrive }, this.cfg);
    const outcome = rollOutcome(odds, this.rng());
    this.emit({ t: 'block', at: t, outcome, row, odds });
    if (outcome === 'tooled') return this.point(off, 'tooled', t);
    if (outcome === 'stuff') return this.startCover(t);
    this.cross(t);
    this.startDig(outcome, t);
  }

  private startCover(t: number) {
    const off = this.offense!;
    const def = other(off);
    this.phase = 'cover';
    const task: Task = {
      side: off, kind: 'cover',
      prompts: [this.prompt(off, 'cover', this.dealer.letter(this.rng), 'cover', t, { windowMs: this.cfg.cover.windowMs }, { reaction: true })],
      bailable: false,
      onDone: (_p, _g, tt) => {
        this.emit({ t: 'pass', at: tt, side: off, grade: this.cfg.coverPass, via: 'cover', target: this.attack!.lane });
        this.startAttack(off, this.cfg.coverPass, tt);
      },
      onMiss: (tt) => this.point(def, 'stuff block', tt),
    };
    this.setTask(task, off);
  }

  private startDig(outcome: 'soft' | 'through', t: number) {
    const off = this.offense!;
    const def = other(off);
    const a = this.attack!;
    this.phase = 'dig';
    const zone = a.zone === 'hands' ? (outcome === 'soft' ? `${a.lane}1` : `${a.lane}2`) : a.zone;
    const d = digDials({ spikeGrade: a.grade, overdrive: a.overdrive, outcome, tip: a.tip, stamina: this.stamina, tier: this.tier }, this.cfg);
    const make = (start: number) => [this.prompt(def, 'dig', this.drawWords([{ len: d.len }])[0], `dig:${zone}`, start, d)];
    const task: Task = {
      side: def, kind: 'dig', prompts: make(t), bailable: true,
      onDone: (_p, grade, tt) => {
        this.emit({ t: 'pass', at: tt, side: def, grade, via: 'dig', target: zone });
        this.startAttack(def, grade, tt);
      },
      onMiss: (tt) => this.point(off, a.tip ? 'tip' : 'kill', tt),
    };
    task.respawn = (tt) => this.replacePrompts(task, make(task.prompts[0].startAt), tt);
    this.setTask(task, def);
  }

  private cross(t: number) {
    this.stamina = Math.min(this.stamina + 1, this.cfg.timing.staminaCap);
    this.emit({ t: 'cross', at: t, stamina: this.stamina });
  }

  private point(winner: Side, reason: PointReason, t: number) {
    this.gen++;
    this.timers = [];
    this.setTask(null, 0);
    this.setTask(null, 1);
    this.overdriveOffer = null;
    this.phase = 'point';
    this.score[winner]++;
    this.lastPoint = { winner, reason };
    this.emit({ t: 'point', at: t, winner, reason, score: [...this.score] as [number, number] });
    const m = this.cfg.match;
    const loser = other(winner);
    if (this.score[winner] >= m.pointsPerSet && this.score[winner] - this.score[loser] >= m.winBy) {
      this.sets[winner]++;
      this.emit({ t: 'setOver', at: t, winner, sets: [...this.sets] as [number, number] });
      if (this.sets[winner] >= m.setsToWin) {
        this.phase = 'matchOver';
        this.winner = winner;
        this.emit({ t: 'matchOver', at: t, winner });
        return;
      }
      this.phase = 'setOver';
      this.schedule(t + this.cfg.timing.setPauseMs * this.pace, (tt) => {
        this.score = [0, 0];
        this.setIndex++;
        this.tendencies = [emptyTend(), emptyTend()];
        this.server = loser;
        this.beginRally(tt);
      });
      return;
    }
    this.server = winner;
    this.schedule(t + this.cfg.timing.pointPauseMs * this.pace, (tt) => this.beginRally(tt));
  }
}

function freshTyping(): Typing {
  return { locked: null, cursor: 0, typos: 0, recoverUntil: 0 };
}

function emptyTend(): Record<SetType, number> {
  return { high: 0, fast: 0, back: 0, quick: 0, dump: 0 };
}
