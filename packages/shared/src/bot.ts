// A bot opponent. It sees exactly what a remote player would (its own view plus public state)
// and acts only through RallyEngine.input, so it can stand in for a network player.
import { CONFIG, type Config, type Lane, type SetType } from './config';
import { mulberry32, type Rng } from './rng';
import type { RallyEngine, Side, PromptView } from './rally';

export type BotLevel = keyof Config['bot'];

export interface PlayerPort {
  view: RallyEngine['view'];
  input: RallyEngine['input'];
}

export class Bot {
  private rng: Rng;
  private queue: { at: number; key: string }[] = [];
  private planKey = '';
  private laneDecision: { at: number; lane: Lane | 'wait' } | null = null;
  private laneTaskKey = '';
  private seenLean: string | null = null; // the last setter lean this bot reacted to
  private pendingRead: Lane | null = null; // lane to commit to after a bail
  private skill: Config['bot'][BotLevel];
  private cfg: Config;

  constructor(
    private engine: RallyEngine,
    readonly side: Side,
    level: BotLevel = 'normal',
    seed = 1,
    cfg: Config = CONFIG,
  ) {
    this.rng = mulberry32(seed);
    this.skill = cfg.bot[level];
    this.cfg = cfg;
  }

  setLevel(level: BotLevel, cfg: Config = CONFIG) {
    this.skill = cfg.bot[level];
  }

  update(t: number) {
    const e = this.engine;
    const v = e.view(this.side, t);
    const kind = e.taskKind(this.side);
    const key = kind ? `${kind}:${v.prompts.map((p) => p.id).join(',')}` : '';

    // Once a word is locked, keep typing it even if other options expire around it.
    if (key !== this.planKey && (v.locked === null || this.queue.length === 0)) {
      this.planKey = key;
      this.queue = [];
      if (kind && v.prompts.length) this.plan(kind, v.prompts, t);
    }

    // Block lane: decide when (and where) to commit, possibly waiting for the release.
    if (kind === 'lane' && v.locked === null && this.queue.length === 0 && v.prompts.length > 0) {
      const tk = v.prompts.map((p) => p.id).join(',');
      if (tk !== this.laneTaskKey) {
        this.laneTaskKey = tk;
        const early = this.rng() < this.skill.earlyCommit;
        // Off the net means a high outside ball; otherwise guess from their habits this set.
        const guess = v.tells.setterOffNet ? 'L' : this.tendencyGuess();
        this.laneDecision = this.pendingRead
          ? { at: t + this.skill.reactionMs, lane: this.pendingRead }
          : early ? { at: t + 250 + this.rng() * 700, lane: guess } : { at: Infinity, lane: 'wait' };
        this.pendingRead = null;
      }
      // Read the setter's body: a lean it believes sends the block there (feints fool it too).
      const lean = v.tells.lean;
      if (lean && lean !== this.seenLean) {
        this.seenLean = lean;
        if (this.rng() < this.skill.tellRead) this.laneDecision = { at: t + this.skill.reactionMs, lane: this.cfg.setLane[lean] };
      }
      const d = this.laneDecision!;
      let lane: Lane | null = null;
      if (d.lane !== 'wait' && t >= d.at) lane = d.lane;
      if (e.set && e.block.lane === null) {
        // The release is public: commit to where the ball went, after a reaction delay.
        if (t >= e.set.releasedAt + this.skill.reactionMs) lane = this.rng() < this.skill.readSkill || d.lane === 'wait' ? e.set.lane : lane ?? e.set.lane;
      }
      if (lane) {
        const p = v.prompts.find((q) => q.target === `lane:${lane}`);
        if (p) this.typeWord(p.word, t, 0);
      }
    }

    // Committed and stacking, but the setter now shows a different lane: maybe bail and move.
    if (kind === 'stack' && e.block.lane && !e.set && v.tells.lean && v.tells.lean !== this.seenLean) {
      this.seenLean = v.tells.lean;
      const lane = this.cfg.setLane[v.tells.lean];
      if (lane !== e.block.lane && this.rng() < this.skill.tellRead * 0.6) {
        this.queue = [{ at: t + this.skill.reactionMs, key: ' ' }];
        this.pendingRead = lane;
        this.planKey = '';
      }
    }
    if (kind !== 'lane' && kind !== 'stack') this.seenLean = null;

    while (this.queue.length && this.queue[0].at <= t) {
      const k = this.queue.shift()!;
      e.input(this.side, k.key, k.at);
    }
  }

  private plan(kind: string, prompts: PromptView[], t: number) {
    const s = this.skill;
    const visible = prompts;
    switch (kind) {
      case 'serve': {
        const jump = this.rng() < 0.3 + s.cps / 20;
        const p = visible.find((q) => q.target === (jump ? 'serve:jump' : 'serve:float')) ?? visible[0];
        return this.typeWord(p.word, t, 300 + this.rng() * 500);
      }
      case 'set': {
        const fake = visible.find((q) => q.target === 'feint');
        if (fake && this.rng() < s.feint) return this.typeWord(fake.word, t, 200 + this.rng() * 250);
        const sets = visible.filter((q) => q.target !== 'feint');
        const weights: Record<SetType, number> = { high: 3, fast: 3, back: 2, quick: 2 * s.cps / 4, dump: 1 };
        // Steer away from a lane the blockers have already moved to.
        const blocked = this.engine.block.lane;
        const w = (q: PromptView) => {
          const type = q.target.split(':')[1] as SetType;
          return weights[type] * (blocked && this.cfg.setLane[type] === blocked ? 0.35 : 1);
        };
        // Only pick words it expects to finish inside the window.
        const doable = sets.filter((q) => 450 + (q.word.length / s.cps) * 1000 < q.remainingMs * 0.95);
        const p = this.weighted(doable.length ? doable : sets, w);
        return this.typeWord(p.word, t, 250 + this.rng() * 350);
      }
      case 'spike': {
        const hands = visible.find((q) => q.target === 'zone:hands');
        const p = hands && this.rng() < 0.15 ? hands : this.weighted(visible, (q) => (q.target.endsWith('2') ? 2 : 1));
        return this.typeWord(p.word, t, 150 + this.rng() * 250);
      }
      case 'overdrive': {
        if (this.rng() < s.overdrive) return this.typeWord(visible[0].word, t, 120);
        this.queue.push({ at: t + 150, key: 'Enter' });
        return;
      }
      case 'flash':
      case 'cover': {
        const jitter = (this.rng() - 0.5) * 120;
        this.queue.push({ at: t + Math.max(90, s.reactionMs + jitter), key: visible[0].word });
        return;
      }
      case 'lane':
        return; // handled in update()
      default:
        return this.typeWord(visible[0].word, t, 120 + this.rng() * 200);
    }
  }

  /** Guess the lane from the opponent's set habits this set (plus one of each, so early guesses are spread). */
  private tendencyGuess(): Lane {
    const tend = this.engine.tendencies[this.side === 0 ? 1 : 0];
    const byLane: Record<Lane, number> = { L: 1, M: 1, R: 1 };
    for (const [type, n] of Object.entries(tend)) byLane[this.cfg.setLane[type as SetType]] += n;
    const total = byLane.L + byLane.M + byLane.R;
    let x = this.rng() * total;
    for (const l of ['L', 'M', 'R'] as Lane[]) if ((x -= byLane[l]) <= 0) return l;
    return 'R';
  }

  private weighted(list: PromptView[], w: (p: PromptView) => number): PromptView {
    const total = list.reduce((a, p) => a + w(p), 0);
    let x = this.rng() * total;
    for (const p of list) {
      x -= w(p);
      if (x <= 0) return p;
    }
    return list[list.length - 1];
  }

  private typeWord(word: string, t: number, thinkMs: number) {
    const interval = 1000 / this.skill.cps;
    let at = t + thinkMs;
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      at += interval * (0.7 + this.rng() * 0.6);
      // No typo on the first key: it would lock a different option.
      if (i > 0 && this.rng() < this.skill.typoRate) {
        const wrong = String.fromCharCode(97 + ((ch.charCodeAt(0) - 97 + 1 + Math.floor(this.rng() * 24)) % 26));
        this.queue.push({ at, key: wrong });
        at += interval * (0.8 + this.rng() * 0.6);
      }
      this.queue.push({ at, key: ch });
    }
  }
}
