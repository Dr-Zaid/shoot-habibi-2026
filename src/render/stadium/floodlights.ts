import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SIM } from '../../sim/config';

// Scene axes. Each pair is a diagonal, so Medium lights the player from opposite ends.
const x = SIM.pitch.length / 2 + 10;
const z = SIM.pitch.width / 2 + 10;
const height = 52;
export const lamps = [
  new THREE.Vector3(x, height, z), new THREE.Vector3(-x, height, -z),
  new THREE.Vector3(-x, height, z), new THREE.Vector3(x, height, -z),
];

/** Build one trussed mast with a pair of tilted lamp banks. Bake the steel and lenses into a single static mesh. */
function tower(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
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
      panel(new THREE.CircleGeometry(0.375, 12).translate(u, v, 0.52), 0xf3fcff);
    }
  }
  return mergeGeometries(parts);
}

export function addFloodlights(scene: THREE.Scene): void {
  const mast = tower();
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  scene.add(new THREE.HemisphereLight(0xc2d6ff, 0x426046, 0.95));
  for (const pos of lamps) {
    const mesh = new THREE.Mesh(mast, material);
    mesh.position.set(pos.x, 0, pos.z);
    mesh.lookAt(0, 0, 0);
    const lamp = new THREE.PointLight(pos.z > 0 ? 0xfff5e9 : 0xe2efff, 124, 0, 1);
    lamp.position.copy(pos);
    scene.add(mesh, lamp);
  }
}
