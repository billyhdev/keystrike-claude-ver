// Camera director: picks a shot for each moment of the rally and moves the camera like a storyboard.
// Rules from the design doc: wide lens close to the body, low and looking up, horizon tilted 10-20 degrees
// in action and level between rallies, one continuous move per touch with a slight overshoot, at least
// four camera paths per action dealt from a shuffled deck. Hard rule: while the player has words to
// type, every word must be on screen; the camera pulls back or falls back to a tactical view to keep them.
import * as THREE from 'three';
import type { GreyScene } from './scene';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

export interface Subject {
  S: THREE.Vector3; // the player (or point) the shot is about, at body height
  f: THREE.Vector3; // the way that player faces, flat
  N: THREE.Vector3; // where the play goes next
  grade?: string; // pass grade, for shots that frame by it
}

export interface Pose {
  pos: THREE.Vector3;
  look: THREE.Vector3;
  roll: number;
  fov: number;
}

type Path = (s: Subject, t: number) => Pose;

// Every shot lives on one sideline (+x), like a broadcast rig, so the camera never flips sides.
const SIDELINE = new THREE.Vector3(1, 0, 0);
const side = (_f: THREE.Vector3) => SIDELINE.clone();
const P = (pos: THREE.Vector3, look: THREE.Vector3, rollDeg: number, fov: number): Pose => ({ pos, look, roll: rollDeg * DEG, fov });
const ease = (t: number, dur: number) => {
  const k = Math.min(1, t / dur);
  return k * k * (3 - 2 * k);
};

// ---- The four standard paths every action has, plus a few signature ones.

/** Wide tilted side view of the subject and where the ball is going. */
const wide: Path = ({ S, N }, t) => {
  const mid = S.clone().lerp(N, 0.5);
  const across = SIDELINE.clone();
  return P(mid.clone().add(across.multiplyScalar(10 + t * 0.4)).setY(3.2), mid.clone().setY(1.4), 14, 42);
};

/** Low front close-up: knee height, wide lens, just in front of the subject, pushing in. */
const lowFront: Path = ({ S, f }, t) => {
  const d = 2.6 - ease(t, 1.4) * 0.7;
  return P(S.clone().addScaledVector(f, d).add(side(f).multiplyScalar(0.6)).setY(0.45), S.clone().setY(S.y + 0.9), -12, 66);
};

/** Under the net looking up at the subject. */
const underNet: Path = ({ S, f }) => {
  // From the far side of the tape, looking up through the net at the subject.
  const pos = new THREE.Vector3(S.x + side(f).x * 1.2, 0.55, -Math.sign(S.z || 1) * 0.45);
  return P(pos, S.clone().setY(S.y + 1.6), 17, 72);
};

/** Side tracking shot that drops low as the action happens. */
const track: Path = ({ S, f }, t) => {
  const pos = S.clone().add(side(f).multiplyScalar(3.4)).setY(1.8 - ease(t, 0.9) * 1.2);
  return P(pos, S.clone().addScaledVector(f, 1.5).setY(S.y + 1.0), -11, 56);
};

/** Low behind the subject, pushing in, looking where the ball goes. Ball-in-foreground framing. */
const overShoulder: Path = ({ S, f, N }, t) => {
  const back = 3.4 - ease(t, 1.6) * 1.3;
  const pos = S.clone().addScaledVector(f, -back).add(side(f).multiplyScalar(0.7)).setY(1.1);
  return P(pos, N.clone().setY(1.6), 9, 58);
};

/** Half orbit around the subject, focus drifting to where the ball goes. */
const orbit: Path = ({ S, f, N }, t) => {
  const a = -70 * DEG + ease(t, 1.8) * 140 * DEG;
  const r = 3.2;
  const dir = f.clone().applyAxisAngle(UP, a);
  const pos = S.clone().addScaledVector(dir, r).setY(1.3);
  return P(pos, S.clone().lerp(N, ease(t, 1.8) * 0.6).setY(2.0), 12, 60);
};

/** Crane up with the jumper and hang at the peak. */
const crane: Path = ({ S, f }, t) => {
  const pos = S.clone().add(side(f).multiplyScalar(2.6)).addScaledVector(f, 1).setY(0.6 + ease(t, 0.8) * 3.4);
  return P(pos, S.clone().setY(S.y + 1.6), -15, 60);
};

/** Ball's point of view diving at the receiver. */
const ballPov: Path = ({ S, N }) => {
  const dir = S.clone().sub(N).setY(0).normalize();
  return P(N.clone().addScaledVector(dir, -1.2).setY(Math.max(1.2, N.y)), S.clone().setY(1.0), 6, 64);
};

/** Hitter's view: block hands and the open court. */
const hitterPov: Path = ({ S, f, N }) => P(S.clone().addScaledVector(f, -0.6).setY(3.4), N.clone().setY(0.6), 8, 64);

/** Defender's view: over the blockers' shoulders, looking up at the hitter. */
const overBlock: Path = ({ S }) => {
  const dir = new THREE.Vector3(0, 0, -Math.sign(S.z || 1)); // from hitter toward my court (never NaN)
  return P(S.clone().addScaledVector(dir, 4.6).add(new THREE.Vector3(S.x > 0 ? -0.8 : 0.8, 0, 0)).setY(2.7), S.clone().setY(S.y + 1.3), -10, 60);
};

/** Long set: low on the floor with a hard tilt, sweeping up under the setter's arms toward the hitter. */
const sweep: Path = ({ S, f, N }, t) => {
  const k = ease(t, 1.1);
  const start = S.clone().addScaledVector(f, -2.4).addScaledVector(SIDELINE, 1.8).setY(0.35);
  const end = S.clone().addScaledVector(f, -0.7).addScaledVector(SIDELINE, 0.9).setY(1.5);
  return P(start.lerp(end, k), S.clone().setY(2.4).lerp(N, 0.3 * k), 22, 70);
};

/**
 * Your set: one fixed, level view per pass grade, from behind your own court on the camera
 * sideline, so every set option (lanes, arcs, landing rings, their blockers) reads the same way
 * every time. A better pass gets a slightly closer view; a scrappy pass pulls wider.
 */
export const SET_VIEW: Record<string, { back: number; side: number; y: number; fov: number }> = {
  S: { back: 9.2, side: 2.0, y: 4.3, fov: 52 },
  A: { back: 9.6, side: 2.0, y: 4.5, fov: 52 },
  B: { back: 10.4, side: 2.2, y: 4.9, fov: 54 },
  C: { back: 11.4, side: 2.4, y: 5.4, fov: 56 },
};
const setView: Path = ({ S, grade }) => {
  const zs = Math.sign(S.z || 1);
  const v = SET_VIEW[grade ?? 'B'] ?? SET_VIEW.B;
  return P(new THREE.Vector3(v.side, v.y, zs * v.back), new THREE.Vector3(0, 2.3, zs * 1.2), 0, v.fov);
};
/**
 * Your block: one fixed view from just behind your own front row, at head height, looking through
 * the net at their setter. Your blockers stay in the foreground; the setter's body is framed for reads.
 */
export const BLOCK_VIEW = { back: 6.2, side: 1.2, y: 2.15, lookY: 1.5, fov: 56 };
const blockView: Path = ({ S }) => {
  const mine = -Math.sign(S.z || 1); // S is their setter, so my court is the other half
  const v = BLOCK_VIEW;
  return P(new THREE.Vector3(S.x * 0.35 + v.side, v.y, mine * v.back), new THREE.Vector3(S.x, v.lookY, S.z), 0, v.fov);
};

/** Shots the word-fitting may pull back but never re-aim, so the angle stays put. */
const LOCKED = new Set<Path>([setView, blockView]);

/** From low behind your blockers, looking up at the hitter. */
const lowBlock: Path = ({ S }) => {
  const dir = new THREE.Vector3(0, 0, -Math.sign(S.z || 1)); // across the net, toward the defending court
  return P(S.clone().addScaledVector(dir, 5.4).addScaledVector(SIDELINE, 2.6).setY(1.35), S.clone().setY(S.y + 1.5), -12, 60);
};

/** Their serve: from behind your own baseline, looking across at the server. Never crosses the net. */
const oppServe: Path = ({ S, N }) => {
  const zs = Math.sign(N.z || 1); // your court
  return P(new THREE.Vector3(1.6, 3.6, zs * 12.5), new THREE.Vector3(S.x * 0.4, 1.8, S.z * 0.4), 0, 50);
};

/** Calm, level, between rallies. */
const calm: Path = () => P(new THREE.Vector3(0, 8.5, 15.5), new THREE.Vector3(0, 0, -2), 0, 50);

/** Fallback that frames everything on both halves (the grey-box view). */
export const tactical: Pose = P(new THREE.Vector3(0, 15, 14), new THREE.Vector3(0, 0, -2.6), 0, 50);

export const SHOTS: Record<string, Record<string, Path>> = {
  calm: { calm },
  // Their serve: the camera stays on your side of the net.
  serve: { oppServe, wide },
  receive: { wide, track, ballPov, lowFront },
  set: { setView },
  approach: { wide, sweep, crane, track, underNet },
  spikeAttack: { wide, hitterPov, underNet, lowFront },
  spikeDefend: { lowBlock, overBlock, underNet, wide },
  // While you read their setter and hitter: shots from your own side of the net.
  readSet: { blockView },
  readApproach: { blockView },
  serveMine: { overShoulder, wide, track },
  dig: { wide, track, overShoulder, lowFront },
  replay: { track, underNet, lowFront, wide },
};

/** Deals each action's camera paths from a shuffled deck; never the same path twice in a row. */
class Deck {
  private decks = new Map<string, string[]>();
  private last = new Map<string, string>();
  pick(key: string): string {
    const names = Object.keys(SHOTS[key]);
    let deck = this.decks.get(key);
    if (!deck || deck.length === 0) {
      deck = [...names].sort(() => Math.random() - 0.5);
      if (deck.length > 1 && deck[deck.length - 1] === this.last.get(key)) deck.unshift(deck.pop()!);
      this.decks.set(key, deck);
    }
    const name = deck.pop()!;
    this.last.set(key, name);
    return name;
  }
}

class Spring {
  v = new THREE.Vector3();
  constructor(public x: THREE.Vector3) {}
  step(target: THREE.Vector3, dt: number, k: number, c: number) {
    // Damping is chosen per call (critically damped in normal use).
    const a = target.clone().sub(this.x).multiplyScalar(k).addScaledVector(this.v, -c);
    this.v.addScaledVector(a, dt);
    this.x.addScaledVector(this.v, dt);
  }
}

/** Keep the camera inside the arena, above the floor and in front of the crowd. */
function clampArena(p: THREE.Vector3) {
  p.x = Math.max(-15, Math.min(15, p.x));
  p.z = Math.max(-16, Math.min(16, p.z));
  p.y = Math.max(0.3, Math.min(8.5, p.y));
  return p;
}

export class Director {
  enabled = true;
  /** Off: every moment always uses its signature shot, so the camera is predictable. On: shuffled decks. */
  variety = false;
  /** Scales the horizon tilt. */
  tiltScale = 0.45;
  private deck = new Deck();
  private key = 'calm';
  private path: Path = calm;
  private subject: () => Subject = () => ({ S: new THREE.Vector3(), f: new THREE.Vector3(0, 0, -1), N: new THREE.Vector3() });
  private shotStart = 0;
  private pos: Spring;
  private look: Spring;
  private snapPending = false; // locked shots cut straight to their pose
  private roll = 0;
  private fov = 50;
  private whipUntil = 0;
  private probe = new THREE.PerspectiveCamera();
  private shakeAmt = 0;
  lastFallback = false;

  /** Small frame shake (typos, hard hits). */
  shake(amount = 0.08) {
    this.shakeAmt = Math.max(this.shakeAmt, amount);
  }

  constructor(private scene: GreyScene) {
    this.pos = new Spring(tactical.pos.clone());
    this.look = new Spring(tactical.look.clone());
  }

  /** Cut to a new shot for an action. The subject function is read every frame so the shot tracks. */
  cut(key: string, subject: () => Subject, now: number) {
    this.key = key;
    const name = this.variety ? this.deck.pick(key) : Object.keys(SHOTS[key])[0];
    this.path = SHOTS[key][name];
    this.snapPending = LOCKED.has(this.path);
    this.subject = subject;
    this.shotStart = now;
  }

  /** Whip pan: the camera snaps round to follow the ball for a moment. */
  whip(now: number, ms = 260) {
    this.whipUntil = now + ms;
  }

  current() {
    return this.key;
  }

  /**
   * Move the camera. `anchors` are the world points of every word the player can type right now:
   * they must all be on screen, so the shot is pulled back, and failing that the tactical view is used.
   */
  update(now: number, dt: number, anchors: THREE.Vector3[]) {
    const cam = this.scene.camera;
    let want: Pose = this.enabled ? this.path(this.subject(), (now - this.shotStart) / 1000) : tactical;
    want = { ...want, pos: clampArena(want.pos.clone()) };
    this.lastFallback = false;
    if (anchors.length) {
      const fitted = this.fit(want, anchors, LOCKED.has(this.path));
      if (fitted) want = fitted;
      else {
        want = tactical;
        this.lastFallback = true;
      }
    }
    if (this.snapPending) {
      // Hard cut: land on the exact pose at once, so it is the same view every time.
      this.pos.x.copy(want.pos); this.pos.v.set(0, 0, 0);
      this.look.x.copy(want.look); this.look.v.set(0, 0, 0);
      this.roll = want.roll * this.tiltScale;
      this.fov = want.fov;
      if (anchors.length) this.snapPending = false; // hold the cut until the words exist to fit
    } else if (now < this.whipUntil) {
      want = { ...want, look: this.scene.ball.position.clone() };
      this.look.step(want.look, dt, 220, 29.7);
      this.pos.step(want.pos, dt, 60, 15.5);
    } else {
      // Critically damped: smooth, no overshoot.
      this.pos.step(want.pos, dt, 45, 13.4);
      this.look.step(want.look, dt, 60, 15.5);
    }
    this.roll += (want.roll * this.tiltScale - this.roll) * Math.min(1, dt * 4);
    this.fov += (want.fov - this.fov) * Math.min(1, dt * 5);
    cam.position.copy(this.pos.x);
    if (this.shakeAmt > 0.002) {
      cam.position.x += (Math.random() - 0.5) * this.shakeAmt;
      cam.position.y += (Math.random() - 0.5) * this.shakeAmt;
      this.shakeAmt *= Math.pow(0.001, dt);
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look.x);
    cam.rotateZ(this.roll);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  /** Pull the camera back along its view line until every anchor sits inside the safe frame. */
  private fit(p: Pose, anchors: THREE.Vector3[], locked = false): Pose | null {
    const cam = this.probe;
    cam.aspect = innerWidth / innerHeight;
    cam.fov = p.fov;
    cam.near = 0.05;
    cam.far = 200;
    cam.updateProjectionMatrix();
    // Aim between the shot's subject and the words, then pull back until they all fit.
    const centroid = anchors.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(anchors.length);
    const look = locked ? p.look.clone() : p.look.clone().lerp(centroid, 0.45);
    const back = p.pos.clone().sub(look).normalize();
    for (let i = 0; i < 9; i++) {
      const pos = clampArena(p.pos.clone().addScaledVector(back, i * 1.3).add(new THREE.Vector3(0, i * 0.45, 0)));
      cam.position.copy(pos);
      cam.up.set(0, 1, 0);
      cam.lookAt(look);
      cam.rotateZ(p.roll);
      cam.updateMatrixWorld();
      // Words must sit on the player's own side of the camera's view, inside a safe margin.
      if (pos.z < -0.5) return null;
      const pts = anchors.map((a) => a.clone().project(cam));
      const inside = pts.every((v) => v.z < 1 && v.z > -1 && Math.abs(v.x) < 0.82 && v.y < 0.62 && v.y > -0.78);
      // Words must not pile on top of each other either.
      let apart = true;
      for (let a = 0; a < pts.length && apart; a++)
        for (let b = a + 1; b < pts.length; b++)
          if (Math.abs(pts[a].x - pts[b].x) < 0.2 && Math.abs(pts[a].y - pts[b].y) < 0.12) {
            apart = false;
            break;
          }
      const ok = inside && apart;
      if (ok) return { ...p, pos, look };
    }
    return null;
  }
}
