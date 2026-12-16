// Option previews: every word the player can type shows what it does in the scene, in the word's own
// colour: the ball's path, where it lands, which lane of the net, and which zones the block has closed.
import * as THREE from 'three';

export const OPTION_COLORS = [0xffd23a, 0x4fe0e0, 0xff5fa2, 0x8cff6a, 0xb58cff, 0xff9a3a, 0xffffff];
export const cssColor = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

export interface Preview {
  key: string;
  color: number;
  path?: { from: THREE.Vector3; to: THREE.Vector3; apex: number };
  ring?: THREE.Vector3; // landing spot on the floor
  column?: THREE.Vector3; // a lane on the net
  cross?: THREE.Vector3; // a closed zone
  state: 'idle' | 'locked' | 'dim';
}

interface Built {
  group: THREE.Group;
  mats: THREE.MeshBasicMaterial[];
  sig: string;
}

export class Previews {
  private built = new Map<string, Built>();
  readonly root = new THREE.Group();

  constructor(scene: THREE.Scene) {
    scene.add(this.root);
  }

  set(items: Preview[], now: number) {
    const keep = new Set<string>();
    for (const it of items) {
      keep.add(it.key);
      const sig = JSON.stringify([it.color, it.path?.from, it.path?.to, it.ring, it.column, it.cross]);
      let b = this.built.get(it.key);
      if (!b || b.sig !== sig) {
        if (b) this.dispose(b);
        b = this.build(it, sig);
        this.built.set(it.key, b);
      }
      const pulse = 0.75 + 0.25 * Math.sin(now / 160);
      const op = it.state === 'locked' ? 0.95 : it.state === 'dim' ? 0.12 : 0.55 * pulse;
      for (const m of b.mats) m.opacity = op * ((m.userData.k as number) ?? 1);
    }
    for (const [k, b] of this.built) {
      if (!keep.has(k)) {
        this.dispose(b);
        this.built.delete(k);
      }
    }
  }

  private mat(color: number, k = 1) {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, opacity: 0.5, side: THREE.DoubleSide });
    m.userData.k = k;
    return m;
  }

  private build(it: Preview, sig: string): Built {
    const g = new THREE.Group();
    const mats: THREE.MeshBasicMaterial[] = [];
    if (it.path) {
      const { from, to, apex } = it.path;
      const mid = from.clone().lerp(to, 0.5);
      mid.y = Math.max(from.y, to.y) + apex * 2; // quadratic control point so the curve peaks near the apex
      const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
      // Dashed tube: short segments along the curve.
      const m = this.mat(it.color);
      mats.push(m);
      const n = 22;
      for (let i = 0; i < n; i += 2) {
        const seg = new THREE.CatmullRomCurve3(curve.getPoints(40).slice(Math.floor((i / n) * 40), Math.floor(((i + 1) / n) * 40) + 1));
        g.add(new THREE.Mesh(new THREE.TubeGeometry(seg, 4, 0.045, 6, false), m));
      }
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.35, 10), m);
      head.position.copy(to);
      const dir = to.clone().sub(curve.getPoint(0.95)).normalize();
      head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      g.add(head);
    }
    if (it.ring) {
      const m = this.mat(it.color, 1.1);
      mats.push(m);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.8, 32), m);
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(it.ring).setY(0.03);
      g.add(ring);
      const fill = this.mat(it.color, 0.35);
      mats.push(fill);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 32), fill);
      disc.rotation.x = -Math.PI / 2;
      disc.position.copy(it.ring).setY(0.025);
      g.add(disc);
    }
    if (it.column) {
      // A see-through frame: you must be able to read their setter through it.
      const m = this.mat(it.color, 0.16);
      mats.push(m);
      const col = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.6, 0.06), m);
      col.position.copy(it.column);
      g.add(col);
      const edge = this.mat(it.color, 1.2);
      mats.push(edge);
      for (const [w, h, x, y] of [[2.2, 0.08, 0, 0.8], [0.06, 1.6, -1.07, 0], [0.06, 1.6, 1.07, 0]] as const) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), edge);
        bar.position.copy(it.column).add(new THREE.Vector3(x, y, 0));
        g.add(bar);
      }
    }
    if (it.cross) {
      const m = this.mat(0xff3b3b, 1.4);
      mats.push(m);
      for (const a of [Math.PI / 4, -Math.PI / 4]) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.2), m);
        bar.rotation.x = -Math.PI / 2;
        bar.rotation.z = a;
        bar.position.copy(it.cross).setY(0.035);
        g.add(bar);
      }
    }
    this.root.add(g);
    return { group: g, mats, sig };
  }

  private dispose(b: Built) {
    this.root.remove(b.group);
    b.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of b.mats) m.dispose();
  }
}
