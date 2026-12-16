import { CONFIG, type Config, type Grade, GRADE_ORDER } from './config';

/** Grade a typed word from the time it took (from stimulus) and the number of wrong keys. */
export function gradeWord(elapsedMs: number, windowMs: number, typos: number, cfg: Config = CONFIG): Grade {
  const g = cfg.grading;
  if (elapsedMs <= windowMs * g.sFraction && typos <= g.sMaxTypos) return 'S';
  if (elapsedMs <= windowMs * g.aFraction && typos <= g.aMaxTypos) return 'A';
  if (elapsedMs <= windowMs) return 'B';
  if (elapsedMs <= windowMs + g.graceMs) return 'C';
  return 'MISS';
}

/** Grade a single reaction key by milliseconds from the flash. */
export function gradeReaction(ms: number, cfg: Config = CONFIG): Grade {
  const r = cfg.grading.reactionMs;
  if (ms < r.S) return 'S';
  if (ms < r.A) return 'A';
  if (ms < r.B) return 'B';
  if (ms < r.C) return 'C';
  return 'MISS';
}

/** One grade step worse (used when an overdrive word fails). */
export function dropGrade(g: Grade): Grade {
  return GRADE_ORDER[Math.min(GRADE_ORDER.indexOf(g) + 1, GRADE_ORDER.length - 2)];
}
