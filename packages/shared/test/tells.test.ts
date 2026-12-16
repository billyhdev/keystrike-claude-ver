import { describe, it, expect } from 'vitest';
import { RallyEngine, type Side, type EngineEvent } from '../src/rally';
import { CONFIG } from '../src/config';

function typeKeys(e: RallyEngine, side: Side, word: string, t: number, msPerKey: number) {
  for (const ch of word) {
    t += msPerKey;
    e.input(side, ch, t);
  }
  return t;
}

/** Serve from side 0 and pass on side 1 at the given speed, so side 1 is setting. */
function toAttack(seed: number, passMsPerKey: number | 'C' = 30) {
  const e = new RallyEngine({ seed, firstServer: 0, pace: 1 });
  e.start(0);
  let t = CONFIG.timing.rallyStartDelayMs + 1;
  e.update(t);
  const serve = e.view(0, t).prompts.find((p) => p.target === 'serve:float')!;
  t = typeKeys(e, 0, serve.word, t, 40);
  const recv = e.view(1, t).prompts[0];
  // 'C': finish just past the window, inside the grace period.
  const ms = passMsPerKey === 'C' ? (recv.startAt + recv.windowMs + CONFIG.grading.graceMs / 2 - t) / recv.word.length : passMsPerKey;
  t = typeKeys(e, 1, recv.word, t, ms);
  expect(e.phase).toBe('attack');
  return { e, t };
}

const setPrompt = (e: RallyEngine, t: number, target: string) => e.view(1, t).prompts.find((p) => p.target === target)!;

describe('reads and tells', () => {
  it('the defender sees only tells, never the setter words', () => {
    const { e, t } = toAttack(3);
    const v = e.view(0, t);
    expect(v.prompts.every((p) => p.side === 0)).toBe(true);
    const setterWords = e.view(1, t).prompts.map((p) => p.word);
    const seen = JSON.stringify(v);
    for (const w of setterWords) expect(seen.includes(`"${w}"`)).toBe(false);
  });

  it('a clean setter stays neutral until the last letter', () => {
    let { e, t } = toAttack(4);
    const p = setPrompt(e, t, 'set:fast');
    for (let i = 0; i < p.word.length - 1; i++) {
      t += 40;
      e.input(1, p.word[i], t);
      const lettersLeft = p.word.length - (i + 1);
      const lean = e.view(0, t).tells.lean;
      if (lettersLeft > CONFIG.tells.revealLettersLeft) expect(lean).toBeNull();
      else expect(lean).toBe('fast');
    }
  });

  it('a slow setter shows the lean as soon as the word is locked', () => {
    let { e, t } = toAttack(5);
    const p = setPrompt(e, t, 'set:high');
    t += p.windowMs * 0.6; // dawdle, then lock: on pace for B at best
    e.input(1, p.word[0], t);
    expect(e.view(0, t).tells.lean).toBe('high');
  });

  it('a C pass pulls the setter off the net, visibly', () => {
    const { e, t } = toAttack(6, 'C');
    expect(e.pass).toBe('C');
    expect(e.view(0, t).tells.setterOffNet).toBe(true);
  });

  it('a feint shows a false lean, is not graded, and costs spike window', () => {
    let { e, t } = toAttack(7);
    e.drainEvents();
    const f = setPrompt(e, t, 'feint');
    expect(f.word).toHaveLength(CONFIG.feint.len);
    t = typeKeys(e, 1, f.word, t, 40);
    const ev = e.drainEvents() as EngineEvent[];
    const feint = ev.find((x) => x.t === 'feint') as Extract<EngineEvent, { t: 'feint' }>;
    expect(feint).toBeTruthy();
    expect(ev.some((x) => x.t === 'grade')).toBe(false);
    expect(e.view(0, t).tells.lean).toBe(feint.lean);
    // The real sets are still live and the feint is gone.
    const targets = e.view(1, t).prompts.map((p) => p.target);
    expect(targets).not.toContain('feint');
    expect(targets).toContain('set:fast');
    // Set fast and check the hitter's window took the cut.
    t = typeKeys(e, 1, setPrompt(e, t, 'set:fast').word, t, 40);
    const set = e.set!;
    while (e.phase === 'flight') e.update((t += 10));
    expect(e.phase).toBe('spike');
    const spike = e.view(1, t).prompts[0];
    const full = CONFIG.spike.windowBySetGrade[set.grade];
    expect(spike.windowMs).toBeCloseTo(full * (1 - CONFIG.feint.spikeWindowCost));
  });

  it('tendencies count each side’s sets within the set', () => {
    let { e, t } = toAttack(8);
    t = typeKeys(e, 1, setPrompt(e, t, 'set:high').word, t, 40);
    expect(e.tendencies[1].high).toBe(1);
    expect(e.tendencies[0].high).toBe(0);
  });
});
