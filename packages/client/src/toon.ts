// Cel-shading helpers: two-tone toon materials with a hard shadow edge, and inverted-hull ink outlines.
import * as THREE from 'three';

let gradient: THREE.DataTexture | null = null;

/** Two tones only: one hard shadow step. */
export function toonGradient(): THREE.DataTexture {
  if (gradient) return gradient;
  const data = new Uint8Array([110, 110, 110, 255, 255, 255, 255, 255]);
  gradient = new THREE.DataTexture(data, 2, 1, THREE.RGBAFormat);
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.generateMipmaps = false;
  gradient.needsUpdate = true;
  return gradient;
}

export function toon(color: THREE.ColorRepresentation, opts: THREE.MeshToonMaterialParameters = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...opts });
}

const inkMat = new THREE.MeshBasicMaterial({ color: 0x08090a, side: THREE.BackSide });

/** Add a black back-face shell around a mesh. In world units, so the line thickens as the camera gets close. */
export function outline(mesh: THREE.Mesh, thickness = 0.035): THREE.Mesh {
  const geo = mesh.geometry.clone();
  // Push each vertex out along its normal.
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, pos.getX(i) + nor.getX(i) * thickness, pos.getY(i) + nor.getY(i) * thickness, pos.getZ(i) + nor.getZ(i) * thickness);
  }
  const shell = new THREE.Mesh(geo, inkMat);
  shell.position.copy(mesh.position);
  shell.rotation.copy(mesh.rotation);
  shell.scale.copy(mesh.scale);
  shell.renderOrder = -1;
  mesh.parent?.add(shell);
  return shell;
}

/** Ball texture: flat panels, plus a dry-brush hatch version used while the ball is moving fast. */
export function ballTextures(): { clean: THREE.CanvasTexture; hatched: THREE.CanvasTexture } {
  const make = (hatch: boolean) => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d')!;
    const bands = ['#fff4c2', '#2a6fdb', '#fff4c2', '#ffd23a', '#fff4c2', '#2a6fdb'];
    bands.forEach((col, i) => {
      g.fillStyle = col;
      g.fillRect(0, (i * 128) / bands.length, 256, 128 / bands.length + 1);
    });
    g.strokeStyle = '#0b0b0b';
    g.lineWidth = 3;
    for (let i = 1; i < bands.length; i++) {
      g.beginPath();
      g.moveTo(0, (i * 128) / bands.length);
      g.lineTo(256, (i * 128) / bands.length);
      g.stroke();
    }
    if (hatch) {
      // Rough dry-brush strokes across the panels.
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      g.strokeStyle = 'rgba(20, 20, 30, 0.55)';
      for (let i = 0; i < 90; i++) {
        const x = rnd() * 256;
        const y = rnd() * 128;
        g.lineWidth = 0.6 + rnd() * 1.8;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 18 + rnd() * 30, y + (rnd() - 0.5) * 6);
        g.stroke();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { clean: make(false), hatched: make(true) };
}
