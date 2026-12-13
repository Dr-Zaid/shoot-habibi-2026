/** Test page for tools/teams-sheets.mjs: all 16 kits on the existing player body (front, back, three-quarter), and flat shirts. Not shipped. */
import * as THREE from 'three';
import { TEAMS } from '../../src/data/teams';
import { makePose, restPose } from '../../src/motion';
import { buildCharacter, SKIN_TONES, type Character } from '../../src/render/character';
import { applyKitPattern, drawShirt, kitColours, resolveKits, type MatchLook } from '../../src/render/kits';

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(canvas.width, canvas.height, false);
renderer.setClearColor(0x2a313b);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = false;
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(6, 9, 3);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const GAP = 1.2;
const LOOKS = [SKIN_TONES.tan, SKIN_TONES.light, SKIN_TONES.brown, SKIN_TONES.fair, SKIN_TONES.olive, SKIN_TONES.deep, SKIN_TONES.tan, SKIN_TONES.light];
const rows: { holder: THREE.Group; body: Character }[][] = [[], []];
TEAMS.forEach((team, col) => {
  (['home', 'away'] as const).forEach((which, r) => {
    const kit = team.kits[which];
    const look: MatchLook = {
      skin: LOOKS[col] as string,
      hair: 'short',
      hairColour: '#2b1b12',
      beard: 'none',
      build: 1,
      height: 1.8,
      kit: kitColours(kit, '#14161b'),
      number: [10, 9, 8, 7, 11, 6, 4, 5][col] as number,
    };
    if (kit.pattern !== 'plain') look.shirtPattern = { pattern: kit.pattern, main: kit.main, second: kit.second };
    const body = buildCharacter(look);
    applyKitPattern(body);
    const pose = makePose(body.skeleton.count);
    restPose(body.skeleton, pose);
    body.applyPose(pose);
    const holder = new THREE.Group();
    holder.add(body.root);
    holder.position.set(0, 0, (col - 3.5) * GAP * -1); // sim y = (col - 3.5) * GAP is three z = -y
    scene.add(holder);
    (rows[r] as { holder: THREE.Group; body: Character }[]).push({ holder, body });
  });
});

const camera = new THREE.PerspectiveCamera(19, 1, 0.1, 100);
/** `close`: a 4 x 4 grid of head-to-waist portraits (home row, away row, for teams 1 to 4 then 5 to 8); else all eight teams in two rows, full length. */
function render(yaw: number, close = false): void {
  const cw = canvas.width;
  const ch = canvas.height;
  renderer.setScissorTest(true);
  renderer.setClearColor(0x2a313b);
  renderer.clear();
  const cols = close ? 4 : 8;
  const gridRows = close ? 4 : 2;
  const cellW = cw / cols;
  const cellH = ch / gridRows;
  rows.forEach((row) => row.forEach(({ holder }) => { holder.visible = false; holder.rotation.y = yaw; }));
  for (let gr = 0; gr < gridRows; gr++) {
    for (let gc = 0; gc < cols; gc++) {
      const team = close ? (gr >= 2 ? 4 : 0) + gc : gc;
      const which = close ? gr % 2 : gr;
      rows.forEach((row, rr) => row.forEach(({ holder }, i) => { holder.visible = rr === which && i === team; }));
      renderer.setViewport(gc * cellW, ch - (gr + 1) * cellH, cellW, cellH);
      renderer.setScissor(gc * cellW, ch - (gr + 1) * cellH, cellW, cellH);
      camera.aspect = cellW / cellH;
      const z = (team - 3.5) * GAP * -1;
      if (close) {
        camera.fov = 21;
        camera.position.set(3.4, 1.28, z);
        camera.lookAt(0, 1.22, z);
      } else {
        camera.fov = 22;
        camera.position.set(6.2, 1.0, z);
        camera.lookAt(0, 0.9, z);
      }
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    }
  }
}

const flat = document.getElementById('flat') as HTMLCanvasElement;
function drawFlat(): void {
  const g = flat.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#1b1f26';
  g.fillRect(0, 0, flat.width, flat.height);
  TEAMS.forEach((team, col) => {
    (['home', 'away'] as const).forEach((which, r) => {
      const x = 20 + col * 295;
      const y = 14 + r * 370;
      drawShirt(g, team.kits[which], x, y, 260);
      g.fillStyle = '#dde3ea';
      g.font = '15px Helvetica, Arial, sans-serif';
      g.fillText(`${team.name} ${which}`, x, y + 318);
      // the same shirt small, for how a menu would show it
      drawShirt(g, team.kits[which], x + 200, y + 296, 56);
    });
  });
}
drawFlat();
render(0);
(window as unknown as Record<string, unknown>).__sheet = { render, matches: resolveKits, resize: (w: number, h: number) => renderer.setSize(w, h, false) };
(window as unknown as Record<string, unknown>).__ready = true;
