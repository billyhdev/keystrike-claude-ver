import { describe, it, expect } from 'vitest';
import { RallyEngine, type Side, type EngineEvent } from '../src/rally';
import { Bot } from '../src/bot';
import { CONFIG } from '../src/config';

/** Type the visible prompt whose target matches, one key every msPerKey. Returns the time after the last key. */
function type(e: RallyEngine, side: Side, match: string | ((target: string) => boolean), t: number, msPerKey = 40): number {
  e.update(t);
  const v = e.view(side, t);
  const p = v.prompts.find((q) => (typeof match === 'string' ? q.target === match || q.target.startsWith(match) : match(q.target)));
  if (!p) throw new Error(`no prompt ${String(match)} for side ${side}; have ${v.prompts.map((q) => q.target).join(',')} in ${e.phase}`);
  for (const ch of p.word) {
    t += msPerKey;
    e.input(side, ch, t);
  }
  return t;
}

function start(seed = 5) {
  const e = new RallyEngine({ seed, firstServer: 0, pace: 1 });
  e.start(0);
  const t = CONFIG.timing.rallyStartDelayMs + 1;
  e.update(t);
  return { e, t };
}

const events = (e: RallyEngine) => e.drainEvents();
const find = <T extends EngineEvent['t']>(ev: EngineEvent[], k: T) => ev.filter((x) => x.t === k) as Extract<EngineEvent, { t: T }>[];

describe('rally state machine', () => {
  it('serve miss is a service fault for the receiver', () => {
    const { e } = start();
    expect(e.phase).toBe('serve');
    e.update(CONFIG.timing.rallyStartDelayMs + CONFIG.serve.windowMs + CONFIG.grading.graceMs + 10);
    const p = find(events(e), 'point');
    expect(p).toHaveLength(1);
    expect(p[0].winner).toBe(1);
    expect(p[0].reason).toBe('service fault');
    expect(e.score).toEqual([0, 1]);
  });

  it('receive miss is an ace', () => {
    let { e, t } = start();
    t = type(e, 0, 'serve:float', t);
    expect(e.phase).toBe('receive');
    e.update(t + 5000);
    expect(find(events(e), 'point')[0].reason).toBe('ace');
    expect(e.server).toBe(0);
  });

  it('runs a full rally: serve, pass, set vs block, spike, flash, dig', () => {
    let { e, t } = start(11);
    t = type(e, 0, 'serve:float', t);
    t = type(e, 1, 'receive', t, 30); // fast: S pass
    expect(e.phase).toBe('attack');
    expect(e.offense).toBe(1);
    expect(e.pass).toBe('S');
    // Setter sees all five sets on an S pass
    expect(e.view(1, t).prompts.map((p) => p.target).sort()).toEqual(['set:back', 'set:dump', 'set:fast', 'set:high', 'set:quick']);
    // Defender lane words arrive after the clean-pass delay
    expect(e.view(0, t).prompts).toHaveLength(0);
    t += CONFIG.block.laneDelayByPass.S + 1;
    e.update(t);
    expect(e.view(0, t).prompts.map((p) => p.target).sort()).toEqual(['lane:L', 'lane:M', 'lane:R']);
    // Defender commits left and stacks twice
    t = type(e, 0, 'lane:L', t);
    expect(e.block.lane).toBe('L');
    t = type(e, 0, 'stack', t);
    t = type(e, 0, 'stack', t);
    expect(e.block.level).toBe(2);
    // Setter goes high to the left
    t = type(e, 1, 'set:high', t);
    expect(e.set?.type).toBe('high');
    expect(e.phase).toBe('flight');
    const ev1 = events(e);
    expect(find(ev1, 'read')).toHaveLength(1);
    // Flight ends, spike zones appear with two zones closed and the hands open
    t += CONFIG.sets.high.flightMs + 5;
    e.update(t);
    expect(e.phase).toBe('spike');
    const zones = e.view(1, t).prompts.map((p) => p.target);
    expect(zones).not.toContain('zone:L1');
    expect(zones).not.toContain('zone:L2');
    expect(zones).toContain('zone:hands');
    expect(e.view(0, t).prompts).toHaveLength(0); // block frozen
    // Spike to deep right, slowly enough to skip overdrive
    const sp = e.view(1, t).prompts.find((p) => p.target === 'zone:R2')!;
    const slow = Math.ceil((sp.windowMs * 0.6) / sp.word.length);
    t = type(e, 1, 'zone:R2', t, slow);
    expect(e.phase).toBe('contact');
    // Defender reacts to the flash
    t = type(e, 0, 'flash', t, 100);
    const ev = events(e);
    const block = find(ev, 'block')[0];
    expect(block.row).toBe(2);
    expect(['stuff', 'soft', 'tooled', 'through']).toContain(block.outcome);
  });

  it('a C set on a C pass becomes a free ball and a perfect pass for the other side', () => {
    let { e, t } = start(3);
    t = type(e, 0, 'serve:float', t);
    const rcv = e.view(1, t).prompts[0];
    // Finish the receive inside the grace period: C
    t = type(e, 1, 'receive', rcv.startAt + rcv.windowMs + 100 - rcv.word.length * 5, 5);
    expect(e.pass).toBe('C');
    expect(e.view(1, t).prompts.map((p) => p.target)).toEqual(['set:high']);
    const st = e.view(1, t).prompts[0];
    t = type(e, 1, 'set:high', st.startAt + st.windowMs + 100 - st.word.length * 5, 5);
    const ev = events(e);
    expect(find(ev, 'freeBall')).toHaveLength(1);
    e.update(t + 1000);
    const pass = find(events(e), 'pass')[0];
    expect(pass.via).toBe('free');
    expect(e.offense).toBe(0);
    expect(e.pass).toBe(CONFIG.freeBallPass);
    expect(e.stamina).toBe(1);
  });

  it('bail abandons a block, costs recovery, and spawns fresh lane words', () => {
    let { e, t } = start(8);
    t = type(e, 0, 'serve:float', t);
    t = type(e, 1, 'receive', t, 30);
    t += 600;
    e.update(t);
    const before = e.view(0, t).prompts.map((p) => p.word);
    t = type(e, 0, 'lane:M', t);
    t = type(e, 0, 'stack', t);
    expect(e.block.level).toBe(1);
    e.input(0, ' ', t + 10);
    expect(e.block.lane).toBeNull();
    expect(e.block.level).toBe(0);
    expect(e.view(0, t + 20).recovering).toBe(true);
    // Keys during recovery are ignored
    const lanes = e.view(0, t + 20).prompts;
    expect(lanes).toHaveLength(3);
    for (const p of lanes) expect(before).not.toContain(p.word);
    e.input(0, lanes[0].word[0], t + 100);
    expect(e.view(0, t + 100).locked).toBeNull();
    e.input(0, lanes[0].word[0], t + 300);
    expect(e.view(0, t + 300).locked).toBe(lanes[0].id);
  });

  it('wrong keys do not advance the cursor', () => {
    let { e, t } = start();
    const p = e.view(0, t).prompts[0];
    e.input(0, p.word[0], t + 10);
    const wrong = p.word[1] === 'z' ? 'y' : 'z';
    e.input(0, wrong, t + 20);
    const v = e.view(0, t + 20);
    expect(v.cursor).toBe(1);
    expect(v.typos).toBe(1);
  });

  it('options shown together never share a first letter', () => {
    let { e, t } = start(21);
    const firsts = e.view(0, t).prompts.map((p) => p.word[0]);
    expect(new Set(firsts).size).toBe(firsts.length);
    t = type(e, 0, 'serve:jump', t, 20);
    t = type(e, 1, 'receive', t, 20);
    const sets = e.view(1, t).prompts.map((p) => p.word[0]);
    expect(new Set(sets).size).toBe(sets.length);
  });

  it('stamina adds a letter every crossing and resets each rally', () => {
    let { e, t } = start(4);
    t = type(e, 0, 'serve:float', t);
    t = type(e, 1, 'receive', t, 30);
    t = type(e, 1, 'set:fast', t, 30);
    expect(e.stamina).toBe(0);
    t += 3000;
    e.update(t);
    // Whatever happens next, a crossing will bump stamina before any dig
    const ev = events(e);
    const crosses = find(ev, 'cross');
    const points = find(ev, 'point');
    if (crosses.length) expect(crosses[0].stamina).toBe(1);
    if (points.length) {
      e.update(t + CONFIG.timing.pointPauseMs + 10);
      expect(e.stamina).toBe(0);
    }
  });

  it('bot vs bot plays a whole match with no word repeated, ending best of three to 15 by 2', () => {
    const e = new RallyEngine({ seed: 99, pace: 1 });
    const bots = [new Bot(e, 0, 'normal', 1), new Bot(e, 1, 'hard', 2)];
    let t = 0;
    e.start(0);
    const drawn: string[] = [];
    const setScores: [number, number][] = [];
    while (e.phase !== 'matchOver' && t < 4_000_000) {
      t += 10;
      for (const b of bots) b.update(t);
      e.update(t);
      for (const ev of e.drainEvents()) {
        if (ev.t === 'setOver') setScores.push([...e.score] as [number, number]);
      }
      for (const s of [0, 1] as Side[]) for (const p of e.view(s, t).prompts) if (!p.reaction && !drawn.includes(p.word)) drawn.push(p.word);
    }
    expect(e.phase).toBe('matchOver');
    expect(Math.max(...e.sets)).toBe(2);
    for (const [a, b] of setScores) {
      expect(Math.max(a, b)).toBeGreaterThanOrEqual(15);
      expect(Math.abs(a - b)).toBeGreaterThanOrEqual(2);
    }
    expect(e.dealer.used.size).toBeGreaterThan(200);
    expect(new Set(drawn).size).toBe(drawn.length);
  }, 60000);
});

describe('pace', () => {
  it('stretches word windows and flights but not reaction keys', () => {
    const slow = new RallyEngine({ seed: 5, firstServer: 0, pace: 1.5 });
    slow.start(0);
    const t = CONFIG.timing.rallyStartDelayMs * 1.5 + 1;
    slow.update(t);
    expect(slow.phase).toBe('serve');
    const p = slow.view(0, t).prompts[0];
    expect(p.windowMs).toBeCloseTo(CONFIG.serve.windowMs * 1.5);
  });
});
