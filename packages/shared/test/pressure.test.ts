import { describe, it, expect } from 'vitest';
import { receiveDials, setOptions, laneDials, spikeDials, digDials, flightMs, stackLen } from '../src/pressure';
import { CONFIG } from '../src/config';

const lo = (a: number) => a;

describe('pressure', () => {
  it('serve type and grade shape the receive', () => {
    const fB = receiveDials('float', 'B', 0);
    const jS = receiveDials('jump', 'S', 0);
    expect(jS.windowMs).toBeLessThan(fB.windowMs);
    expect(fB.drift).toBeGreaterThan(0);
    expect(jS.drift).toBe(0);
    expect(jS.len).toBe(fB.len + 2);
  });
  it('pass quality limits the sets', () => {
    expect(setOptions('C', 0, 0, lo).map((o) => o.type)).toEqual(['high']);
    expect(setOptions('B', 0, 0, lo).map((o) => o.type).sort()).toEqual(['back', 'fast', 'high']);
    expect(setOptions('A', 0, 0, lo)).toHaveLength(5);
    expect(setOptions('S', 0, 0, lo)).toHaveLength(5);
  });
  it('stamina adds one letter to every option and keeps their order', () => {
    const a = setOptions('A', 0, 0, lo);
    const b = setOptions('A', 1, 0, lo);
    a.forEach((o, i) => expect(b[i].len).toBe(o.len + 1));
    const high = b.find((o) => o.type === 'high')!;
    expect(b.every((o) => o.len >= high.len)).toBe(true);
    expect(laneDials('B', 2).len).toBe(CONFIG.block.laneLen + 2);
    expect(stackLen(1)).toBe(CONFIG.block.stackLen + 1);
  });
  it('a clean pass delays lane words, a poor pass gives more stack time', () => {
    expect(laneDials('S', 0).delayMs).toBe(0); // block words open the moment their setter has the ball
    expect(flightMs('high', 'C')).toBeGreaterThan(flightMs('high', 'A'));
    expect(flightMs('quick', 'A')).toBeLessThan(flightMs('fast', 'A'));
    expect(flightMs('fast', 'A')).toBeLessThan(flightMs('high', 'A'));
  });
  it('block stacks lengthen the spike and close zones; a wrong commit shortens it', () => {
    const base = { setGrade: 'A' as const, hitterLane: 'L' as const, abandoned: false, stamina: 0, tier: 0 };
    const none = spikeDials({ ...base, blockLane: null, blockLevel: 0 });
    const two = spikeDials({ ...base, blockLane: 'L', blockLevel: 2 });
    const wrong = spikeDials({ ...base, blockLane: 'R', blockLevel: 3 });
    expect(two.len).toBe(none.len + 2);
    expect(two.closedZones).toEqual(['L1', 'L2']);
    expect(two.handsOpen).toBe(true);
    expect(wrong.len).toBe(none.len - 1);
    expect(wrong.closedZones).toEqual([]);
    expect(spikeDials({ ...base, blockLane: null, blockLevel: 0, abandoned: true }).windowMs).toBeGreaterThan(none.windowMs);
    expect(spikeDials({ ...base, setGrade: 'C', blockLane: null, blockLevel: 0 }).windowMs).toBeLessThan(none.windowMs);
  });
  it('spike power and touches shape the dig', () => {
    const b = { overdrive: false, tip: false, stamina: 0, tier: 0 };
    const sThrough = digDials({ ...b, spikeGrade: 'S', outcome: 'through' });
    const bThrough = digDials({ ...b, spikeGrade: 'B', outcome: 'through' });
    const sSoft = digDials({ ...b, spikeGrade: 'S', outcome: 'soft' });
    const od = digDials({ ...b, spikeGrade: 'S', outcome: 'through', overdrive: true });
    const tip = digDials({ ...b, spikeGrade: 'A', outcome: 'through', tip: true });
    expect(sThrough.len).toBeGreaterThan(bThrough.len);
    expect(sThrough.windowMs).toBeLessThan(bThrough.windowMs);
    expect(sSoft.len).toBeLessThan(sThrough.len);
    expect(sSoft.windowMs).toBeGreaterThan(sThrough.windowMs);
    expect(od.len).toBe(sThrough.len + 1);
    expect(od.drift).toBeGreaterThan(0);
    expect(tip.lateMs).toBeGreaterThan(0);
  });
});
