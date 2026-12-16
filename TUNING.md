# Tuning values (milestone 1)

All of these live in `packages/shared/src/config.ts`. Times in ms. Lengths are starting lengths before stamina.

| What | Key | Default | Notes |
| --- | --- | --- | --- |
| Pace | `timing.pace`, `paceOptions` | 1.4; relaxed 1.7, standard 1.4, tournament 1.0 | stretches word windows, flights and pauses; reaction grades stay in real ms. Picked in the menu |
| Grade S / A | `grading.sFraction`, `aFraction`, `aMaxTypos` | 0.5, 0.75, 1 | fraction of window used |
| Grace for C | `grading.graceMs` | 300 | |
| Reaction grades | `grading.reactionMs` | S 180, A 260, B 350, C 450 | flash and cover |
| Bail recovery | `timing.bailRecoveryMs` | 250 | |
| Stamina cap | `timing.staminaCap` | 6 | max letters added in a long rally |
| Rally tier | `timing.tierOffsets` | [0,0,0,1] | one picked per rally, shared |
| Serve | `serve.windowMs`, `float.len`, `jump.len` | 4200, 4, 8 | |
| Receive | `receive.baseLen`, `windowMs`, `jumpWindowFactor`, `floatDrift` | 5, 2400, 0.8, 0.5 | `serveGradeLetters` S+2 A+1 |
| Set words | `sets.<type>.len` / `windowMs` | high 2-3/2400, fast 5-6/2400, back 5-6/2400 (rare letter), quick 7-8/2000, dump 3-4/1800 | |
| Stack time | `sets.<type>.flightMs` | high 2600, fast/back 1250, quick 450, dump 0 | plus `block.flightBonusByPass` B+300, C+600 |
| Lane words | `block.laneLen`, `laneDelayByPass` | 2; S 450, A 300 | clean pass delays the defender |
| Stack words | `block.stackLen` | 3 | |
| Spike window | `spike.windowBySetGrade` | S 3000, A 2700, B 2300, C 1900 | |
| Spike length | `spike.baseLen`, `lettersPerStack`, `wrongCommitLetters` | 5, +1, -1 | |
| Abandoned block | `spike.abandonBonusMs`, `abandonRecentMs` | 500, 700 | |
| Overdrive | `overdrive.offerBelowFraction`, `len`, `startWithinMs`, `windowMs` | 0.5, 4, 700, 1500 | |
| Flash / cover window | `flash.windowMs`, `cover.windowMs` | 450, 350 | |
| Dig | `dig.baseLen`, `windowMs` | 4, 1900 | |
| Dig pressure | `dig.spikeGradeLetters`, `placementWindowCut` | S +2/-500, A +1/-250 | |
| Soft touch dig | `dig.softTouchLetters`, `softTouchWindowBonus` | -2, +800 | |
| Overdrive dig | `dig.overdriveLetters`, `overdriveDrift` | +1, 0.6 | |
| Tip (dump) dig | `dig.tipLen`, `tipLateMs` | 3, 450 | |
| Block odds | `blockOdds`, `spikeGradeShift`, `flashShift`, `overdriveShift`, `oddsMin`, `stuffMax` | design doc table | |
| Zones closed per stack | `zoneCloseOrder` | L: L1,L2,M1 … | |
| Flow | `flow.perS`, `perRead`, `perMiss` | 12, 15, 15 | |
| Bot | `bot.easy/normal/hard` | cps 3.2 / 4.6 / 6.5 | also typo rate, reaction, early-commit and read chance |

## First balance read (bot vs bot, normal, 6 matches)

About 66 rallies and 35 minutes per match, 3.2 attacks per rally. Points: kills 45%, tooled 39%, hitting errors 14%, almost no aces. Things to watch in human play-tests:

- Matches run long. Shorter dig windows or a lower `pointsPerSet` for tests will help.
- Tooled is a big share of points because it is a flat 10% on every attack that reaches the net.
- Aces are rare; jump serves may want a shorter `jumpWindowFactor`.

## Feel (milestone 2, in `packages/client/src`)

| What | Where | Default |
| --- | --- | --- |
| Character frame rate | `scene.ts` `CHAR_FPS` | 12 |
| Hit-stop at spike | `main.ts` `hitStop` on `spike` | S 150 ms, A 90, else 40; then 260 ms slow-mo from 0.35x |
| Hang at the peak | `main.ts` on `takeoff` | 520 ms easing from 0.45x |
| Camera spring | `director.ts` `update` | critically damped: position k 45, look k 60; whip k 220 |
| Camera tilt and variety | `director.ts` `tiltScale`, `variety` | 0.45 of each shot's tilt; signature shot per moment (F3 for shuffled decks) |
| Shake | `main.ts` `director.shake` | typo 0.015, stuff 0.08, overdrive 0.06 |
| Word safe frame | `director.ts` `fit` | |x| < 0.82, -0.78 < y < 0.62 in NDC, words at least 0.2 x 0.12 apart |
| Bloom | `scene.ts` | 0.3 base, up to 0.85 looking up, threshold 0.92 |
| Replay length | `main.ts` `REPLAY_MS` | 1000 |

## Look and camera (from reference clips)

| Knob | Where | Value |
|---|---|---|
| Camera sideline | `director.ts` `SIDELINE` | +x, every shot stays on one side |
| Set signature shot | `director.ts` `sweep` | floor-level start, 22° tilt, rises over 1.1 s |
| Block/read signature shot | `director.ts` `lowBlock` | 5.4 m behind blockers, 2.6 m off-centre, 1.35 m high |
| Kits | `scene.ts` `KIT` | you white with navy shorts, bot red with black shorts |
| Floor / court colour | `scene.ts` | `0xb0621f` / `0xe0952f`, clearcoat |
| Ceiling lamps | `scene.ts` | 6 rows × 26, radius 0.08, brightness ×3.2 |
| Crowd | `scene.ts` `addCrowd` | 700, seven dim mixed tones |
| Your set view | `director.ts` `SET_VIEW` | fixed per pass grade (S/A close, B mid, C wide), hard cut, never re-aimed |

## Reads (milestone 3)

| Knob | Where | Value |
|---|---|---|
| Setter hides the lean if on pace for | `CONFIG.tells.setCleanFraction` | 75% of window, ≤1 typo |
| Hitter stays square if on pace for | `CONFIG.tells.spikeCleanFraction` | 50% of window, no typos |
| Hidden tell shows with letters left | `CONFIG.tells.revealLettersLeft` | 1 |
| Feint length / must start inside / spike window cost | `CONFIG.feint` | 2 letters / 60% of shortest set window / 20% |
| Lane word delay after a pass | `CONFIG.block.laneDelayByPass` | 0 for every grade (your feedback) |
| Stuff cover reaction | `CONFIG.cover.windowMs` | 220 ms |
| Bot feint chance / tell-read chance | `CONFIG.bot.*.feint`, `.tellRead` | easy .05/.35, normal .15/.6, hard .25/.85 |
| Block camera | `director.ts` `BLOCK_VIEW` | 6.2 m back, 1.2 m off-centre, 2.15 m high, looking at their setter |

Bot-vs-bot (normal vs normal, 5 matches): about 32 min a match, 58 rallies. Points: stuff 46%, tooled 33%, kill 18%. Stuffs dominating is the first thing I'd tune: raise `cover.windowMs` or lower level-3 stuff in `blockOdds`.
