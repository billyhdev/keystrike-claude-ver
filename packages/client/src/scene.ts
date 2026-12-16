// The 3D scene: cel-shaded mannequins on a glossy arena floor, the ball, the block wall.
// The camera is driven by the director (director.ts); this file only draws.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Lane, Side } from '@keystrike/shared';
import { toon, outline, ballTextures } from './toon';

// Reference: anime gym match, white-and-navy home kit against red-and-black visitors.
export const KIT = [0xf4f5fa, 0xd02a2e]; // side 0 (you), side 1 (bot)
export const CHAR_FPS = 12; // characters animate on twos; the camera runs at full rate

/** World x of a lane in the given side's own frame (its left as it faces the net). */
export const laneX = (lane: Lane, side: Side) => ({ L: -3, M: 0, R: 3 })[lane] * (side === 0 ? 1 : -1);
/** +1 for the near half (side 0), -1 for the far half. */
export const zSign = (side: Side) => (side === 0 ? 1 : -1);

export type Role = 'OH' | 'MB' | 'OPP' | 'S' | 'BL' | 'BR';
export const ROLES: Role[] = ['OH', 'MB', 'OPP', 'S', 'BL', 'BR'];

export function homePos(side: Side, role: Role): THREE.Vector3 {
  const z = zSign(side);
  switch (role) {
    case 'OH': return new THREE.Vector3(laneX('L', side), 0, z * 2.2);
    case 'MB': return new THREE.Vector3(laneX('M', side), 0, z * 2.2);
    case 'OPP': return new THREE.Vector3(laneX('R', side), 0, z * 2.6);
    case 'S': return new THREE.Vector3(laneX('R', side) * 0.45, 0, z * 1.0);
    case 'BL': return new THREE.Vector3(laneX('L', side) * 0.8, 0, z * 6.5);
    case 'BR': return new THREE.Vector3(laneX('R', side) * 0.8, 0, z * 6.5);
  }
}

/** Point on a side's half: lane column in the attacker's frame, row 1 short / 2 deep. */
export function zonePos(zone: string, attacker: Side): THREE.Vector3 {
  const defender: Side = attacker === 0 ? 1 : 0;
  const col = zone[0] as Lane;
  const deep = zone[1] === '2';
  return new THREE.Vector3(laneX(col, attacker) * 0.95, 0, zSign(defender) * (deep ? 7 : 3));
}

type Pose = 'idle' | 'ready' | 'jump' | 'arms';

export interface Mannequin {
  group: THREE.Group;
  body: THREE.Group; // crouch / arch pivot at the hips
  armL: THREE.Group;
  armR: THREE.Group;
  target: THREE.Vector3;
  pose: Pose;
  poseStart: number;
  poseMs: number;
  side: Side;
  /** A body tell (setter lean, hitter approach) blended over the stance. */
  tell: BodyTell | null;
  lastTell: BodyTell | null;
  tellMix: number;
}

/** A readable body shape. Yaw is relative to facing the net; arms are raise angles. */
export interface BodyTell {
  yaw: number;
  arch: number; // negative leans back
  crouch: number; // body height scale
  armL: number;
  armR: number;
  lift: number; // small hop (jump set)
  tipArm: boolean; // hitting arm held back
}

interface Arc {
  from: THREE.Vector3;
  to: THREE.Vector3;
  start: number;
  dur: number;
  apex: number;
}

export class GreyScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
  readonly players: [Record<Role, Mannequin>, Record<Role, Mannequin>];
  readonly ball: THREE.Mesh;
  readonly ballVel = new THREE.Vector3();
  private ballMat: THREE.MeshToonMaterial;
  private ballTex = ballTextures();
  private squashUntil = 0;
  private arc: Arc | null = null;
  private wall: THREE.Group;
  private wallLevel = -1;
  private wallTargetX = 0;
  private wallSide: Side = 1;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private charClock = 0;
  private lastBallPos = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(0x070b16);
    this.scene.fog = new THREE.Fog(0x0a1220, 34, 78);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;

    // Cool blue-white arena light from above, warm bounce from the wood.
    this.scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x6a3c18, 1.3));
    const key = new THREE.DirectionalLight(0xe8f1ff, 2.2);
    key.position.set(5, 16, 7);
    this.scene.add(key);

    // Glossy warm-wood floor: clearcoat for the sheen, bloom picks up the highlights.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 56),
      new THREE.MeshPhysicalMaterial({ color: 0xb0621f, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.08 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const court = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 18),
      new THREE.MeshPhysicalMaterial({ color: 0xe0952f, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.05 }),
    );
    court.rotation.x = -Math.PI / 2;
    court.position.y = 0.004;
    this.scene.add(court);
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const line = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.01, z);
      this.scene.add(m);
    };
    line(9.1, 0.08, 0, 9); line(9.1, 0.08, 0, -9); line(0.08, 18, 4.5, 0); line(0.08, 18, -4.5, 0);
    line(9, 0.08, 0, 3); line(9, 0.08, 0, -3); line(9, 0.06, 0, 0);

    // Net, tape, posts, antennas
    const net = new THREE.Mesh(new THREE.PlaneGeometry(10, 1), new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
    net.position.set(0, 1.93, 0);
    this.scene.add(net);
    const tape = new THREE.Mesh(new THREE.BoxGeometry(10, 0.07, 0.05), toon(0xffffff));
    tape.position.set(0, 2.43, 0);
    this.scene.add(tape);
    for (const x of [-5.1, 5.1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 2.6, 12), toon(0x2458d0)); // padded blue posts
      post.position.set(x, 1.3, 0);
      this.scene.add(post);
      outline(post, 0.02);
    }
    for (const x of [-4.5, 4.5]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.8, 6), toon(0xff2a2a));
      ant.position.set(x, 2.6, 0);
      this.scene.add(ant);
    }

    // Gym from the art reference: deep green padded wall band, dark stands, navy ceiling
    // strung with long rows of small blue-white lamps that bloom into points.
    const wallMat = new THREE.MeshBasicMaterial({ color: 0x0b1a1c });
    const padMat = new THREE.MeshBasicMaterial({ color: 0x1f5a3c });
    const trimMat = new THREE.MeshBasicMaterial({ color: 0x0d2a1c });
    for (const [w, h, x, z, ry] of [[44, 14, 0, -24, 0], [44, 14, 0, 24, Math.PI], [56, 14, -20, 0, Math.PI / 2], [56, 14, 20, 0, -Math.PI / 2]] as const) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat);
      m.position.set(x, h / 2, z);
      m.rotation.y = ry;
      this.scene.add(m);
    }
    // Low padded barrier around the floor, in front of the stands.
    for (const [w, x, z, ry] of [[36, 0, -15.5, 0], [36, 0, 15.5, Math.PI], [31, -13.5, 0, Math.PI / 2], [31, 13.5, 0, -Math.PI / 2]] as const) {
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(w, 1.6), padMat);
      pad.position.set(x, 0.8, z);
      pad.rotation.y = ry;
      this.scene.add(pad);
      const trim = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.12), trimMat);
      trim.position.set(x, 1.55, z).addScaledVector(new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry)), 0.01);
      trim.rotation.y = ry;
      this.scene.add(trim);
    }
    this.addCrowd();
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(44, 56), new THREE.MeshBasicMaterial({ color: 0x0a1428 }));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = 14;
    this.scene.add(ceiling);
    const lightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xd8ecff).multiplyScalar(3.2) });
    const lampGeo = new THREE.SphereGeometry(0.08, 8, 6);
    const rows = [-10.5, -7, -3.5, 3.5, 7, 10.5];
    const per = 26;
    const lamps = new THREE.InstancedMesh(lampGeo, lightMat, rows.length * per);
    const lm = new THREE.Matrix4();
    let li = 0;
    for (const x of rows) for (let k = 0; k < per; k++) lamps.setMatrixAt(li++, lm.makeTranslation(x, 13.6, -22 + (k * 44) / (per - 1)));
    this.scene.add(lamps);

    const make = (side: Side) => {
      const out = {} as Record<Role, Mannequin>;
      for (const role of ROLES) out[role] = this.makeMannequin(side, homePos(side, role));
      return out;
    };
    this.players = [make(0), make(1)];

    this.ballMat = toon(0xffffff, { map: this.ballTex.clean });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 16), this.ballMat);
    this.ball.position.set(0, 1, 9.5);
    this.scene.add(this.ball);
    const ballInk = new THREE.Mesh(this.ball.geometry, new THREE.MeshBasicMaterial({ color: 0x08090a, side: THREE.BackSide }));
    ballInk.scale.setScalar(1.1);
    this.ball.add(ballInk);

    this.wall = new THREE.Group();
    this.scene.add(this.wall);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.45, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.camera.position.set(0, 9, 16);
    this.camera.lookAt(0, 0, -2);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  private addCrowd() {
    const geo = new THREE.CapsuleGeometry(0.28, 0.5, 2, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    // Dim, mixed-colour crowd: readable as people, far darker than the court.
    const tones = [0x2a3550, 0x4a2a2e, 0x2e4a3a, 0x50462e, 0x3a2e50, 0x303438, 0x5a3a2a];
    const n = 700;
    const crowd = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4();
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const side = i % 4;
      const row = Math.floor(rnd() * 6);
      const along = (rnd() - 0.5) * (side < 2 ? 34 : 46);
      const d = 14.2 + row * 1.1;
      const y = 0.9 + row * 0.75;
      const [x, z] = side === 0 ? [along, -d - 4] : side === 1 ? [along, d + 4] : side === 2 ? [-d, along] : [d, along];
      m.makeScale(1, 0.8 + rnd() * 0.5, 1).setPosition(x, y, z);
      crowd.setMatrixAt(i, m);
      crowd.setColorAt(i, new THREE.Color(tones[Math.floor(rnd() * tones.length)]));
    }
    this.scene.add(crowd);
  }

  private makeMannequin(side: Side, home: THREE.Vector3): Mannequin {
    const g = new THREE.Group();
    const kit = toon(KIT[side]);
    const skin = toon(0xf1d9c4);
    const shorts = toon(side === 0 ? 0x1c2a5e : 0x141416);
    const body = new THREE.Group();
    g.add(body);
    const add = (mesh: THREE.Mesh, parent: THREE.Object3D, ink = 0.03) => {
      parent.add(mesh);
      outline(mesh, ink);
      return mesh;
    };
    const legs = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.6, 4, 10), shorts), body);
    legs.position.y = 0.55;
    const torso = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.5, 4, 12), kit), body);
    torso.position.y = 1.15;
    const head = add(new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 12), skin), body, 0.025);
    head.position.y = 1.72;
    const hair = add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), toon(0x15110f)), body, 0.015);
    hair.position.y = 1.75;
    const arm = (x: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, 1.38, 0);
      body.add(pivot);
      const a = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.5, 3, 8), kit), pivot, 0.02);
      a.position.y = -0.3;
      return pivot;
    };
    const armL = arm(-0.36);
    const armR = arm(0.36);
    g.position.copy(home);
    g.rotation.y = side === 0 ? 0 : Math.PI; // face the net
    this.scene.add(g);
    return { group: g, body, armL, armR, target: home.clone(), pose: 'idle', poseStart: 0, poseMs: 0, side, tell: null, lastTell: null, tellMix: 0 };
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  reset(server: Side) {
    for (const s of [0, 1] as Side[]) for (const r of ROLES) {
      const m = this.players[s][r];
      m.target.copy(homePos(s, r));
      m.pose = 'ready';
    }
    const srv = this.players[server].BR;
    srv.target.set(laneX('R', server) * 0.8, 0, zSign(server) * 9.8);
    srv.pose = 'idle';
    this.arc = null;
    this.ball.position.set(srv.target.x, 1.3, srv.target.z - 0.4 * zSign(server));
    this.lastBallPos.copy(this.ball.position);
    this.setWall(null, 0, 1);
  }

  moveTo(side: Side, role: Role, p: THREE.Vector3) {
    this.players[side][role].target.copy(p);
  }

  /** Deep crouch, launch, full-body arch at the peak with arms spread, long hang, land. */
  jump(side: Side, role: Role, now: number, ms = 900) {
    const m = this.players[side][role];
    m.pose = 'jump';
    m.poseStart = now;
    m.poseMs = ms;
  }

  /** Arms up for a pass or set. */
  /** Show (or clear) a body tell on one player. */
  setTell(side: Side, role: Role, tell: BodyTell | null) {
    this.players[side][role].tell = tell;
  }

  arms(side: Side, role: Role, now: number, ms = 450) {
    const m = this.players[side][role];
    if (m.pose === 'jump' && now < m.poseStart + m.poseMs) return;
    m.pose = 'arms';
    m.poseStart = now;
    m.poseMs = ms;
  }

  /** Blockers slide to a lane (in the attacker's frame) and the wall grows with each stack. */
  setWall(lane: Lane | null, level: number, defender: Side) {
    const attacker: Side = defender === 0 ? 1 : 0;
    this.wallSide = defender;
    const front: Role[] = ['OH', 'MB', 'OPP'];
    if (lane === null) {
      for (const r of front) this.players[defender][r].target.copy(homePos(defender, r));
      this.wall.visible = false;
      this.wallLevel = -1;
      return;
    }
    const x = laneX(lane, attacker);
    this.wallTargetX = x;
    const z = zSign(defender) * 0.6;
    front.forEach((r, i) => this.players[defender][r].target.set(x + (i - 1) * 0.55 * Math.min(level, 2) * 0.6, 0, z));
    if (level !== this.wallLevel) {
      this.wall.clear();
      const hands = level + 1;
      const mat = toon(KIT[defender]);
      const ink = new THREE.MeshBasicMaterial({ color: 0x08090a, side: THREE.BackSide });
      for (let i = 0; i < hands; i++) {
        const h = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.5 + level * 0.12, 0.1), mat);
        h.position.set((i - (hands - 1) / 2) * 0.4, 2.75 + level * 0.12, zSign(defender) * 0.15);
        const shell = new THREE.Mesh(h.geometry, ink);
        shell.scale.setScalar(1.14);
        h.add(shell);
        this.wall.add(h);
      }
      this.wallLevel = level;
    }
    this.wall.visible = true;
  }

  wallAnchor(): THREE.Vector3 {
    return new THREE.Vector3(this.wall.position.x, 3.5 + Math.max(this.wallLevel, 0) * 0.15, zSign(this.wallSide) * 0.2);
  }

  /** Throw the ball along an arc from wherever it is now. */
  throwBall(to: THREE.Vector3, now: number, dur: number, apex: number) {
    this.arc = { from: this.ball.position.clone(), to: to.clone(), start: now, dur: Math.max(60, dur), apex };
  }

  /** Squash the ball into an ellipse at contact. */
  squash(now: number) {
    this.squashUntil = now + 90;
  }

  /** Advance characters (stepped at 12 fps), ball and wall. `now` is presentation time. */
  update(now: number, dt: number) {
    this.charClock += dt;
    const step = 1 / CHAR_FPS;
    if (this.charClock >= step) {
      const sdt = this.charClock;
      this.charClock %= step;
      for (const side of this.players) for (const r of ROLES) this.poseMannequin(side[r], now, sdt);
    }
    this.wall.position.x += (this.wallTargetX - this.wall.position.x) * Math.min(1, dt * 10);

    if (this.arc) {
      const a = this.arc;
      const k = Math.min(1, (now - a.start) / a.dur);
      this.ball.position.lerpVectors(a.from, a.to, k);
      this.ball.position.y += Math.sin(k * Math.PI) * a.apex;
      if (k >= 1) this.arc = null;
    }
    if (dt > 0) this.ballVel.copy(this.ball.position).sub(this.lastBallPos).divideScalar(dt);
    this.lastBallPos.copy(this.ball.position);

    // Stretch along the flight, squash at contact, hatch the panels when fast.
    const speed = this.ballVel.length();
    if (now < this.squashUntil) {
      this.ball.scale.set(1.45, 0.6, 1.45);
      this.ball.quaternion.identity();
    } else if (speed > 1) {
      const stretch = 1 + Math.min(speed * 0.025, 0.7);
      this.ball.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
      this.ball.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.ballVel.clone().normalize());
    } else {
      this.ball.scale.setScalar(1);
      this.ball.rotation.y += dt * 2;
    }
    const map = speed > 9 ? this.ballTex.hatched : this.ballTex.clean;
    if (this.ballMat.map !== map) {
      this.ballMat.map = map;
      this.ballMat.needsUpdate = true;
    }
  }

  private poseMannequin(m: Mannequin, now: number, dt: number) {
    const g = m.group;
    const k = Math.min(1, dt * 9);
    g.position.x += (m.target.x - g.position.x) * k;
    g.position.z += (m.target.z - g.position.z) * k;
    let crouch = m.pose === 'ready' ? 0.92 : 1;
    let arch = 0;
    let armUp = m.pose === 'ready' ? 0.5 : 0.15;
    let y = 0;
    const t = m.poseMs ? (now - m.poseStart) / m.poseMs : 1;
    if (m.pose === 'jump' && t < 1) {
      if (t < 0.18) {
        crouch = 0.72; // deep crouch
        armUp = -0.6; // arms swung back
      } else {
        const air = (t - 0.18) / 0.82;
        // Fast rise, long hang near the top, quick drop.
        y = 1.15 * Math.sin(Math.min(1, air * 1.6) * Math.PI * 0.5) * (air > 0.8 ? (1 - air) / 0.2 : 1);
        arch = air > 0.25 && air < 0.7 ? -0.35 : -0.1;
        armUp = air < 0.7 ? 2.9 : 1.2;
      }
    } else if (m.pose === 'arms' && t < 1) {
      armUp = 2.4;
    } else if (m.pose === 'jump' || m.pose === 'arms') {
      m.pose = 'ready';
    }
    let armL = armUp;
    let armR = armUp;
    // Tells snap in fast (they are information) and fade out gently.
    if (m.tell) m.lastTell = m.tell;
    m.tellMix += ((m.tell ? 1 : 0) - m.tellMix) * Math.min(1, dt * (m.tell ? 16 : 6));
    const T = m.lastTell;
    const mix = T ? m.tellMix : 0;
    const airborne = m.pose === 'jump' && t < 1;
    if (T && mix > 0.001) {
      if (!airborne) {
        crouch += (T.crouch - crouch) * mix;
        arch += (T.arch - arch) * mix;
        armL += (T.armL - armL) * mix;
        armR += (T.armR - armR) * mix;
        y += T.lift * mix;
      } else if (T.tipArm && mix > 0.5) armR = Math.min(armR, 1.3);
    }
    g.position.y = y;
    m.body.scale.y = crouch;
    m.body.rotation.x = arch;
    m.body.rotation.y = T ? T.yaw * mix : 0;
    m.armL.rotation.x = -armL;
    m.armR.rotation.x = -armR;
    m.armL.rotation.z = arch ? -0.5 : -0.1;
    m.armR.rotation.z = arch ? 0.5 : 0.1;
  }

  render() {
    // Lights flare when the camera looks up at them.
    const up = this.camera.getWorldDirection(new THREE.Vector3()).y;
    this.bloom.strength = Math.min(0.85, 0.3 + Math.max(0, up) * 0.7);
    this.composer.render();
  }

  /** Project a world point to CSS pixels. */
  project(p: THREE.Vector3, cam: THREE.Camera = this.camera): { x: number; y: number; visible: boolean; dist: number } {
    const v = p.clone().project(cam);
    return {
      x: (v.x * 0.5 + 0.5) * innerWidth,
      y: (-v.y * 0.5 + 0.5) * innerHeight,
      visible: v.z < 1 && v.z > -1,
      dist: cam.position.distanceTo(p),
    };
  }

  /** Ball and player positions, for replays. */
  snapshot(): number[] {
    const out = [this.ball.position.x, this.ball.position.y, this.ball.position.z];
    for (const side of this.players) for (const r of ROLES) {
      const p = side[r].group.position;
      out.push(p.x, p.y, p.z);
    }
    return out;
  }

  restore(s: number[]) {
    this.ball.position.set(s[0], s[1], s[2]);
    let i = 3;
    for (const side of this.players) for (const r of ROLES) {
      side[r].group.position.set(s[i], s[i + 1], s[i + 2]);
      i += 3;
    }
  }
}
