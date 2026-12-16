// Headless bot-vs-bot matches for balance checks: npm run sim -- [matches] [levelA] [levelB]
import { RallyEngine, Bot, type BotLevel, type EngineEvent } from '../packages/shared/src/index';

const n = Number(process.argv[2] ?? 5);
const la = (process.argv[3] ?? 'normal') as BotLevel;
const lb = (process.argv[4] ?? 'normal') as BotLevel;
const tally: Record<string, number> = {};
const outcomes: Record<string, number> = {};
const grades: Record<string, number> = {};
let rallies = 0, touches = 0, wins = [0, 0], words = 0, maxStamina = 0, totalMs = 0;
for (let m = 0; m < n; m++) {
  const e = new RallyEngine({ seed: 1000 + m });
  const bots = [new Bot(e, 0, la, 11 + m), new Bot(e, 1, lb, 77 + m)];
  let t = 0;
  e.start(t);
  while (e.phase !== 'matchOver' && t < 3_600_000) {
    t += 8;
    for (const b of bots) b.update(t);
    e.update(t);
    for (const ev of e.drainEvents() as EngineEvent[]) {
      if (ev.t === 'point') (tally[ev.reason] = (tally[ev.reason] ?? 0) + 1), rallies++;
      if (ev.t === 'block') outcomes[`${ev.row}:${ev.outcome}`] = (outcomes[`${ev.row}:${ev.outcome}`] ?? 0) + 1;
      if (ev.t === 'grade') grades[`${ev.kind}:${ev.grade}`] = (grades[`${ev.kind}:${ev.grade}`] ?? 0) + 1;
      if (ev.t === 'spike') touches++;
      if (ev.t === 'cross') maxStamina = Math.max(maxStamina, ev.stamina);
    }
  }
  if (e.winner !== null) wins[e.winner]++;
  words += e.dealer.used.size;
  totalMs += t;
  if (e.dealer.used.size !== new Set(e.dealer.used).size) throw new Error('repeat');
}
console.log({ matches: n, wins, rallies, attacksPerRally: +(touches / rallies).toFixed(2), wordsPerMatch: Math.round(words / n), minutesPerMatch: +(totalMs / n / 60000).toFixed(1), maxStamina });
console.log('point reasons', tally);
console.log('block outcomes', outcomes);
console.log('grades', grades);
