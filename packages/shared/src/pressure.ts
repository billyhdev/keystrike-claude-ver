// Pressure: every action sets the dials (word length, window, distortion) of the opponent's next one.
// Stamina (letters added per net crossing) and the rally tier are applied on top.
import { CONFIG, type Config, type Grade, type SetType, type Lane, gradeAtLeast } from './config';

export interface Dials {
  len: number;
  windowMs: number;
  drift: number; // 0..1, letters wobble/drift
  lateMs: number; // word appears this long after its clock starts
}

const clampLen = (n: number) => Math.max(2, Math.min(10, Math.round(n)));

export type ServeType = 'float' | 'jump';

export function serveDials(type: ServeType, tier: number, cfg: Config = CONFIG): Dials {
  return { len: clampLen(cfg.serve[type].len + tier), windowMs: cfg.serve.windowMs, drift: 0, lateMs: 0 };
}

export function receiveDials(serve: ServeType, serveGrade: Grade, tier: number, cfg: Config = CONFIG): Dials {
  const r = cfg.receive;
  return {
    len: clampLen(r.baseLen + tier + r.serveGradeLetters[serveGrade]),
    windowMs: r.windowMs * (serve === 'jump' ? r.jumpWindowFactor : 1),
    drift: serve === 'float' ? r.floatDrift : 0,
    lateMs: 0,
  };
}

export interface SetOption {
  type: SetType;
  lane: Lane;
  len: number;
  windowMs: number;
  rare: boolean;
}

/** Which sets the pass allows, with their word lengths. Options keep their order as stamina grows. */
export function setOptions(pass: Grade, stamina: number, tier: number, pickLen: (lo: number, hi: number) => number, cfg: Config = CONFIG): SetOption[] {
  const out: SetOption[] = [];
  for (const type of ['high', 'dump', 'fast', 'back', 'quick'] as SetType[]) {
    const s = cfg.sets[type];
    if (!gradeAtLeast(pass, s.minPass)) continue;
    out.push({
      type,
      lane: cfg.setLane[type],
      len: clampLen(pickLen(s.len[0], s.len[1]) + stamina + tier),
      windowMs: s.windowMs,
      rare: s.rare,
    });
  }
  return out;
}

export function laneDials(pass: Grade, stamina: number, cfg: Config = CONFIG): { len: number; delayMs: number } {
  return { len: clampLen(cfg.block.laneLen + stamina), delayMs: cfg.block.laneDelayByPass[pass] };
}

export function stackLen(stamina: number, cfg: Config = CONFIG) {
  return clampLen(cfg.block.stackLen + stamina);
}

/** Time from set release to the hitter's take-off: the defender's stack time. */
export function flightMs(type: SetType, pass: Grade, cfg: Config = CONFIG) {
  if (type === 'dump') return 0;
  return cfg.sets[type].flightMs + cfg.block.flightBonusByPass[pass];
}

export interface SpikeContext {
  setGrade: Grade;
  hitterLane: Lane;
  blockLane: Lane | null; // where the defender is committed at take-off
  blockLevel: number; // stacks (0..3)
  abandoned: boolean; // defender bailed just before take-off
  stamina: number;
  tier: number;
}

export function spikeDials(c: SpikeContext, cfg: Config = CONFIG): Dials & { closedZones: string[]; handsOpen: boolean } {
  const s = cfg.spike;
  const inLane = c.blockLane === c.hitterLane;
  const wrong = c.blockLane !== null && !inLane;
  let len = s.baseLen + c.stamina + c.tier;
  if (inLane) len += c.blockLevel * s.lettersPerStack;
  if (wrong) len += s.wrongCommitLetters;
  let windowMs = s.windowBySetGrade[c.setGrade] || s.windowBySetGrade.C;
  if (c.abandoned) windowMs += s.abandonBonusMs;
  const closedZones = inLane ? cfg.zoneCloseOrder[c.hitterLane].slice(0, c.blockLevel) : [];
  return { len: clampLen(len), windowMs, drift: 0, lateMs: 0, closedZones, handsOpen: inLane };
}

export interface DigContext {
  spikeGrade: Grade;
  overdrive: boolean;
  outcome: 'soft' | 'through';
  tip: boolean; // setter dump
  stamina: number;
  tier: number;
}

export function digDials(c: DigContext, cfg: Config = CONFIG): Dials {
  const d = cfg.dig;
  if (c.tip) {
    return { len: clampLen(d.tipLen + c.stamina), windowMs: d.windowMs, drift: 0, lateMs: d.tipLateMs };
  }
  let len = d.baseLen + c.stamina + c.tier + d.spikeGradeLetters[c.spikeGrade];
  let windowMs = d.windowMs - d.placementWindowCut[c.spikeGrade];
  let drift = 0;
  if (c.overdrive) {
    len += d.overdriveLetters;
    drift = d.overdriveDrift;
  }
  if (c.outcome === 'soft') {
    len += d.softTouchLetters;
    windowMs += d.softTouchWindowBonus;
    drift = 0;
  }
  return { len: clampLen(len), windowMs, drift, lateMs: 0 };
}
