import { describe, it, expect } from 'vitest';
import { WordDealer } from '../src/words';
import { mulberry32 } from '../src/rng';

describe('word dealer', () => {
  it('never repeats a word across a long match', () => {
    const d = new WordDealer();
    const rng = mulberry32(42);
    const seen = new Set<string>();
    for (let i = 0; i < 8000; i++) {
      const w = d.draw(2 + (i % 9), rng);
      expect(seen.has(w)).toBe(false);
      seen.add(w);
    }
  });
  it('runs the two-letter pool far past the real words without repeating', () => {
    const d = new WordDealer();
    const rng = mulberry32(7);
    const seen = new Set<string>();
    for (let i = 0; i < 700; i++) {
      const w = d.draw(2, rng);
      expect(seen.has(w)).toBe(false);
      seen.add(w);
    }
  });
  it('words shown together never share a first letter', () => {
    const d = new WordDealer();
    const rng = mulberry32(3);
    for (let r = 0; r < 200; r++) {
      const firsts: string[] = [];
      for (let i = 0; i < 7; i++) {
        const w = d.draw(5, rng, { avoidFirst: firsts });
        expect(firsts).not.toContain(w[0]);
        firsts.push(w[0]);
      }
    }
  });
  it('honours the rare-letter requirement and lengths', () => {
    const d = new WordDealer();
    const rng = mulberry32(9);
    for (let i = 0; i < 300; i++) {
      const w = d.draw(6, rng, { requireOneOf: 'jqxzkv' });
      expect(/[jqxzkv]/.test(w)).toBe(true);
      expect(w.length).toBe(6);
    }
  });
});
