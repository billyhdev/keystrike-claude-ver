import { describe, it, expect } from 'vitest';
import { blockOdds, clampOdds, rollOutcome } from '../src/odds';
import { CONFIG, type Grade, type BlockRow } from '../src/config';

const sum = (o: number[]) => o.reduce((a, b) => a + b, 0);

describe('block odds', () => {
  it('base rows match the design table', () => {
    expect(blockOdds({ row: 2, spikeGrade: 'B', flashGrade: 'B', aimAtHands: false, overdrive: false })).toEqual([22, 30, 10, 38]);
    expect(blockOdds({ row: 'wrong', spikeGrade: 'B', flashGrade: null, aimAtHands: false, overdrive: false })).toEqual([2, 8, 5, 85]);
  });
  it('spike grade and flash shift stuff against through', () => {
    const o = blockOdds({ row: 1, spikeGrade: 'S', flashGrade: 'A', aimAtHands: false, overdrive: false });
    expect(o[0]).toBeCloseTo(12 - 8 + 4);
    expect(o[3]).toBeCloseTo(55 + 8 - 4);
  });
  it('aiming at the hands doubles tooled and halves through', () => {
    const o = blockOdds({ row: 0, spikeGrade: 'B', flashGrade: 'B', aimAtHands: true, overdrive: false });
    expect(o[2]).toBeCloseTo(20);
    expect(o[3]).toBeCloseTo(35);
    expect(o[0]).toBeCloseTo(100 - 15 - 20 - 35);
  });
  it('always clamps: sums to 100, nothing under 2, stuff at most 60', () => {
    const grades: (Grade | null)[] = ['S', 'A', 'B', 'C', 'MISS', null];
    for (const row of ['wrong', 0, 1, 2, 3] as BlockRow[])
      for (const sg of grades.slice(0, 4) as Grade[])
        for (const fg of grades)
          for (const hands of [false, true])
            for (const od of [false, true]) {
              const o = blockOdds({ row, spikeGrade: sg, flashGrade: fg, aimAtHands: hands, overdrive: od });
              expect(sum(o)).toBeCloseTo(100, 6);
              for (const x of o) expect(x).toBeGreaterThanOrEqual(CONFIG.oddsMin - 1e-9);
              expect(o[0]).toBeLessThanOrEqual(CONFIG.stuffMax + 1e-9);
            }
    const c = clampOdds([90, 5, 3, 2]);
    expect(c[0]).toBeCloseTo(60);
    expect(sum(c)).toBeCloseTo(100);
  });
  it('rolls outcomes by cumulative odds', () => {
    expect(rollOutcome([10, 20, 30, 40], 0.05)).toBe('stuff');
    expect(rollOutcome([10, 20, 30, 40], 0.25)).toBe('soft');
    expect(rollOutcome([10, 20, 30, 40], 0.55)).toBe('tooled');
    expect(rollOutcome([10, 20, 30, 40], 0.99)).toBe('through');
  });
});
