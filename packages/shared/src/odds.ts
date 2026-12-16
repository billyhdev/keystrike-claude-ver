import { CONFIG, type Config, type Grade, type BlockRow } from './config';

export type Outcome = 'stuff' | 'soft' | 'tooled' | 'through';
export const OUTCOMES: Outcome[] = ['stuff', 'soft', 'tooled', 'through'];
export type Odds = [number, number, number, number];

export interface OddsInput {
  row: BlockRow;
  spikeGrade: Grade;
  flashGrade: Grade | null; // null: not yet reacted (used for the defender's live stuff chance)
  aimAtHands: boolean;
  overdrive: boolean;
}

export function blockOdds(input: OddsInput, cfg: Config = CONFIG): Odds {
  let [stuff, soft, tooled, through] = cfg.blockOdds[String(input.row)];
  const move = (n: number) => {
    stuff -= n;
    through += n;
  };
  move(cfg.spikeGradeShift[input.spikeGrade] ?? 0);
  if (input.flashGrade) move(-(cfg.flashShift[input.flashGrade] ?? 0));
  if (input.aimAtHands) {
    tooled *= 2;
    through /= 2;
    stuff = 100 - soft - tooled - through;
  }
  if (input.overdrive) move(cfg.overdriveShift);
  return clampOdds([stuff, soft, tooled, through], cfg);
}

/** No outcome below oddsMin, stuff never above stuffMax, total 100. */
export function clampOdds(o: Odds, cfg: Config = CONFIG): Odds {
  const out = [...o] as Odds;
  for (let iter = 0; iter < 10; iter++) {
    const fixed = out.map(() => false);
    for (let i = 0; i < 4; i++) {
      if (out[i] < cfg.oddsMin) (out[i] = cfg.oddsMin), (fixed[i] = true);
    }
    if (out[0] > cfg.stuffMax) (out[0] = cfg.stuffMax), (fixed[0] = true);
    const sum = out.reduce((a, b) => a + b, 0);
    const diff = 100 - sum;
    if (Math.abs(diff) < 1e-9) break;
    // Spread the difference across outcomes that are not pinned, in proportion to their size.
    const free = [0, 1, 2, 3].filter((i) => !fixed[i] && !(diff > 0 && i === 0 && out[0] >= cfg.stuffMax));
    const freeSum = free.reduce((a, i) => a + out[i], 0);
    if (free.length === 0 || freeSum <= 0) {
      out[3] += diff;
      continue;
    }
    for (const i of free) out[i] += (diff * out[i]) / freeSum;
  }
  return out;
}

export function rollOutcome(odds: Odds, r: number): Outcome {
  let x = r * 100;
  for (let i = 0; i < 4; i++) {
    if (x < odds[i]) return OUTCOMES[i];
    x -= odds[i];
  }
  return 'through';
}
