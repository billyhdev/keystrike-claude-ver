import { WORDS_BY_LENGTH } from './wordlist';
import type { Rng } from './rng';

export interface DrawOptions {
  /** First letters already on screen for this player; the new word must avoid them. */
  avoidFirst?: Iterable<string>;
  /** Require at least one of these letters (the back set's rare letter). */
  requireOneOf?: string;
}

const CONSONANTS = 'bdfghklmnprstvwyz';
const VOWELS = 'aeiou';

/**
 * Deals prompt words for a whole match. Every word drawn is retired for both players,
 * so no word appears twice in a match.
 */
export class WordDealer {
  private pools = new Map<number, string[]>();
  readonly used = new Set<string>();

  constructor(source: Record<number, string> = WORDS_BY_LENGTH) {
    for (const [len, list] of Object.entries(source)) this.pools.set(Number(len), list.split(' ').filter(Boolean));
    // Two-letter real words are scarce, so top the pool up with shout syllables, then any letter pair.
    const two = this.pools.get(2) ?? [];
    const extra: string[] = [];
    for (const c of CONSONANTS) for (const v of VOWELS) extra.push(c + v);
    for (const v of VOWELS) for (const c of CONSONANTS) extra.push(v + c);
    const seen = new Set(two);
    this.pools.set(2, [...two, ...extra.filter((w) => !seen.has(w) && (seen.add(w), true))]);
    const pairs: string[] = [];
    for (let a = 97; a < 123; a++) for (let b = 97; b < 123; b++) {
      const w = String.fromCharCode(a, b);
      if (!seen.has(w)) pairs.push(w);
    }
    this.pools.set(-2, pairs); // last-resort pool for length 2
  }

  remaining(len: number) {
    return this.pools.get(len)?.length ?? 0;
  }

  /** Draw a fresh word of the given length (falling back to nearby lengths if a pool runs dry). */
  draw(len: number, rng: Rng, opts: DrawOptions = {}): string {
    len = Math.max(2, Math.min(10, Math.round(len)));
    const avoid = new Set(opts.avoidFirst ?? []);
    const order = [len];
    for (let d = 1; d <= 8; d++) order.push(len + d, len - d);
    if (len === 2) order.splice(1, 0, -2);
    for (const l of order) {
      const pool = this.pools.get(l);
      if (!pool || pool.length === 0) continue;
      const start = Math.floor(rng() * pool.length);
      for (let i = 0; i < pool.length; i++) {
        const idx = (start + i) % pool.length;
        const w = pool[idx];
        if (avoid.has(w[0])) continue;
        if (opts.requireOneOf && ![...w].some((ch) => opts.requireOneOf!.includes(ch))) continue;
        pool[idx] = pool[pool.length - 1];
        pool.pop();
        this.used.add(w);
        return w;
      }
    }
    // Should never happen with the shipped pool; generate something unique rather than crash.
    let w = '';
    do {
      w = '';
      for (let i = 0; i < len; i++) w += String.fromCharCode(97 + Math.floor(rng() * 26));
    } while (this.used.has(w) || avoid.has(w[0]));
    this.used.add(w);
    return w;
  }

  /** A single reaction letter that avoids the given first letters (not retired: letters are not words). */
  letter(rng: Rng, avoid: Iterable<string> = []): string {
    const a = new Set(avoid);
    const letters = 'abcdefghijklmnopqrstuvwxyz'.split('').filter((c) => !a.has(c));
    return letters[Math.floor(rng() * letters.length)];
  }
}
