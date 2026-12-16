// Grey-box 3D scene: court, net, mannequins, ball, block wall. No art, no shaders yet (milestone 2).
import * as THREE from 'three';
import type { Lane, Side } from '@keystrike/shared';

export const KIT = [0xff7a1a, 0x1ec8c8]; // side 0 (you), side 1 (bot)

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

interface Mannequin {
  group: THREE.Group;
  target: THREE.Vector3;
  jumpUntil: number;
  jumpStart: number;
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
  readonly camera = new THREE.PerspectiveCamera(48, 1, 0.1, 200);
  readonly players: [Record<Role, Mannequin>, Record<Role, Mannequin>];
  readonly ball: THREE.Mesh;
  private arc: Arc | null = null;
  private wall: THREE.Group;
  private wallLevel = -1;
  private wallX = 0;
  private wallTargetX = 0;
  private wallSide: Side = 1;
  private camShake = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene.background = new THREE.Color(0x1d2a24);
    this.scene.fog = new THREE.Fog(0x1d2a24, 30, 70);

    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2a1a, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(4, 14, 6);
    this.scene.add(sun);

    // Floor and court
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 50), new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.55 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const court = new THREE.Mesh(new THREE.PlaneGeometry(9, 18), new THREE.MeshStandardMaterial({ color: 0xb9814a, roughness: 0.4 }));
    court.rotation.x = -Math.PI / 2;
    court.position.y = 0.005;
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

    // Net
    const net = new THREE.Mesh(new THREE.BoxGeometry(10, 1, 0.03), new THREE.MeshStandardMaterial({ color: 0x111111, transparent: true, opacity: 0.55 }));
    net.position.set(0, 1.93, 0);
    this.scene.add(net);
    const tape = new THREE.Mesh(new THREE.BoxGeometry(10, 0.07, 0.05), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    tape.position.set(0, 2.43, 0);
    this.scene.add(tape);
    for (const x of [-5.1, 5.1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6), new THREE.MeshStandardMaterial({ color: 0xcccccc }));
      post.position.set(x, 1.3, 0);
      this.scene.add(post);
    }

    // Walls (dark green) and crowd silhouettes
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x173a2a });
    for (const [w, h, x, z, ry] of [[40, 8, 0, -22, 0], [50, 8, -18, 0, Math.PI / 2], [50, 8, 18, 0, -Math.PI / 2]] as const) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat);
      m.position.set(x, h / 2, z);
      m.rotation.y = ry;
      this.scene.add(m);
    }

    const make = (side: Side) => {
      const out = {} as Record<Role, Mannequin>;
      for (const role of ROLES) {
        const g = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: KIT[side], roughness: 0.6 });
        const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.0, 4, 10), mat);
        body.position.y = 0.85;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), new THREE.MeshStandardMaterial({ color: 0xe8d8c8 }));
        head.position.y = 1.72;
        const arms = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.12), mat);
        arms.position.y = 1.3;
        g.add(body, head, arms);
        const home = homePos(side, role);
        g.position.copy(home);
        this.scene.add(g);
        out[role] = { group: g, target: home.clone(), jumpUntil: 0, jumpStart: 0 };
      }
      return out;
    };
    this.players = [make(0), make(1)];

    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 14), new THREE.MeshStandardMaterial({ color: 0xfff2a8, emissive: 0x332200 }));
    this.ball.position.set(0, 1, 9.5);
    this.scene.add(this.ball);

    this.wall = new THREE.Group();
    this.scene.add(this.wall);

    this.camera.position.set(0, 15, 14);
    this.camera.lookAt(0, 0, -2.6);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  reset(server: Side) {
    for (const s of [0, 1] as Side[]) for (const r of ROLES) this.players[s][r].target.copy(homePos(s, r));
    const srv = this.players[server].BR;
    srv.target.set(laneX('R', server) * 0.8, 0, zSign(server) * 9.8);
    this.arc = null;
    this.ball.position.set(srv.target.x, 1.6, srv.target.z);
    this.setWall(null, 0, 1);
  }

  moveTo(side: Side, role: Role, p: THREE.Vector3) {
    this.players[side][role].target.copy(p);
  }

  jump(side: Side, role: Role, now: number, ms = 900) {
    const m = this.players[side][role];
    m.jumpStart = now;
    m.jumpUntil = now + ms;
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
      const mat = new THREE.MeshStandardMaterial({ color: KIT[defender], transparent: true, opacity: 0.85 });
      for (let i = 0; i < hands; i++) {
        const h = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.5 + level * 0.12, 0.12), mat);
        h.position.set((i - (hands - 1) / 2) * 0.42, 2.75 + level * 0.12, zSign(defender) * 0.15);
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

  shake(amount = 0.12) {
    this.camShake = Math.max(this.camShake, amount);
  }

  render(now: number, dt: number) {
    for (const side of this.players)
      for (const r of ROLES) {
        const m = side[r];
        const g = m.group;
        g.position.x += (m.target.x - g.position.x) * Math.min(1, dt * 8);
        g.position.z += (m.target.z - g.position.z) * Math.min(1, dt * 8);
        if (now < m.jumpUntil) {
          const k = (now - m.jumpStart) / (m.jumpUntil - m.jumpStart);
          g.position.y = Math.sin(k * Math.PI) * 1.1;
        } else g.position.y = 0;
      }
    this.wall.position.x += (this.wallTargetX - this.wall.position.x) * Math.min(1, dt * 10);

    if (this.arc) {
      const a = this.arc;
      const k = Math.min(1, (now - a.start) / a.dur);
      this.ball.position.lerpVectors(a.from, a.to, k);
      this.ball.position.y += Math.sin(k * Math.PI) * a.apex;
      if (k >= 1) this.arc = null;
    }

    const base = new THREE.Vector3(0, 15, 14);
    if (this.camShake > 0.001) {
      base.x += (Math.random() - 0.5) * this.camShake;
      base.y += (Math.random() - 0.5) * this.camShake;
      this.camShake *= Math.pow(0.002, dt);
    }
    this.camera.position.copy(base);
    this.camera.lookAt(0, 0, -2.6);
    this.renderer.render(this.scene, this.camera);
  }

  /** Project a world point to CSS pixels. */
  project(p: THREE.Vector3): { x: number; y: number; visible: boolean } {
    const v = p.clone().project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, visible: v.z < 1 };
  }
}
