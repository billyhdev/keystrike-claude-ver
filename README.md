# KEYSTRIKE

A 1v1 browser volleyball game where every touch is a typing duel. This is **milestone 1: the grey-box rally** — one player against a bot, simple shapes, the full rally state machine, word rules, grading and pressure.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (grading, odds, pressure, words, state machine)
npm run sim -- 10 normal hard   # headless bot-vs-bot matches with balance stats
npm run build      # static build in packages/client/dist
```

A physical keyboard is required. **Enter** starts, letters type, **Space** bails (cancels the current word or block commit, 250 ms recovery, fresh words), **Enter** during overdrive banks the spike, **Esc** pauses, **Tab** shows or hides the labels under each word (a learning aid; the design keeps words unlabelled). The menu has a pace setting: standard is 1.4× the design doc's timings, tournament is the doc's speed.

## Layout

```
packages/shared   rules used by client now and by the server in milestone 4
  src/config.ts     every tuning number (see TUNING.md)
  src/rally.ts      the rally state machine (RallyEngine): pure, time-driven, per-side views
  src/pressure.ts   how each action sets the dials of the opponent's next one
  src/grading.ts    S/A/B/C/MISS for words and reaction keys
  src/odds.ts       block odds, shifts, clamp, roll
  src/words.ts      WordDealer: no word twice per match, no shared first letters on screen
  src/wordlist.ts   generated from SCOWL size 35 by scripts/gen-words.mjs
  src/bot.ts        bot that only uses view() + input(), like a remote player would
  test/             vitest suites
packages/client   Vite + Three.js grey-box (scene.ts, main.ts)
scripts/sim.ts    bot-vs-bot balance runs
```

## What milestone 1 covers

- Serve (float or jump), receive, set against block at the same time, commit / stack / bail, spike to open zones (or the block's hands), optional overdrive, contact flash, seeded block roll, cover after a stuff, dig, transition, free ball on a C set from a C pass.
- Grading, pass quality limiting sets, stamina (+1 letter per net crossing, reset per rally), per-rally tier, Flow gauge, rally scoring, best of three to 15 by 2.
- Every pressure dial in the design doc (window, length, drift, late reveal).
- Words are only ever shown to their own player; the engine exposes per-side views so the server can keep it that way.

## Interpretations made (easy to change)

- **Block freezes at the hitter's take-off**, not at contact. Stacking through the spike window as well would give 3+ extra stacks on every set and flatten the set-type trade-off.
- **Uncommitted at contact = the "wrong lane" row** (one blocker reaching). Committed in the right lane with no stacks = level 0.
- **Overdrive** is offered when the spike word is finished in under 50% of its window. Start typing within 700 ms or it banks; Enter or Space banks at once.
- **Dump** is the attack itself: no stack time, the defender gets the contact flash, and the dig word is short and appears late.
- **Two-letter lane words** run out of real words fast, so the pool tops up with made-up shout syllables (ka, zu, ...) then letter pairs. Still never repeated in a match.
- **Setter tells, feints and the tendency chart** are milestone 3. The HUD already shows a plain bot set count line for tuning.

## Not yet

Time dilation, camera director, cel shading, impact frames (milestone 2); tells and feints (3); server, rooms and latency compensation (4); characters and specials (5).
