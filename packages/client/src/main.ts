import * as THREE from 'three';
import './style.css';
import {
  RallyEngine, Bot, CONFIG, other,
  type BotLevel, type EngineEvent, type Lane, type PromptView, type Side, type Grade, type SetType, type Tells,
} from '@keystrike/shared';
import { GreyScene, homePos, laneX, zonePos, zSign, type Role, type BodyTell } from './scene';
import { Fx } from './fx';
import { Director, type Subject } from './director';
import { Previews, OPTION_COLORS, cssColor, type Preview } from './previews';

const ME: Side = 0;
const BOT: Side = 1;

const $ = (id: string) => document.getElementById(id)!;
const scene = new GreyScene($('scene') as unknown as HTMLCanvasElement);
const wordsEl = $('words');
const hudEl = $('hud');
const menuEl = $('menu');
const appEl = $('app');
const fx = new Fx($('fx') as unknown as HTMLCanvasElement, appEl);
const director = new Director(scene);
const previews = new Previews(scene.scene);

let engine: RallyEngine | null = null;
let bot: Bot | null = null;
let level: BotLevel = 'normal';
let paceName = 'standard';
let showLabels = true;
let clock = 0; // game time in ms (stops while paused)
let paused = false;
let lastFrame = performance.now();
const popups: { el: HTMLElement; until: number }[] = [];
const wordEls = new Map<number, HTMLElement>();
let banner = '';
let bannerUntil = 0;
let lastBlock = '';
let lastShakeId = -1;
let lastSpikeZone = 'M2';
let lastLockedWord = '';

// Presentation time: runs with the game clock, but freezes for a hit-stop and slows at contact.
// The engine's windows are untouched, so timing stays fair; only what you see stretches.
let pnow = 0;
let freezeUntil = 0;
let slowUntil = 0;
let slowFrom = 0;
let slowTo = 1;
let speedUntil = 0;

function hitStop(freezeMs: number, slowMs = 260, slowScale = 0.35) {
  const now = performance.now();
  freezeUntil = Math.max(freezeUntil, now + freezeMs);
  slowFrom = freezeUntil;
  slowUntil = freezeUntil + slowMs;
  slowTo = slowScale;
}

function timeScale(now: number) {
  if (now < freezeUntil) return 0;
  if (now < slowUntil) return slowTo + (1 - slowTo) * ((now - slowFrom) / (slowUntil - slowFrom));
  return 1;
}

function speedLines(strength: number, ms: number, dir = 1) {
  fx.setSpeed(strength, dir);
  speedUntil = performance.now() + ms;
}

// Replay: the last moments before a point, replayed once from a fresh angle.
const history: { t: number; s: number[] }[] = [];
let replay: { start: number; frames: number[][]; final: number[]; land: THREE.Vector3 } | null = null;
const REPLAY_MS = 1000;

// Camera subjects
const facing = (side: Side) => new THREE.Vector3(0, 0, -zSign(side));
const bodyAt = (side: Side, role: Role) => scene.players[side][role].group.position.clone().add(new THREE.Vector3(0, 1.0, 0));
const courtMid = (side: Side) => new THREE.Vector3(0, 0.5, zSign(side) * 4.5);
const ballPos = () => scene.ball.position.clone();
const subj = (side: Side, role: Role, N: () => THREE.Vector3) => (): Subject => ({ S: bodyAt(side, role), f: facing(side), N: N() });
const hitterRole = (lane: Lane): Role => (lane === 'L' ? 'OH' : lane === 'M' ? 'MB' : 'OPP');

// ------------------------------------------------------------------ menu

function showMenu(title = 'KEYSTRIKE', sub = 'rally prototype · milestone 2') {
  menuEl.innerHTML = `
    <div class="menu-card">
      <h1>${title}</h1>
      <p class="sub">${sub}</p>
      <p>Bot level</p>
      <div class="levels">
        ${(['easy', 'normal', 'hard'] as BotLevel[]).map((l) => `<button data-l="${l}" class="${l === level ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <p>Pace</p>
      <div class="levels paces">
        ${Object.keys(CONFIG.timing.paceOptions).map((n) => `<button data-p="${n}" class="${n === paceName ? 'on' : ''}">${n}</button>`).join('')}
      </div>
      <p class="hint">Click here, then press <b>Enter</b> to play · <b>Tab</b> shows or hides word labels · <b>F2</b> fixed camera · <b>F3</b> varied shots · type the words · <b>Space</b> bails · <b>Esc</b> pauses</p>
      <details><summary>How a rally works</summary>
        <ol>
          <li><b>Serve</b>: short word floats, long word jump-serves.</li>
          <li><b>Receive / dig</b>: type the word before the ball lands. Faster and cleaner means a better pass.</li>
          <li><b>Set</b>: each word over a hitter is a different set. Better passes unlock faster sets.</li>
          <li><b>Block</b>: on defence, type a two-letter lane word to commit, then keep typing short words to stack the wall until the hitter jumps.</li>
          <li><b>Spike</b>: words sit on open zones of their court. Finish early to get an optional <i>overdrive</i> word (Enter to skip).</li>
          <li><b>Flash</b>: hit the single letter the instant it appears.</li>
        </ol>
        <p>Grades: S under 50% of the window and no typos, A under 75% and one typo, B in time, C in the 300 ms grace.</p>
      </details>
    </div>`;
  menuEl.style.display = 'flex';
  menuEl.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      const d = (b as HTMLElement).dataset;
      if (d.l) level = d.l as BotLevel;
      if (d.p) paceName = d.p;
      showMenu(title, sub);
    }),
  );
}

function startMatch() {
  menuEl.style.display = 'none';
  const seed = (Math.random() * 2 ** 32) >>> 0;
  engine = new RallyEngine({ seed, firstServer: ME, pace: CONFIG.timing.paceOptions[paceName] });
  bot = new Bot(engine, BOT, level, seed ^ 0x9e3779b9);
  clock = 0;
  engine.start(clock);
  pnow = 0;
  history.length = 0;
  replay = null;
  appEl.classList.remove('replay');
  lastBlock = '';
}

// ------------------------------------------------------------------ input

addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.key === 'F3') {
    ev.preventDefault();
    director.variety = !director.variety;
    say(director.variety ? 'Camera: varied shots' : 'Camera: steady shots', 800);
    return;
  }
  if (ev.key === 'F2') {
    ev.preventDefault();
    director.enabled = !director.enabled;
    say(director.enabled ? 'Camera: dynamic' : 'Camera: fixed', 800);
    return;
  }
  if (ev.key === 'Tab') {
    ev.preventDefault();
    showLabels = !showLabels;
    document.body.classList.toggle('no-labels', !showLabels);
    return;
  }
  if (!engine || engine.phase === 'matchOver') {
    if (ev.key === 'Enter') startMatch();
    return;
  }
  if (ev.key === 'Escape') {
    paused = !paused;
    if (paused) showMenu('Paused', 'Esc to resume · Enter to restart');
    else menuEl.style.display = 'none';
    return;
  }
  if (paused) {
    if (ev.key === 'Enter') {
      paused = false;
      startMatch();
    }
    return;
  }
  if (ev.key === ' ' || ev.key === 'Enter' || /^[a-zA-Z]$/.test(ev.key)) {
    ev.preventDefault();
    if (ev.repeat) return;
    engine.input(ME, ev.key, clock);
  }
});

// ------------------------------------------------------------------ anchors: where each word sits in the scene

/** A C pass pulls the setter off the net: a tell nobody can hide. */
const offNet: [boolean, boolean] = [false, false];
function setterPos(side: Side) {
  return offNet[side] ? new THREE.Vector3(laneX('R', side) * 0.15, 0, zSign(side) * 3.4) : homePos(side, 'S');
}

function anchorFor(p: PromptView, e: RallyEngine): THREE.Vector3 {
  const side = p.side;
  const [kind, arg] = p.target.split(':');
  const opp = other(side);
  switch (kind) {
    case 'serve': {
      const srv = scene.players[side].BR.group.position;
      // Pulled toward the net so the near-side serve words stay on screen.
      return new THREE.Vector3(srv.x * 0.6 + (arg === 'float' ? -1.6 : 1.6), 2.9, srv.z - zSign(side) * 1.4);
    }
    case 'receive': {
      const v = new THREE.Vector3(laneX(arg as Lane, side) * 0.8, 2.3, zSign(side) * 6.5);
      return v;
    }
    case 'feint':
      // Low and in front of the setter, clear of every set word.
      return setterPos(side).clone().setY(1.2).add(new THREE.Vector3(0.9, 0, zSign(side) * 1.9));
    case 'set': {
      const t = arg as SetType;
      const lane = CONFIG.setLane[t];
      const h: Record<SetType, number> = { high: 4.6, fast: 2.8, back: 3.6, quick: 3.2, dump: 2.4 };
      if (t === 'dump') return setterPos(side).clone().setY(h.dump).add(new THREE.Vector3(0, 0, zSign(side) * 0.2));
      return new THREE.Vector3(laneX(lane, side) * (t === 'back' ? 1.05 : 1), h[t], zSign(side) * (t === 'high' ? 3.2 : 2.2));
    }
    case 'lane':
      return new THREE.Vector3(laneX(arg as Lane, opp), 3.4, zSign(side) * 0.4);
    case 'stack':
      return scene.wallAnchor().setY(4.1);
    case 'zone':
      if (arg === 'hands') return scene.wallAnchor().setY(3.2);
      return zonePos(arg, side).setY(0.6);
    case 'overdrive':
      return new THREE.Vector3(laneX(e.set?.lane ?? 'L', side), 4.2, zSign(side) * 1.2);
    case 'flash':
      return new THREE.Vector3(laneX(e.set?.lane ?? 'L', opp), 3.0, zSign(side) * 0.3);
    case 'cover':
      return new THREE.Vector3(laneX(e.set?.lane ?? 'L', side), 1.6, zSign(side) * 1.6);
    case 'dig':
      return zonePos(arg, opp).setY(1.6);
  }
  return new THREE.Vector3(0, 2, 0);
}

// ------------------------------------------------------------------ words overlay

function renderWords(e: RallyEngine): THREE.Vector3[] {
  const v = e.view(ME, clock);
  const alive = new Set<number>();
  const anchors: THREE.Vector3[] = [];
  const pv: Preview[] = [];
  for (const p of v.prompts) {
    alive.add(p.id);
    let el = wordEls.get(p.id);
    if (!el) {
      el = document.createElement('div');
      el.className = `word kind-${p.kind}${p.reaction ? ' reaction' : ''}`;
      el.innerHTML = `<div class="letters"></div><div class="bar"><i></i><b class="m50"></b><b class="m75"></b></div><div class="tag">${labelFor(p)}</div>`;
      wordsEl.appendChild(el);
      wordEls.set(p.id, el);
    }
    const locked = v.locked === p.id;
    if (locked) lastLockedWord = p.word;
    const color = OPTION_COLORS[v.prompts.indexOf(p) % OPTION_COLORS.length];
    el.style.setProperty('--opt', cssColor(color));
    const prev = previewFor(p, e, color, locked ? 'locked' : v.locked !== null ? 'dim' : 'idle');
    if (prev) pv.push(prev);
    const typed = locked ? v.cursor : 0;
    const lettersEl = el.firstElementChild as HTMLElement;
    const key = `${typed}|${locked}|${v.locked}`;
    if (lettersEl.dataset.k !== key) {
      lettersEl.dataset.k = key;
      lettersEl.innerHTML = [...p.word]
        .map((ch, i) => `<span class="${i < typed ? 'lit' : i === typed && locked ? 'cur' : ''}" style="--i:${i}">${ch}</span>`)
        .join('');
    }
    el.classList.toggle('locked', locked);
    el.classList.toggle('dim', v.locked !== null && !locked);
    el.classList.toggle('drift', p.drift > 0);
    el.style.setProperty('--drift', String(p.drift));
    el.classList.toggle('recover', v.recovering);
    const anchor = anchorFor(p, e);
    anchors.push(anchor);
    const a = scene.project(anchor);
    // Large, angled to the camera, nearer words bigger.
    const sc = Math.max(0.7, Math.min(1.45, 12 / a.dist));
    const ry = (a.x / innerWidth - 0.5) * -24;
    const rx = (a.y / innerHeight - 0.5) * 14;
    el.style.display = a.visible ? '' : 'none';
    el.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -50%) perspective(700px) rotateY(${ry}deg) rotateX(${rx}deg) scale(${sc})`;
    const bar = el.querySelector('.bar') as HTMLElement;
    if (p.untimed) bar.style.display = 'none';
    else {
      const frac = Math.max(0, Math.min(1, p.remainingMs / p.windowMs));
      const fill = bar.firstElementChild as HTMLElement;
      fill.style.width = `${frac * 100}%`;
      fill.className = frac > 0.5 ? 's' : frac > 0.25 ? 'a' : frac > 0 ? 'b' : 'c';
    }
  }
  for (const [id, el] of wordEls) {
    if (!alive.has(id)) {
      el.remove();
      wordEls.delete(id);
    }
  }
  // Zones the block has closed are crossed out on their court while you spike.
  if (e.offense === ME && e.taskKind(ME) === 'spike') {
    const open = new Set(v.prompts.map((p) => p.target.split(':')[1]));
    for (const z of CONFIG.zones) if (!open.has(z)) pv.push({ key: `x${z}`, color: 0xff3b3b, cross: zonePos(z, ME), state: 'idle' });
  }
  previews.set(pv, pnow);
  return anchors;
}

/** What a word does, drawn in the scene. */
function previewFor(p: PromptView, e: RallyEngine, color: number, state: Preview['state']): Preview | null {
  const [kind, arg] = p.target.split(':');
  const me = p.side;
  const opp = other(me);
  const key = String(p.id);
  switch (kind) {
    case 'serve': {
      const to = arg === 'float' ? new THREE.Vector3(laneX('L', opp) * 0.6, 0.2, zSign(opp) * 6.8) : new THREE.Vector3(laneX('R', opp) * 0.6, 0.2, zSign(opp) * 5.2);
      return { key, color, state, path: { from: scene.ball.position.clone(), to, apex: arg === 'float' ? 3.0 : 1.2 }, ring: to };
    }
    case 'set': {
      const t = arg as SetType;
      const from = setterPos(me).clone().setY(2.6);
      if (t === 'dump') {
        const to = zonePos('R1', me).setY(0.2);
        return { key, color, state, path: { from, to, apex: 0.5 }, ring: to };
      }
      const lane = CONFIG.setLane[t];
      const to = new THREE.Vector3(laneX(lane, me), 3.0, zSign(me) * 0.5);
      const apex = { high: 4.2, fast: 1.2, back: 1.3, quick: 0.25, dump: 0 }[t];
      return { key, color, state, path: { from, to, apex }, ring: new THREE.Vector3(laneX(lane, me) * (t === 'back' ? 1.05 : 1), 0, zSign(me) * 1.6) };
    }
    case 'lane':
      return { key, color, state, column: new THREE.Vector3(laneX(arg as Lane, opp), 2.85, 0) };
    case 'stack':
      return e.block.lane ? { key, color, state, column: new THREE.Vector3(laneX(e.block.lane, opp), 2.85, 0) } : null;
    case 'zone': {
      const lane = e.set?.lane ?? 'L';
      const from = new THREE.Vector3(laneX(lane, me), 3.1, zSign(me) * 0.35);
      if (arg === 'hands') return { key, color, state, column: new THREE.Vector3(laneX(lane, me), 2.85, 0) };
      const to = zonePos(arg, me).setY(0.15);
      return { key, color, state, path: { from, to, apex: 0.05 }, ring: to };
    }
    case 'receive':
      return { key, color, state, ring: new THREE.Vector3(laneX(arg as Lane, me) * 0.8, 0, zSign(me) * 6.5) };
    case 'dig':
      return { key, color, state, ring: zonePos(arg, opp) };
  }
  return null;
}

/** An S grade slams the finished word onto the screen as a brush stroke. */
function slam(word: string) {
  const el = document.createElement('div');
  el.className = 'slam';
  el.innerHTML = `<span>${word.toUpperCase()}</span>`;
  wordsEl.appendChild(el);
  popups.push({ el, until: performance.now() + 750 });
}

function popup(text: string, cls: string, at: { x: number; y: number }, ms = 900) {
  const el = document.createElement('div');
  el.className = `popup ${cls}`;
  el.textContent = text;
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  wordsEl.appendChild(el);
  popups.push({ el, until: performance.now() + ms });
}

function say(text: string, ms = 1400) {
  banner = text;
  bannerUntil = performance.now() + ms;
}

// ------------------------------------------------------------------ events -> presentation

const who = (s: Side) => (s === ME ? 'You' : 'Bot');
const reasonText: Record<string, string> = {
  'service fault': 'service fault', ace: 'ace', 'ball handling': 'setting error', 'hitting error': 'hitting error',
  'stuff block': 'stuff block', tooled: 'tooled off the block', kill: 'kill', tip: 'tip kill',
};

function onEvent(ev: EngineEvent, e: RallyEngine, now: number) {
  switch (ev.t) {
    case 'rally':
      scene.reset(ev.server);
      director.cut('calm', subj(ev.server, 'BR', () => courtMid(other(ev.server))), now);
      say(ev.server === ME ? 'YOUR SERVE' : 'BOT SERVES', CONFIG.timing.rallyStartDelayMs * e.pace + 400);
      break;
    case 'key':
      if (ev.side === ME && !ev.ok) {
        const el = ev.id !== null ? wordEls.get(ev.id) : null;
        if (el) {
          el.classList.remove('typo');
          void el.offsetWidth;
          el.classList.add('typo');
        }
        if (lastShakeId !== ev.at) director.shake(0.015);
        lastShakeId = ev.at;
      }
      break;
    case 'grade': {
      if (ev.side !== ME || ev.kind === 'lane' || ev.kind === 'stack') break;
      if (ev.grade === 'S' && !['flash', 'cover'].includes(ev.kind) && lastLockedWord) slam(lastLockedWord);
      const p = scene.project(new THREE.Vector3(0, 3, 4));
      popup(ev.grade === 'MISS' ? 'MISS' : ev.grade, `g-${ev.grade}`, { x: p.x, y: p.y * 0.55 }, 800);
      break;
    }
    case 'serve': {
      const recv = other(ev.side);
      scene.jump(ev.side, 'BR', now, ev.type === 'jump' ? 800 : 400);
      const dest = new THREE.Vector3(laneX(ev.target as Lane, recv) * 0.8, 0.9, zSign(recv) * 6.5);
      const win = CONFIG.receive.windowMs * e.pace * (ev.type === 'jump' ? CONFIG.receive.jumpWindowFactor : 1);
      scene.throwBall(dest, now, win * 0.85, ev.type === 'jump' ? 2.2 : 3.4);
      const rr: Role = ev.target === 'L' ? 'BL' : 'BR';
      scene.moveTo(recv, rr, dest.clone().setY(0));
      scene.squash(now);
      fx.impact(scene.project(scene.ball.position), ev.type === 'jump', ev.grade);
      hitStop(ev.grade === 'S' ? 110 : 50);
      if (ev.type === 'jump') speedLines(0.7, 450, ev.side === 0 ? 1 : -1);
      director.cut('receive', subj(recv, rr, ballPos), now);
      break;
    }
    case 'pass': {
      offNet[ev.side] = ev.grade === 'C';
      scene.moveTo(ev.side, 'S', setterPos(ev.side));
      scene.throwBall(setterPos(ev.side).clone().setY(2.6), now, ev.via === 'free' ? 300 : 650, ev.grade === 'C' ? 1.2 : 2.4);
      for (const s of [0, 1] as Side[]) for (const r of ['BL', 'BR'] as Role[]) scene.moveTo(s, r, homePos(s, r));
      if (ev.via === 'cover') say(`${who(ev.side)} covered the block!`, 1000);
      fx.impact(scene.project(scene.ball.position), false, ev.grade);
      scene.squash(now);
      const setSubj = subj(ev.side, 'S', () => new THREE.Vector3(0, 2.2, zSign(other(ev.side)) * 0.8));
      director.cut(ev.side === ME ? 'set' : 'readSet', () => ({ ...setSubj(), grade: ev.grade }), now);
      break;
    }
    case 'feint':
      if (ev.side === ME) say('Feint! Their blockers see a false lean', 900);
      break;
    case 'set': {
      const role: Role = ev.type === 'dump' ? 'S' : ev.lane === 'L' ? 'OH' : ev.lane === 'M' ? 'MB' : 'OPP';
      const hp = homePos(ev.side, role);
      const dest = new THREE.Vector3(laneX(ev.lane, ev.side), 3.0, zSign(ev.side) * 0.5);
      fx.impact(scene.project(scene.ball.position), false, ev.grade);
      scene.arms(ev.side, 'S', now);
      // While you block, the camera holds its fixed view through the net; it moves again at their take-off.
      if (ev.type !== 'dump' && ev.side === ME) director.cut('approach', subj(ev.side, role, ballPos), now);
      if (ev.type === 'dump') scene.jump(ev.side, 'S', now, 500);
      else {
        scene.throwBall(dest, now, ev.flightMs + 80, ev.type === 'high' ? 4.5 : ev.type === 'quick' ? 0.4 : 1.4);
        scene.moveTo(ev.side, role, hp.clone().setZ(zSign(ev.side) * 1.0));
      }
      if (ev.side === BOT) {
        const p = scene.project(dest);
        popup(ev.type === 'high' ? 'high ball' : ev.type, 'callout', p, 900);
      }
      break;
    }
    case 'freeBall':
      say(`${who(ev.side)} can't attack · free ball`, 1200);
      scene.throwBall(setterPos(other(ev.side)).clone().setY(2.6), now, 900, 3);
      break;
    case 'commit':
    case 'stack':
      scene.setWall(e.block.lane, e.block.level, ev.side);
      break;
    case 'bail':
      if (ev.what === 'block') scene.setWall(null, 0, ev.side);
      if (ev.side === ME && ev.what !== 'bank') popup('bail', 'callout', scene.project(new THREE.Vector3(0, 2, 3)), 500);
      break;
    case 'read':
      if (ev.side === ME) say('Read it! +Flow', 900);
      break;
    case 'takeoff': {
      const role: Role = ev.lane === 'L' ? 'OH' : ev.lane === 'M' ? 'MB' : 'OPP';
      scene.jump(ev.side, role, now, 1600);
      director.cut(ev.side === ME ? 'spikeAttack' : 'spikeDefend', subj(ev.side, role, () => courtMid(other(ev.side))), now);
      hitStop(0, 520, 0.45); // hang at the peak
      break;
    }
    case 'overdriveOffer':
      if (ev.side === ME) say('OVERDRIVE? type it, or Enter to bank', 900);
      break;
    case 'spike': {
      const contact = new THREE.Vector3(laneX(e.set?.lane ?? 'R', ev.side), 3.1, zSign(ev.side) * 0.35);
      scene.throwBall(contact, now, 90, 0);
      lastSpikeZone = ev.zone;
      scene.squash(now);
      director.whip(now);
      fx.impact(scene.project(contact), true, ev.tip ? 'C' : ev.grade);
      hitStop(ev.grade === 'S' ? 150 : ev.grade === 'A' ? 90 : 40);
      if (!ev.tip) speedLines(ev.overdrive ? 1 : 0.6, 380, ev.side === 0 ? -1 : 1);
      if (ev.overdrive) director.shake(0.06);
      if (ev.overdrive) say('OVERDRIVE!', 700);
      break;
    }
    case 'block': {
      const off = e.offense!;
      const def = other(off);
      const a = e.set?.lane ?? 'L';
      lastBlock = `${ev.row === 'wrong' ? 'wrong lane' : `level ${ev.row}`} → ${ev.outcome}  (${ev.odds.map((x) => Math.round(x)).join(' / ')})`;
      if (ev.outcome === 'stuff') {
        scene.throwBall(new THREE.Vector3(laneX(a, off), 0.2, zSign(off) * 1.5), now, 350, 0.6);
        director.shake(0.08);
        fx.impact(scene.project(scene.wallAnchor()), true, 'S');
        say('STUFF BLOCK', 900);
      } else if (ev.outcome === 'tooled') {
        scene.throwBall(new THREE.Vector3(laneX(a, off) * 2.4, 0.3, zSign(def) * 6), now, 600, 1.5);
        say('Tooled off the block', 900);
        fx.impact(scene.project(scene.wallAnchor()), true, 'A');
      } else if (ev.outcome === 'soft') {
        say('Soft touch', 700);
        fx.impact(scene.project(scene.wallAnchor()), false, 'B');
        const r = ballToDig(e, 'soft', now);
        director.cut('dig', subj(def, r, ballPos), now);
      } else {
        const r = ballToDig(e, 'through', now);
        director.cut('dig', subj(def, r, ballPos), now);
      }
      break;
    }
    case 'point': {
      offNet[0] = offNet[1] = false;
      for (const s of [0, 1] as Side[]) scene.moveTo(s, 'S', homePos(s, 'S'));
      const reason = reasonText[ev.reason] ?? ev.reason;
      say(`${ev.winner === ME ? 'POINT YOU' : 'POINT BOT'} · ${reason}`, CONFIG.timing.pointPauseMs);
      const land = scene.ball.position.clone().setY(0.16);
      scene.throwBall(land, now, 250, 0);
      const cutoff = pnow - 1400;
      const frames = history.filter((h) => h.t >= cutoff).map((h) => h.s);
      if (frames.length > 10) {
        setTimeout(() => {
          if (!engine || engine.phase === 'matchOver') return;
          replay = { start: performance.now(), frames, final: scene.snapshot(), land: land.clone() };
          appEl.classList.add('replay');
          director.cut('replay', () => ({ S: replay ? replay.land.clone().setY(1) : land, f: new THREE.Vector3(1, 0, 0), N: land }), pnow);
        }, 350);
      }
      break;
    }
    case 'setOver':
      say(`SET ${ev.winner === ME ? 'YOU' : 'BOT'} · sets ${ev.sets[0]}-${ev.sets[1]}`, CONFIG.timing.setPauseMs);
      break;
    case 'matchOver':
      setTimeout(() => showMenu(ev.winner === ME ? 'You win' : 'Bot wins', `Sets ${e.sets[0]}-${e.sets[1]} · Enter to play again`), 1500);
      break;
    case 'prompts':
      if (ev.kind === 'serve') director.cut(ev.side === ME ? 'serveMine' : 'serve', subj(ev.side, 'BR', () => courtMid(other(ev.side))), now);
      break;
  }
}

/** Send the ball to the dig zone (mirrors the engine: a hit off the hands lands in the hitter's column). */
function ballToDig(e: RallyEngine, outcome: 'soft' | 'through', now: number): Role {
  const off = e.offense!;
  const def = other(off);
  const lane = e.set?.lane ?? 'R';
  const zone = lastSpikeZone === 'hands' ? `${lane}${outcome === 'soft' ? 1 : 2}` : lastSpikeZone;
  const dest = zonePos(zone, off).setY(0.5);
  const dig = CONFIG.dig.windowMs * e.pace;
  scene.throwBall(dest, now, outcome === 'soft' ? dig * 0.9 : dig * 0.6, outcome === 'soft' ? 2.2 : 0.3);
  const deep = Math.abs(dest.z) > 4;
  const leftish = dest.x * (def === 0 ? 1 : -1) < 0;
  const role: Role = deep ? (leftish ? 'BL' : 'BR') : leftish ? 'OH' : 'OPP';
  scene.moveTo(def, role, dest.clone().setY(0));
  return role;
}

// ------------------------------------------------------------------ what each word does (learning aid; Tab hides it)

const SET_LABEL: Record<SetType, string> = {
  high: 'high ball · left', fast: 'fast · left', back: 'back set · right', quick: 'quick · middle', dump: 'setter dump',
};

function labelFor(p: PromptView): string {
  const [kind, arg] = p.target.split(':');
  switch (kind) {
    case 'serve': return arg === 'float' ? 'float serve · safe' : 'jump serve · hard';
    case 'receive': return 'pass';
    case 'set': return SET_LABEL[arg as SetType];
    case 'feint': return 'feint · fake a lean first';
    case 'lane': return 'block here';
    case 'stack': return 'add a blocker';
    case 'zone': return arg === 'hands' ? 'off their hands' : arg.endsWith('1') ? 'short' : 'deep';
    case 'overdrive': return 'extra power · Enter skips';
    case 'flash': return 'block touch!';
    case 'cover': return 'cover!';
    case 'dig': return 'dig';
  }
  return '';
}

const CAPTION: Record<string, string> = {
  serve: 'YOUR SERVE · short word is a safe float, long word is a jump serve',
  receive: 'RECEIVE · type it before the ball lands',
  set: 'SET · each word sends the ball to a different hitter · the 2-letter word fakes a lean first',
  lane: 'BLOCK · type a lane word to send your blockers there, or wait to see the set',
  stack: 'BLOCK · keep typing to stack the wall until they jump · Space bails',
  spike: 'SPIKE · type a word to hit to that spot',
  overdrive: 'OVERDRIVE · type it for extra power, or Enter to bank',
  flash: 'BLOCK TOUCH · hit the letter now',
  cover: 'COVER · hit the letter to save it',
  dig: 'DIG · type it before the ball lands',
};

function caption(e: RallyEngine): string {
  const mine = e.taskKind(ME);
  if (mine && e.view(ME, clock).prompts.length) return CAPTION[mine];
  switch (e.phase) {
    case 'prerally': return e.server === ME ? 'YOUR SERVE · get ready' : 'BOT SERVES · get ready to receive';
    case 'serve': return e.server === ME ? CAPTION.serve : 'Bot is serving…';
    case 'receive': return 'Bot is passing…';
    case 'attack': return e.offense === ME ? 'Waiting…' : 'Their setter has the ball · type a lane word to start your block';
    case 'flight': return e.offense === ME ? 'Set in the air · their blockers are moving' : 'Set in the air · the wall is locked when they jump';
    case 'spike': case 'overdrive': return e.offense === ME ? '' : 'Their hitter is in the air…';
    case 'contact': return '';
    case 'cover': return 'Bot is covering…';
    case 'dig': return 'Bot is digging…';
  }
  return '';
}

// ------------------------------------------------------------------ HUD

const phaseName: Record<string, string> = {
  prerally: '', serve: 'SERVE', receive: 'RECEIVE', attack: 'SET · BLOCK', flight: 'SET IN THE AIR', spike: 'SPIKE',
  overdrive: 'OVERDRIVE', contact: 'CONTACT', cover: 'COVER', dig: 'DIG', point: '', setOver: '', matchOver: '',
};

function gradeClass(g: Grade) {
  return `g-${g}`;
}

function renderHud(e: RallyEngine) {
  const v = e.view(ME, clock);
  const role = e.offense === null ? (e.server === ME ? 'serving' : 'receiving') : e.offense === ME ? 'attacking' : 'defending';
  const now = performance.now();
  hudEl.innerHTML = `
    <div class="top">
      <div class="team me"><span class="name">YOU</span><span class="score">${e.score[0]}</span><span class="sets">${'●'.repeat(e.sets[0])}</span>${e.server === ME ? '<span class="srv">serve</span>' : ''}</div>
      <div class="mid">
        <div class="phase">${phaseName[e.phase] ?? ''}</div>
        <div class="meta">set ${e.setIndex + 1} · rally ${e.rally} · ${role} · stamina +${e.stamina}${e.tier ? ` · tier +${e.tier}` : ''}</div>
      </div>
      <div class="team bot">${e.server === BOT ? '<span class="srv">serve</span>' : ''}<span class="sets">${'●'.repeat(e.sets[1])}</span><span class="score">${e.score[1]}</span><span class="name">BOT · ${level}</span></div>
    </div>
    <div class="flow f0"><i style="width:${e.flow[0]}%"></i><span>FLOW</span></div>
    <div class="flow f1"><i style="width:${e.flow[1]}%"></i><span>FLOW</span></div>
    ${v.stuffChance !== null ? `<div class="stuff" style="left:${scene.project(scene.wallAnchor().setY(4.8)).x}px;top:${scene.project(scene.wallAnchor().setY(4.8)).y}px">stuff ${Math.round(v.stuffChance)}%</div>` : ''}
    ${v.recovering ? '<div class="recover">recovering…</div>' : ''}
    ${caption(e) ? `<div class="caption ${e.taskKind(ME) ? 'mine' : ''}">${caption(e)}</div>` : ''}
    ${now < bannerUntil ? `<div class="banner">${banner}</div>` : ''}
    ${tellTags(e)}
    ${tendencyChart(e)}
    <div class="foot">
      <span>pass <b class="${gradeClass(e.pass)}">${e.offense === null ? '–' : e.pass}</b></span>
      ${e.set ? `<span>set <b>${e.set.type}</b> <b class="${gradeClass(e.set.grade)}">${e.set.grade}</b></span>` : ''}
      ${e.block.lane ? `<span>block <b>${e.block.lane}</b> level <b>${e.block.level}</b></span>` : ''}
      ${lastBlock ? `<span class="dim">last block: ${lastBlock}</span>` : ''}
    </div>`;
}

// ------------------------------------------------------------------ body tells

/** Turn toward a world point, as a yaw relative to facing the net. */
function yawToward(side: Side, from: THREE.Vector3, to: THREE.Vector3) {
  const f = new THREE.Vector3(0, 0, -zSign(side));
  const d = to.clone().sub(from).setY(0).normalize();
  return Math.atan2(f.z * d.x - f.x * d.z, f.x * d.x + f.z * d.z);
}

/** Setter shapes from the design: squared to the left for front sets, arched back for a back set, deep bend
 *  and high hands for a high ball, a hop with quick hands for a quick, one hand dropping for a dump. */
function setterShape(side: Side, lean: SetType | null): BodyTell {
  const at = setterPos(side);
  const left = yawToward(side, at, new THREE.Vector3(laneX('L', side), 0, at.z)) * 0.75;
  const base: BodyTell = { yaw: left * 0.5, arch: 0, crouch: 0.9, armL: 2.3, armR: 2.3, lift: 0, tipArm: false }; // neutral: hands up, half turned
  switch (lean) {
    case 'high': return { ...base, yaw: left, crouch: 0.7, armL: 3.0, armR: 3.0 };
    case 'fast': return { ...base, yaw: left, crouch: 0.88, armL: 2.5, armR: 2.5 };
    case 'back': return { ...base, yaw: left, arch: -0.45, armL: 3.1, armR: 3.1 };
    case 'quick': return { ...base, yaw: left * 0.4, crouch: 0.95, armL: 2.7, armR: 2.7, lift: 0.3 };
    case 'dump': return { ...base, yaw: 0, armL: 2.7, armR: 0.5 };
  }
  return base;
}

/** Pose both teams from what the other side can see of them: you see their tells, and your own. */
function applyTells(e: RallyEngine) {
  for (const s of [0, 1] as Side[]) {
    const seen: Tells = e.view(other(s), clock).tells;
    scene.setTell(s, 'S', e.offense === s && e.phase === 'attack' ? setterShape(s, seen.lean) : null);
    for (const r of ['OH', 'MB', 'OPP'] as Role[]) {
      const hitting = e.offense === s && (e.phase === 'spike' || e.phase === 'overdrive') && e.set && hitterRole(e.set.lane) === r;
      if (!hitting || !seen.approach) {
        scene.setTell(s, r, null);
        continue;
      }
      const from = scene.players[s][r].group.position;
      const yaw = yawToward(s, from, new THREE.Vector3(laneX(seen.approach, other(s)), 0, zSign(other(s)) * 4.5));
      scene.setTell(s, r, { yaw: yaw * 0.9, arch: -0.2, crouch: 1, armL: 1.6, armR: seen.tipArm ? 1.2 : 2.9, lift: 0, tipArm: seen.tipArm });
    }
  }
}

/** Plain-words version of what the opponent's bodies show (a learning aid; Tab hides it). */
function tellTags(e: RallyEngine): string {
  if (!showLabels) return '';
  const tl = e.view(ME, clock).tells;
  const tags: { at: THREE.Vector3; text: string }[] = [];
  if (tl.toss) tags.push({ at: scene.players[BOT].BR.group.position.clone().setY(2.6), text: tl.toss === 'jump' ? 'high toss → jump serve' : 'low toss → float' });
  if (e.offense === BOT && e.phase === 'attack') {
    const lean = tl.lean ? `leaning ${SET_LABEL[tl.lean]}` : 'neutral';
    tags.push({ at: setterPos(BOT).clone().setY(2.4), text: `${tl.setterOffNet ? 'off the net · ' : ''}${lean}` });
  }
  if (tl.approach && e.set) tags.push({ at: scene.players[BOT][hitterRole(e.set.lane)].group.position.clone().setY(3.6), text: `approach → ${tl.approach === 'L' ? 'left' : tl.approach === 'M' ? 'middle' : 'right'}${tl.tipArm ? ' · slow arm (short)' : ''}` });
  return tags
    .map(({ at, text }) => {
      const p = scene.project(at);
      return p.visible ? `<div class="tell" style="left:${p.x}px;top:${p.y}px">${text}</div>` : '';
    })
    .join('');
}

/** Each side's set choices this set, shown between rallies: habits get read. */
function tendencyChart(e: RallyEngine): string {
  if (!['point', 'prerally', 'setOver'].includes(e.phase)) return '';
  const types: SetType[] = ['high', 'fast', 'back', 'quick', 'dump'];
  const total = (s: Side) => types.reduce((a, t) => a + e.tendencies[s][t], 0);
  if (!total(0) && !total(1)) return '';
  const col = (s: Side, name: string) => {
    const n = Math.max(1, total(s));
    return `<div class="tcol"><h4>${name}</h4>${types
      .map((t) => `<div class="trow"><span>${t}</span><i style="width:${(e.tendencies[s][t] / n) * 100}%"></i><b>${e.tendencies[s][t]}</b></div>`)
      .join('')}</div>`;
  };
  return `<div class="tend"><div class="ttitle">SET TENDENCIES · this set</div>${col(ME, 'YOU')}${col(BOT, 'BOT')}</div>`;
}

// ------------------------------------------------------------------ loop

function frame(t: number) {
  const dt = Math.min(0.05, (t - lastFrame) / 1000);
  lastFrame = t;
  const real = performance.now();
  let anchors: THREE.Vector3[] = [];
  if (engine && !paused) {
    clock += dt * 1000;
    const pdt = dt * timeScale(real);
    pnow += pdt * 1000;
    bot!.update(clock);
    engine.update(clock);
    for (const ev of engine.drainEvents()) onEvent(ev, engine, pnow);
    if (replay) {
      const k = (real - replay.start) / REPLAY_MS;
      if (k >= 1) {
        scene.restore(replay.final);
        replay = null;
        appEl.classList.remove('replay');
        director.cut('calm', subj(engine.server, 'BR', () => courtMid(1)), pnow);
      } else scene.restore(replay.frames[Math.min(replay.frames.length - 1, Math.floor(k * replay.frames.length))]);
    } else {
      scene.update(pnow, pdt);
      history.push({ t: pnow, s: scene.snapshot() });
      while (history.length && history[0].t < pnow - 2500) history.shift();
    }
    applyTells(engine);
    anchors = renderWords(engine);
    renderHud(engine);
  }
  if (real > speedUntil) fx.setSpeed(0);
  director.update(pnow, paused ? 0 : dt, anchors);
  scene.render();
  fx.draw(paused ? 0 : dt);
  for (let i = popups.length - 1; i >= 0; i--) {
    if (performance.now() > popups[i].until) {
      popups[i].el.remove();
      popups.splice(i, 1);
    }
  }
  requestAnimationFrame(frame);
}

showMenu();
requestAnimationFrame(frame);
