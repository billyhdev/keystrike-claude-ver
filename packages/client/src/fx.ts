// Drawn-looking effects on a 2D layer over the 3D scene: impact bursts, tick marks, gold sparks,
// speed streaks and the inverted flash. Intensity scales with the grade of the touch.
import type { Grade } from '@keystrike/shared';

interface Burst { x: number; y: number; born: number; frames: number; size: number; seed: number }
interface Ticks { x: number; y: number; born: number; ms: number }
interface Spark { x: number; y: number; vx: number; vy: number; born: number; life: number; size: number }

export class Fx {
  private ctx: CanvasRenderingContext2D;
  private bursts: Burst[] = [];
  private ticks: Ticks[] = [];
  private sparks: Spark[] = [];
  private speed = 0; // 0..1 horizontal streak strength
  private speedDir = 1;
  private streaks: { y: number; x: number; len: number; w: number }[] = [];
  private frame = 0;

  constructor(private canvas: HTMLCanvasElement, private app: HTMLElement) {
    this.ctx = canvas.getContext('2d')!;
    const fit = () => {
      canvas.width = innerWidth * devicePixelRatio;
      canvas.height = innerHeight * devicePixelRatio;
      this.ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    };
    fit();
    addEventListener('resize', fit);
  }

  /** A contact. Hard contacts burst; soft contacts tick. C grades only ever tick. */
  impact(at: { x: number; y: number }, hard: boolean, grade: Grade | null) {
    const now = performance.now();
    const g = grade ?? 'B';
    if (!hard || g === 'C' || g === 'MISS') {
      this.ticks.push({ x: at.x, y: at.y, born: now, ms: 140 });
      return;
    }
    const size = g === 'S' ? 170 : g === 'A' ? 120 : 85;
    this.bursts.push({ x: at.x, y: at.y, born: this.frame, frames: g === 'S' ? 3 : 2, size, seed: Math.random() * 1000 });
    const n = g === 'S' ? 34 : g === 'A' ? 18 : 8;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 140 + Math.random() * 380;
      this.sparks.push({ x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, born: now, life: 500 + Math.random() * 500, size: 1.5 + Math.random() * 2.5 });
    }
    if (g === 'S') this.invert();
  }

  /** Two-frame inverted flash. */
  invert() {
    this.app.classList.add('invert');
    let n = 0;
    const off = () => (++n >= 2 ? this.app.classList.remove('invert') : requestAnimationFrame(off));
    requestAnimationFrame(off);
  }

  /** Horizontal speed streaks behind fast travel (0 turns them off). */
  setSpeed(strength: number, dir = 1) {
    this.speed = strength;
    this.speedDir = dir;
  }

  draw(dt: number) {
    this.frame++;
    const c = this.ctx;
    const W = innerWidth;
    const H = innerHeight;
    c.clearRect(0, 0, W, H);
    const now = performance.now();

    // Speed: the background streaks into horizontal blur.
    if (this.speed > 0.01) {
      while (this.streaks.length < 40) this.streaks.push({ y: Math.random() * H, x: Math.random() * W, len: 80 + Math.random() * 260, w: 1 + Math.random() * 3 });
      c.strokeStyle = `rgba(235, 245, 255, ${0.22 * this.speed})`;
      for (const s of this.streaks) {
        s.x += this.speedDir * 2600 * dt * (0.6 + s.w / 3);
        if (s.x > W + s.len) s.x = -s.len;
        if (s.x < -s.len) s.x = W + s.len;
        c.lineWidth = s.w;
        c.beginPath();
        c.moveTo(s.x, s.y);
        c.lineTo(s.x + s.len, s.y);
        c.stroke();
      }
    }

    // Impact bursts: jagged white and pale-blue spikes for two or three frames.
    this.bursts = this.bursts.filter((b) => this.frame - b.born < b.frames);
    for (const b of this.bursts) {
      let seed = b.seed;
      const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
      const spikes = 16;
      for (const [col, scale] of [['#bfe6ff', 1.15], ['#ffffff', 0.8]] as const) {
        c.fillStyle = col;
        c.beginPath();
        for (let i = 0; i <= spikes * 2; i++) {
          const a = (i / (spikes * 2)) * Math.PI * 2;
          const r = (i % 2 === 0 ? b.size * (0.6 + rnd() * 0.7) : b.size * 0.18) * scale;
          c.lineTo(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r);
        }
        c.closePath();
        c.fill();
      }
      c.strokeStyle = '#0b0b10';
      c.lineWidth = 2;
      c.stroke();
    }

    // Tick marks around the hands for soft contacts.
    this.ticks = this.ticks.filter((t) => now - t.born < t.ms);
    c.strokeStyle = '#ffffff';
    c.lineWidth = 3;
    c.lineCap = 'round';
    for (const t of this.ticks) {
      const k = (now - t.born) / t.ms;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.3;
        const r0 = 18 + k * 14;
        c.beginPath();
        c.moveTo(t.x + Math.cos(a) * r0, t.y + Math.sin(a) * r0);
        c.lineTo(t.x + Math.cos(a) * (r0 + 12), t.y + Math.sin(a) * (r0 + 12));
        c.stroke();
      }
    }

    // Gold sparks scatter, then hang in the air.
    this.sparks = this.sparks.filter((s) => now - s.born < s.life);
    for (const s of this.sparks) {
      const drag = Math.pow(0.004, dt);
      s.vx *= drag;
      s.vy *= drag;
      s.vy += 30 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const a = 1 - (now - s.born) / s.life;
      c.fillStyle = `rgba(255, ${190 + Math.floor(a * 50)}, 60, ${a})`;
      c.beginPath();
      c.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      c.fill();
    }
  }
}
