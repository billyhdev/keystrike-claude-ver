import * as THREE from 'three';
import './style.css';
import {
  RallyEngine, Bot, CONFIG, other,
  type BotLevel, type EngineEvent, type Lane, type PromptView, type Side, type Grade, type SetType,
} from '@keystrike/shared';
import { GreyScene, homePos, laneX, zonePos, zSign, type Role } from './scene';

const ME: Side = 0;
const BOT: Side = 1;

const $ = (id: string) => document.getElementById(id)!;
const scene = new GreyScene($('scene') as unknown as HTMLCanvasElement);
const wordsEl = $('words');
const hudEl = $('hud');
const menuEl = $('menu');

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

// ------------------------------------------------------------------ menu

function showMenu(title = 'KEYSTRIKE', sub = 'grey-box rally · milestone 1') {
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
      <p class="hint">Click here, then press <b>Enter</b> to play · <b>Tab</b> shows or hides word labels · type the words · <b>Space</b> bails · <b>Esc</b> pauses</p>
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
  lastBlock = '';
}

// ------------------------------------------------------------------ input

addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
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

function setterPos(side: Side) {
  return homePos(side, 'S');
}

function anchorFor(p: PromptView, e: RallyEngine): THREE.Vector3 {
  const side = p.side;
  const [kind, arg] = p.target.split(':');
  const opp = other(side);
  switch (kind) {
    case 'serve': {
      const srv = scene.players[side].BR.group.position;
      // Pulled toward the net so the near-side serve words stay on screen.
      return new THREE.Vector3(srv.x * 0.6 + (arg === 'float' ? -1.8 : 1.8), 2.4, srv.z - zSign(side) * 3.2);
    }
    case 'receive': {
      const v = new THREE.Vector3(laneX(arg as Lane, side) * 0.8, 2.3, zSign(side) * 6.5);
      return v;
    }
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

function renderWords(e: RallyEngine) {
  const v = e.view(ME, clock);
  const alive = new Set<number>();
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
    const a = scene.project(anchorFor(p, e));
    el.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -50%)`;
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
        if (lastShakeId !== ev.at) scene.shake(0.05);
        lastShakeId = ev.at;
      }
      break;
    case 'grade': {
      if (ev.side !== ME || ev.kind === 'lane' || ev.kind === 'stack') break;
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
      scene.moveTo(recv, ev.target === 'L' ? 'BL' : 'BR', dest.clone().setY(0));
      break;
    }
    case 'pass': {
      scene.throwBall(setterPos(ev.side).clone().setY(2.6), now, ev.via === 'free' ? 300 : 650, ev.grade === 'C' ? 1.2 : 2.4);
      for (const s of [0, 1] as Side[]) for (const r of ['BL', 'BR'] as Role[]) scene.moveTo(s, r, homePos(s, r));
      if (ev.via === 'cover') say(`${who(ev.side)} covered the block!`, 1000);
      break;
    }
    case 'set': {
      const role: Role = ev.type === 'dump' ? 'S' : ev.lane === 'L' ? 'OH' : ev.lane === 'M' ? 'MB' : 'OPP';
      const hp = homePos(ev.side, role);
      const dest = new THREE.Vector3(laneX(ev.lane, ev.side), 3.0, zSign(ev.side) * 0.5);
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
      break;
    }
    case 'overdriveOffer':
      if (ev.side === ME) say('OVERDRIVE? type it, or Enter to bank', 900);
      break;
    case 'spike': {
      const contact = new THREE.Vector3(laneX(e.set?.lane ?? 'R', ev.side), 3.1, zSign(ev.side) * 0.35);
      scene.throwBall(contact, now, 90, 0);
      lastSpikeZone = ev.zone;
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
        scene.shake(0.25);
        say('STUFF BLOCK', 900);
      } else if (ev.outcome === 'tooled') {
        scene.throwBall(new THREE.Vector3(laneX(a, off) * 2.4, 0.3, zSign(def) * 6), now, 600, 1.5);
        say('Tooled off the block', 900);
      } else if (ev.outcome === 'soft') {
        say('Soft touch', 700);
        ballToDig(e, 'soft', now);
      } else ballToDig(e, 'through', now);
      break;
    }
    case 'point': {
      const reason = reasonText[ev.reason] ?? ev.reason;
      say(`${ev.winner === ME ? 'POINT YOU' : 'POINT BOT'} · ${reason}`, CONFIG.timing.pointPauseMs);
      const land = scene.ball.position.clone().setY(0.16);
      scene.throwBall(land, now, 250, 0);
      break;
    }
    case 'setOver':
      say(`SET ${ev.winner === ME ? 'YOU' : 'BOT'} · sets ${ev.sets[0]}-${ev.sets[1]}`, CONFIG.timing.setPauseMs);
      break;
    case 'matchOver':
      setTimeout(() => showMenu(ev.winner === ME ? 'You win' : 'Bot wins', `Sets ${e.sets[0]}-${e.sets[1]} · Enter to play again`), 1500);
      break;
  }
}

/** Send the ball to the dig zone (mirrors the engine: a hit off the hands lands in the hitter's column). */
function ballToDig(e: RallyEngine, outcome: 'soft' | 'through', now: number) {
  const off = e.offense!;
  const def = other(off);
  const lane = e.set?.lane ?? 'R';
  const zone = lastSpikeZone === 'hands' ? `${lane}${outcome === 'soft' ? 1 : 2}` : lastSpikeZone;
  const dest = zonePos(zone, off).setY(0.5);
  const dig = CONFIG.dig.windowMs * e.pace;
  scene.throwBall(dest, now, outcome === 'soft' ? dig * 0.9 : dig * 0.6, outcome === 'soft' ? 2.2 : 0.3);
  const deep = Math.abs(dest.z) > 4;
  const leftish = dest.x * (def === 0 ? 1 : -1) < 0;
  scene.moveTo(def, deep ? (leftish ? 'BL' : 'BR') : leftish ? 'OH' : 'OPP', dest.clone().setY(0));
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
  set: 'SET · each word sends the ball to a different hitter',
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
    case 'attack': return e.offense === ME ? 'Waiting…' : 'Their setter has the ball · block words coming';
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
  const tend = e.tendencies[BOT];
  const tendTotal = Object.values(tend).reduce((a, b) => a + b, 0);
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
    <div class="foot">
      <span>pass <b class="${gradeClass(e.pass)}">${e.offense === null ? '–' : e.pass}</b></span>
      ${e.set ? `<span>set <b>${e.set.type}</b> <b class="${gradeClass(e.set.grade)}">${e.set.grade}</b></span>` : ''}
      ${e.block.lane ? `<span>block <b>${e.block.lane}</b> level <b>${e.block.level}</b></span>` : ''}
      ${lastBlock ? `<span class="dim">last block: ${lastBlock}</span>` : ''}
      ${tendTotal ? `<span class="dim">bot sets: ${Object.entries(tend).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ')}</span>` : ''}
    </div>`;
}

// ------------------------------------------------------------------ loop

function frame(t: number) {
  const dt = Math.min(0.05, (t - lastFrame) / 1000);
  lastFrame = t;
  if (engine && !paused) {
    clock += dt * 1000;
    bot!.update(clock);
    engine.update(clock);
    for (const ev of engine.drainEvents()) onEvent(ev, engine, clock);
    renderWords(engine);
    renderHud(engine);
  }
  scene.render(clock, paused ? 0 : dt);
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
