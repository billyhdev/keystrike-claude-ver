# KEYSTRIKE

A 1v1 browser volleyball game where every touch is a typing duel. Milestones 1 and 2 are in: the full rally against a bot, and the feel pass (cel shading, impact frames, camera director, hit-stop, replays).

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

## Milestone 2: feel pass

- **Cel shading** (`client/src/toon.ts`, `scene.ts`): two-tone toon materials with a hard shadow step, inverted-hull ink outlines (they thicken as the camera gets close), glossy clear-coat wood floor, bloom that flares when the camera looks up at the lights, flat silhouette crowd. Characters animate at 12 fps while the camera runs at full rate.
- **Impact frames** (`fx.ts`): jagged white and pale-blue bursts for two or three frames on hard contacts, gold sparks that hang, tick marks on soft contacts, a two-frame inverted flash on S grades, horizontal speed streaks on jump serves and spikes, ball squash at contact, stretch in flight and dry-brush hatching when fast.
- **Camera director** (`director.ts`): a shot for every moment (serve, receive, set, approach, attacker and defender spike views, dig, replay), each with four or more paths dealt from a shuffled deck, horizon tilted 10-20 degrees in action and level between rallies, one continuous under-damped move per touch with a slight overshoot, whip pan at contact. While you have words to type, the shot is re-aimed and pulled back until every word is on screen and none overlap; failing that it uses the tactical view. **F2** switches to the fixed camera.
- **Time dilation**: hit-stop and slow-mo at contact, a hang at the spiker's peak. Presentation only: the engine's windows are untouched, so timing stays fair (and server-safe).
- **Words**: angled to the camera and scaled by distance; an S grade slams the word onto the screen as a brush stroke.
- **Option previews** (`previews.ts`): every word shows what it does in its own colour: the ball's path and landing ring for serves, sets and spikes, the lane on the net for block commits and stacks, and zones closed by the block crossed out in red.
- **Replay**: one second from a fresh angle after each point.

Shared-skeleton GLB characters and ASSETS.md come with milestone 5.

## Milestone 3: reads

- **Tells, not words** (`shared/src/rally.ts` `tellsOf`, `view().tells`): each side sees only the other side's bodies. Server toss height (jump or float). Setter pulled off the net on a C pass. Setter lean: squared left for front sets, arched back for a back set, deep bend with high hands for a high ball, a hop with quick hands for a quick, one hand dropping for a dump. A setter on pace for S or A stays neutral until the last letter; a slow or sloppy one shows it on the first key. Hitter approach angle shows the target side and a slow arm shows a short ball; only S pace keeps the shoulders square. A test checks that the defender's view never carries the setter's words.
- **Feint**: a two-letter word beside the sets. Typing it shows a false lean, is not graded, and cuts the hitter's spike window by 20%. It must come early; if it runs out it is simply dropped.
- **Block**: commit, stack and bail as before. Lane words now open the moment their setter has the ball. The camera holds one fixed view behind your blockers, looking through see-through lane frames at their setter.
- **Tendency chart**: between rallies, each side's set choices this set.
- **Bot reads**: it guesses lanes from your habits this set, reads your setter's lean (and falls for feints), bails and moves when your lean changes, feints sometimes, and steers its sets away from your committed block.
- **Read aids**: small tags name what each body shows. **Tab** hides them along with the word labels.

## Not yet

Server, rooms and latency compensation (4); characters and specials (5).
