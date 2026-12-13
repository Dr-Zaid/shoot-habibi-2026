import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SIM } from '../../sim/config';

// Scene axes. Each pair is a diagonal, so Medium lights the player from opposite ends.
const x = SIM.pitch.length / 2 + 24;
const z = SIM.pitch.width / 2 + 23;
const height = 52;
export const lamps = [
  new THREE.Vector3(x, height, z), new THREE.Vector3(-x, height, -z),
  new THREE.Vector3(-x, height, z), new THREE.Vector3(x, height, -z),
];

/** The light of a lamp, and the glow of the sky that fills in the shadows: the turf works its own light out from these (turf.ts). */
// Preserve exposure at midfield while allowing more falloff toward the far corner.
export const LAMP_DECAY = 1.32;
export const LAMP_POWER = 165 * lamps[0]!.length() ** (LAMP_DECAY - 1);
export const SKY = 0xb8d6ff;
export const SKY_POWER = 1.18;
/** People and goals get most of that from the picture of the stadium (surroundings.ts); this is the even rest,
 * warm from below so that skin does not turn green over the grass. */
const FILL_POWER = 0.62;
export const lampColour = (lamp: THREE.Vector3): THREE.Color => new THREE.Color(lamp.z > 0 ? 0xfff5e9 : 0xe2efff);

/** Build one trussed mast with a pair of tilted lamp banks. The steel is one mesh, the glowing lenses another: they shine by themselves. */
function tower(): { steel: THREE.BufferGeometry; lenses: THREE.BufferGeometry } {
  const parts: THREE.BufferGeometry[] = [], lenses: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const steel = 0x63768c;
  const dark = 0x283545;
  function part(geo: THREE.BufferGeometry, hex: number): void {
    const colour = new THREE.Color(hex);
    const colours = new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3), 3);
    for (let i = 0; i < colours.count; i++) colours.setXYZ(i, colour.r, colour.g, colour.b);
    geo.setAttribute('color', colours);
    parts.push(geo);
  }
  function beam(a: THREE.Vector3, b: THREE.Vector3, width: number, colour: number): void {
    const mid = a.clone().lerp(b, 0.5);
    const rot = new THREE.Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize());
    part(new THREE.BoxGeometry(width, a.distanceTo(b), width).applyQuaternion(rot).translate(mid.x, mid.y, mid.z), colour);
  }

  part(new THREE.BoxGeometry(4.3, 1.2, 4.3).translate(0, 0.55, 0), dark);
  const corner = (i: number, row: number) => {
    const r = 1.6 - row * 0.09;
    return new THREE.Vector3(i % 4 < 2 ? r : -r, 1 + row * (height - 4) / 10, i % 4 === 0 || i % 4 === 3 ? r : -r);
  };
  for (let i = 0; i < 4; i++) {
    beam(corner(i, 0), corner(i, 10), 0.23, steel);
    for (let j = 0; j < 10; j++) {
      beam(corner(i, j), corner(i + 1, j), 0.11, dark);
      beam(corner(i, j), corner(i + 1, j + 1), 0.11, steel);
      beam(corner(i + 1, j), corner(i, j + 1), 0.11, dark);
    }
  }
  part(new THREE.BoxGeometry(6, 0.3, 2.7).translate(0, height - 3, 0), steel);
  const tilt = Math.atan2(height, Math.hypot(x, z));
  const panel = (geo: THREE.BufferGeometry, colour: number) => part(geo.rotateX(tilt).translate(0, height, 0), colour);
  for (const side of [-1, 1]) {
    part(new THREE.BoxGeometry(0.35, 3, 0.4).translate(side * 2, height - 1.5, 0), steel);
    panel(new THREE.BoxGeometry(4.7, 3.9, 0.55).translate(side * 2.5, 0, 0), dark);
    for (let col = 0; col < 5; col++) for (let row = 0; row < 4; row++) {
      const u = side * (0.7 + col * 0.9);
      const v = (row - 1.5) * 0.91;
      panel(new THREE.CylinderGeometry(0.44, 0.39, 0.24, 12).rotateX(Math.PI / 2).translate(u, v, 0.39), 0x97bad3);
      lenses.push(new THREE.CircleGeometry(0.375, 12).translate(u, v, 0.52).rotateX(tilt).translate(0, height, 0));
    }
  }
  return { steel: mergeGeometries(parts), lenses: mergeGeometries(lenses) };
}

export function addFloodlights(scene: THREE.Scene): void {
  const mast = tower();
  const shine = new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 9.8, 10.2), fog: false });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [r, alpha] of [[0, 1], [.19, .64], [.38, .18], [.72, .034], [1, 0]] as const)
    gradient.addColorStop(r, `rgba(255,255,255,${alpha})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const glow = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .23, roughness: .47 });
  scene.add(new THREE.HemisphereLight(0xc4d8f5, 0x75604f, FILL_POWER));
  for (const pos of lamps) {
    const mesh = new THREE.Mesh(mast.steel, material);
    mesh.name = 'Floodlight';
    mesh.add(Object.assign(new THREE.Mesh(mast.lenses, shine), { name: 'Floodlight' }));
    mesh.position.set(pos.x, 0, pos.z);
    mesh.lookAt(0, 0, 0);
    const lamp = new THREE.PointLight(lampColour(pos), LAMP_POWER, 0, LAMP_DECAY);
    lamp.position.copy(pos);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: 0xbfe6ff,
    }));
    halo.position.copy(pos).multiplyScalar(.98);
    halo.scale.set(28, 21, 1);
    const inward = pos.clone().normalize().negate();
    const eye = new THREE.Vector3();
    halo.onBeforeRender = (_renderer, _scene, camera) => {
      const facing = eye.subVectors(camera.position, pos).normalize().dot(inward);
      halo.material.opacity = .045 + .65 * THREE.MathUtils.smoothstep(facing, -.15, .7);
    };
    scene.add(mesh, lamp, halo);
  }
}
