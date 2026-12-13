/**
 * The line-up room: any of the realistic players, in any pose, under the match's own floodlights or a portrait light, drawn into one
 * big picture. Only for judging them: tools/people-sheet.mjs opens review.html?people and asks for pictures through window.__people.
 */
import * as THREE from 'three';
import { makePose, restPose } from '../motion';
import { TEAMS, teamById } from '../data/teams';
import { matchLooks, resolveKits, type MatchLook } from '../render/kits';
import { HEADS, loadCast, peopleFor, peopleOf, Squad } from '../render/human';
import { addFloodlights } from '../render/stadium/floodlights';
import { buildCharacter, type Character } from '../render/character';
import { applyKitPattern } from '../render/kits';
import { ACTIONS } from './actions';

interface Stand { x: number; y: number; turn: number }
interface Shot {
  /** Who: 'cast' (each head once), or two team ids for the 22 of a match. */
  who: 'cast' | { home: string; away: string } | { team: string; slots: number[] };
  pick?: number[];
  action?: string;
  speed?: number;
  frames?: number[];
  /** 'head': one portrait a cell; 'body': one man a cell; 'row': everybody side by side in one picture. */
  view: 'head' | 'body' | 'row';
  turn?: number;
  cols?: number;
  cell: [number, number];
  version?: number | null;
  light?: 'match' | 'portrait';
  classic?: boolean;
  /** Pixels a man's height takes in a 'body' cell (the rest is grass): for looking at far versions at their true size, enlarged. */
  tall?: number;
  zoom?: number;
  height?: number;
  build?: number;
  /** Face movements held for every picture (blink, joy, effort, pain, anger), one list a frame; and where the ball is (three.js axes). */
  faces?: number[][];
  ball?: [number, number, number];
}

const canvas = document.getElementById('scene') as HTMLCanvasElement;
(document.getElementById('hud') as HTMLElement).style.display = 'none';
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setPixelRatio(1);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x10161e);
const night = new THREE.Group();
addFloodlights(night as unknown as THREE.Scene);
const portrait = new THREE.Group();
portrait.add(new THREE.HemisphereLight(0xb8c8e8, 0x2c4a30, 0.9));
const lamps = ([[-42, 4.2, 2.5, 0xfff0e0], [55, 1.5, 0.55, 0xdce8ff], [150, 4, 1.3, 0xeaf1ff]] as const).map(([deg, up, power, colour]) => {
  const l = new THREE.DirectionalLight(colour, power);
  portrait.add(l, l.target);
  return { l, deg, up };
});
scene.add(night, portrait);
const grass = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: 0x2f6e2c, roughness: 1 }));
grass.rotation.x = -Math.PI / 2;
scene.add(grass);

const camera = new THREE.PerspectiveCamera(24, 1, 0.05, 300);
let squad: Squad | null = null;
let classics: Character[] = [];
let castAt: Awaited<ReturnType<typeof loadCast>>;

function looksFor(s: Shot): MatchLook[] {
  if (s.who === 'cast') {
    // every head once, on the player who wears it first
    const all = TEAMS.flatMap((t) => peopleOf(t).map((p, i) => ({ t, p, i })));
    return HEADS.map((_, h) => {
      const one = all.find((q) => q.p.head === h) ?? all[0]!;
      const looks = matchLooks(one.t, one.t);
      const tp = one.t.players[one.i]!;
      return { ...looks[5]!, height: tp.height, build: tp.look?.build ?? 1, number: tp.number, name: tp.name, person: { ...one.p, head: h } };
    });
  }
  if ('team' in s.who) {
    const team = teamById(s.who.team)!;
    const kits = matchLooks(team, team);
    return s.who.slots.map((i) => ({ ...kits[i === 0 ? 0 : 5]!, height: team.players[i]!.height, build: team.players[i]!.look?.build ?? 1, number: team.players[i]!.number, name: team.players[i]!.name, person: peopleOf(team)[i]! }));
  }
  const [a, b] = [teamById(s.who.home)!, teamById(s.who.away)!];
  return matchLooks(a, b, resolveKits(a, b));
}

async function shot(s: Shot): Promise<{ width: number; height: number; cost: unknown; who: string[] }> {
  let looks = looksFor(s);
  if (s.pick) looks = s.pick.map((i) => looks[i]!);
  if (s.height || s.build) looks = looks.map((l) => ({ ...l, height: s.height ?? l.height, build: s.build ?? l.build }));
  squad?.dispose();
  for (const c of classics) { c.root.removeFromParent(); c.dispose(); }
  classics = [];
  squad = null;
  let men: readonly Character[];
  if (s.classic) {
    classics = looks.map((l) => { const c = buildCharacter(l); applyKitPattern(c); scene.add(c.root); return c; });
    men = classics;
  } else {
    squad = new Squad(castAt, looks, peopleFor(looks));
    squad.hold = s.version === undefined ? 0 : s.version;
    scene.add(squad.group);
    for (const m of squad.men) { const holder = new THREE.Group(); holder.add(m.root); scene.add(holder); }
    men = squad.men;
  }
  night.visible = s.light !== 'portrait';
  portrait.visible = s.light === 'portrait';
  renderer.toneMappingExposure = 1;
  const [w, h] = s.cell;
  const frames = s.frames ?? (s.faces ? s.faces.map((_, k) => k) : [0]);
  const cells = s.view === 'row' ? frames.length : men.length * frames.length;
  const cols = s.cols ?? cells;
  const zoom = s.zoom ?? 1;
  const sheet = document.createElement('canvas');
  sheet.width = cols * w * zoom;
  sheet.height = Math.ceil(cells / cols) * h * zoom;
  const g = sheet.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const turn = ((s.turn ?? 0) * Math.PI) / 180;
  const def = ACTIONS[s.action ?? 'rest']!;
  const stands: Stand[] = men.map((_, i) => (s.view === 'row' ? { x: i % 2 ? -0.45 : 0, y: -(i - (men.length - 1) / 2) * 0.62, turn: 0 } : { x: 0, y: 0, turn: 0 }));
  const poseOne = (m: Character, at: Stand, frame: number): THREE.Vector3 => {
    const pose = makePose();
    if (!s.action || s.action === 'rest' || s.faces) restPose(m.skeleton, pose);
    else def.pose(m.skeleton, frame, s.speed ?? def.defaultSpeed ?? 0, pose);
    const was = new THREE.Vector3(pose.rootPos[0]!, pose.rootPos[1]!, 0);
    pose.rootPos[0] = at.x;
    pose.rootPos[1] = at.y;
    m.applyPose(pose);
    m.root.visible = true;
    return was;
  };
  scene.onBeforeRender = (_r, _s, cam) => squad?.update(cam as THREE.PerspectiveCamera, s.tall ? (s.tall * 2) : h);
  const draw = (n: number, f = n): void => {
    if (squad) { squad.faceHold = s.faces?.[f % s.faces.length] ?? [0, 0, 0, 0, 0] /* a still face unless asked */; if (s.ball) squad.ball.set(...s.ball); }
    renderer.render(scene, camera);
    g.drawImage(canvas, (n % cols) * w * zoom, Math.floor(n / cols) * h * zoom, w * zoom, h * zoom);
  };
  if (s.view === 'row') {
    frames.forEach((f, n) => {
      men.forEach((m, i) => poseOne(m, stands[i]!, f));
      const wide = men.length * 0.62 + 0.7;
      const dist = Math.max(wide / camera.aspect, 2.15) / (2 * Math.tan((12 * Math.PI) / 180));
      camera.fov = 24;
      camera.position.set(Math.cos(turn) * dist, 1.35, -Math.sin(turn) * dist);
      camera.lookAt(0, 0.96, 0);
      camera.updateProjectionMatrix();
      draw(n);
    });
  } else {
    let n = 0;
    for (const [i, m] of men.entries()) for (const f of frames) {
      men.forEach((q) => { q.root.visible = false; });
      poseOne(m, stands[i]!, f);
      scene.updateMatrixWorld(true);
      const head = new THREE.Vector3().setFromMatrixPosition(m.bones[4]!.matrixWorld);
      if (s.view === 'head') {
        camera.fov = 18;
        const d = 0.46 / (2 * Math.tan((9 * Math.PI) / 180));
        camera.position.set(head.x + Math.cos(turn) * d, head.y + 0.02, head.z - Math.sin(turn) * d);
        camera.lookAt(head.x, head.y - 0.035, head.z);
      } else {
        camera.fov = 24;
        const hip = new THREE.Vector3().setFromMatrixPosition(m.bones[0]!.matrixWorld);
        const d = (2.15 * (s.tall ? h / s.tall / 1.12 : 1)) / (2 * Math.tan((12 * Math.PI) / 180)) / Math.min(1, camera.aspect / 0.62);
        const up = s.tall ? 0.5 : 0.12;
        camera.position.set(hip.x + Math.cos(turn) * Math.cos(up) * d, Math.max(0.95, hip.y * 0.5 + 0.5) + Math.sin(up) * d, hip.z - Math.sin(turn) * Math.cos(up) * d);
        camera.lookAt(hip.x, Math.max(0.93, hip.y), hip.z);
      }
      for (const { l, deg, up } of lamps) {
        const t = (deg * Math.PI) / 180;
        l.target.position.copy(head);
        l.position.set(head.x + Math.cos(t) * 6, head.y + up, head.z - Math.sin(t) * 6);
      }
      camera.updateProjectionMatrix();
      draw(n++, f);
    }
  }
  document.querySelector('#sheet')?.remove();
  sheet.id = 'sheet';
  document.body.append(sheet);
  const who = peopleFor(looks).map((p, i) => `${looks[i]!.name}: ${HEADS[p.head]!.id}/${p.cut}/${p.beard}`);
  return { width: sheet.width, height: sheet.height, cost: squad?.cost() ?? null, who };
}

const ready = loadCast(renderer).then((c) => { castAt = c; });
Object.assign(window, { __people: { ready, shot: async (s: Shot) => { await ready; return shot(s); }, url: () => (document.getElementById('sheet') as HTMLCanvasElement).toDataURL('image/png'), actions: Object.keys(ACTIONS) } });
