import { beforeAll, describe, expect, it } from 'vitest';
import { MeshoptDecoder } from 'meshoptimizer';
import { J, JOINT_COUNT, forwardKinematics, makeFkOutput, makeSkeleton, quatFromAxisAngle, restPose, rotateVec, type Pose, type Skeleton } from '../../src/motion';
import { BONE_COUNT, boneWorld, fleshRows } from '../../src/render/human/rig';
import { Pack, type Unpacker } from '../../src/render/human/pack';
import type { BodyMeta, HeadsMeta } from '../../src/render/human/cast';
import { HEADS, TWINS, likeness, peopleOf, type Person } from '../../src/render/human/people';
import { TEAMS } from '../../src/data/teams';
import { matchLooks, resolveKits } from '../../src/render/kits';
import { numberEdge } from '../../src/render/human/dress';

/** The shipped files themselves are measured here, not the tools that made them. */
const DIR = 'public/assets/humans/'; // tests run from the project folder
const { readFileSync, readdirSync, statSync } = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as {
  readFileSync(path: string, enc?: string): Uint8Array & string;
  readdirSync(path: string): string[];
  statSync(path: string): { size: number };
};

let body: Pack<BodyMeta>;
let heads: Pack<HeadsMeta>;
let ref: Skeleton;
let bind: Float64Array;
const PART_LIMB = 0;

beforeAll(async () => {
  await MeshoptDecoder.ready;
  body = new Pack<BodyMeta>(new Uint8Array(readFileSync(`${DIR}body.bin`)), MeshoptDecoder as unknown as Unpacker);
  heads = new Pack<HeadsMeta>(new Uint8Array(readFileSync(`${DIR}heads.bin`)), MeshoptDecoder as unknown as Unpacker);
  ref = makeSkeleton(body.meta.height, body.meta.build);
  bind = Float64Array.from(body.meta.bind);
});

/** What the graphics card does (src/render/human/squad.ts, `writeBones`): each point carried by its bones, sized for this man. */
function skin(pos: ArrayLike<number>, bones: ArrayLike<number>, shares: ArrayLike<number>, skel: Skeleton, pose: Pose, shareScale = 255): Float64Array {
  const flesh = fleshRows(ref, bind, skel);
  const B = boneWorld(skel, pose, bind);
  const out = new Float64Array(pos.length);
  const v = new Float64Array(3);
  for (let i = 0; i < pos.length / 3; i++)
    for (let k = 0; k < 4; k++) {
      const w = shares[i * 4 + k]! / shareScale;
      if (!w) continue;
      const j = bones[i * 4 + k]!;
      const f = j * 12;
      const [x, y, z] = [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
      const l = [0, 1, 2].map((r) => flesh[f + r * 4]! * x + flesh[f + r * 4 + 1]! * y + flesh[f + r * 4 + 2]! * z + flesh[f + r * 4 + 3]!);
      rotateVec(v, 0, B.rot, j * 4, l[0]!, l[1]!, l[2]!);
      for (let a = 0; a < 3; a++) out[i * 3 + a] = out[i * 3 + a]! + w * (v[a]! + B.pos[j * 3 + a]!);
    }
  return out;
}
const headPos = (h: number): Float32Array => {
  const base = heads.real('base');
  const step = heads.real(`pos-${heads.meta.heads[h]!.id}`);
  return base.map((v, i) => v + step[i]! + heads.meta.centre[i % 3]!);
};
const SIZES: [number, number][] = [[1.65, 0.9], [1.65, 1.1], [1.8, 1], [1.95, 0.9], [1.95, 1.1]];

describe('the realistic players (public/assets/humans/body.bin and heads.bin)', () => {
  it('have clean weights: at most four real bones a point, adding up to 1', () => {
    for (const p of [body, heads]) {
      const b = p.whole('bones');
      const s = p.whole('shares');
      for (let i = 0; i < b.length; i += 4) {
        expect(s[i]! + s[i + 1]! + s[i + 2]! + s[i + 3]!).toBe(255);
        for (let k = 0; k < 4; k++) expect(b[i + k]!).toBeLessThan(BONE_COUNT);
      }
    }
  });

  it('stand on the grass at every height and build: the lowest stud is at z = 0', () => {
    for (const [h, b] of SIZES) {
      const skel = makeSkeleton(h, b);
      const q = skin(body.real('pos'), body.whole('bones'), body.whole('shares'), skel, restPose(skel));
      let low = Infinity;
      for (let i = 2; i < q.length; i += 3) low = Math.min(low, q[i]!);
      expect(Math.abs(low), `${h} m, build ${b}`).toBeLessThan(0.004 * (h / 1.8) + 0.001);
    }
  });

  it("put the body's own joint centres within 5 mm of the skeleton's at every height and build", () => {
    for (const [h, b] of SIZES) {
      const skel = makeSkeleton(h, b);
      const rest = restPose(skel);
      const fk = makeFkOutput(skel.count);
      forwardKinematics(skel, rest, fk);
      for (const m of body.meta.marks) {
        const q = skin(m.at, m.bones, m.shares, skel, rest, 1);
        const d = Math.hypot(q[0]! - fk.pos[m.joint * 3]!, q[1]! - fk.pos[m.joint * 3 + 1]!, q[2]! - fk.pos[m.joint * 3 + 2]!);
        expect(d, `joint ${m.joint} at ${h} m, build ${b}`).toBeLessThan(0.005 * (h / 1.8) + 0.0015 * Math.abs(b - 1) * 10);
      }
    }
  });

  it('keep every head on its neck: the head is where the skeleton has it, for every head and size', () => {
    for (const [h, b] of SIZES) {
      const skel = makeSkeleton(h, b);
      const rest = restPose(skel);
      const fk = makeFkOutput(skel.count);
      forwardKinematics(skel, rest, fk);
      for (let k = 0; k < heads.meta.heads.length; k++) {
        const q = skin(headPos(k), heads.whole('bones'), heads.whole('shares'), skel, rest);
        let top = -9;
        for (let i = 2; i < q.length; i += 3) top = Math.max(top, q[i]!);
        // the crown is a little above the head joint (the middle of the head), never far off
        expect(top - fk.pos[J.head * 3 + 2]!, `${heads.meta.heads[k]!.id} at ${h} m`).toBeGreaterThan(0.08 * (h / 1.8) ** 0.6);
        expect(top - fk.pos[J.head * 3 + 2]!, `${heads.meta.heads[k]!.id} at ${h} m`).toBeLessThan(0.15 * (h / 1.8) ** 0.6);
      }
    }
  });

  /** Edges stretched to more than 2.6 times their length, as a share of all triangles: broken skin. */
  function torn(pos: ArrayLike<number>, bones: ArrayLike<number>, shares: ArrayLike<number>, idx: ArrayLike<number>, skel: Skeleton, pose: Pose): number {
    const rest = skin(pos, bones, shares, skel, restPose(skel));
    const q = skin(pos, bones, shares, skel, pose);
    const edge = (p: ArrayLike<number>, a: number, b: number) => Math.hypot(p[a * 3]! - p[b * 3]!, p[a * 3 + 1]! - p[b * 3 + 1]!, p[a * 3 + 2]! - p[b * 3 + 2]!);
    let n = 0;
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
      const [a, b] = [idx[t + k]!, idx[t + ((k + 1) % 3)]!];
      const was = edge(rest, a, b);
      if (was >= 0.003 && edge(q, a, b) > was * 2.6) { n++; break; }
    }
    return n / (idx.length / 3);
  }
  const hard: [string, (p: Pose) => void][] = [
    ['an arm overhead and a knee up', (p) => { quatFromAxisAngle(p.local, J.shoulderL * 4, 0, 1, 0, -2.6); quatFromAxisAngle(p.local, J.elbowL * 4, 0, 1, 0, -1.2); quatFromAxisAngle(p.local, J.hipR * 4, 0, 1, 0, -1.5); quatFromAxisAngle(p.local, J.kneeR * 4, 0, 1, 0, 1.9); }],
    ['a throw-in: both arms behind the head', (p) => { for (const s of [J.shoulderL, J.shoulderR]) quatFromAxisAngle(p.local, s * 4, 0, 1, 0, -2.9); for (const e of [J.elbowL, J.elbowR]) quatFromAxisAngle(p.local, e * 4, 0, 1, 0, -1.9); }],
    ['a slide: one leg out, the other folded', (p) => { quatFromAxisAngle(p.local, J.hipL * 4, 0, 1, 0, -1.3); quatFromAxisAngle(p.local, J.hipR * 4, 0, 1, 0, 0.4); quatFromAxisAngle(p.local, J.kneeR * 4, 0, 1, 0, 2.2); quatFromAxisAngle(p.local, J.spine * 4, 0, 1, 0, 0.5); }],
    ['a shot: the leg far back, the head turned', (p) => { quatFromAxisAngle(p.local, J.hipR * 4, 0, 1, 0, 0.8); quatFromAxisAngle(p.local, J.kneeR * 4, 0, 1, 0, 2.0); quatFromAxisAngle(p.local, J.head * 4, 0, 0, 1, 0.9); quatFromAxisAngle(p.local, J.neck * 4, 1, 0, 0, 0.3); }],
  ];
  // Skin must never tear. Cloth is allowed more: under an arm raised overhead or behind the head the side of the shirt really is
  // pulled long (a real one rides up instead), and the far versions have long triangles across the shoulder.
  const BAR = { limb0: 0.002, kit0: 0.03, level2: 0.03, head: 0.006 } as const;
  it('keep their skin whole in hard poses, for every size and head; their cloth stretches only so far', () => {
    const worst: Record<string, number> = { limb0: 0, kit0: 0, level2: 0, head: 0 };
    for (const [h, b] of SIZES) {
      const skel = makeSkeleton(h, b);
      for (const [, put] of hard) {
        const pose = restPose(skel);
        put(pose);
        for (const list of ['limb0', 'kit0', 'level2'] as const) worst[list] = Math.max(worst[list]!, torn(body.real('pos'), body.whole('bones'), body.whole('shares'), body.whole(list), skel, pose));
        for (let k = 0; k < heads.meta.heads.length; k += 2) worst.head = Math.max(worst.head!, torn(headPos(k), heads.whole('bones'), heads.whole('shares'), heads.whole('level0'), skel, pose));
      }
    }
    for (const [k, v] of Object.entries(worst)) expect(v, k).toBeLessThan(BAR[k as keyof typeof BAR]);
  });

  it('use only points of the close version in the far ones, fewer and fewer of them', () => {
    let last = Infinity;
    for (const k of [1, 2, 3]) {
      const n = body.whole(`level${k}`).length / 3 + heads.whole(`level${k}`).length / 3;
      expect(n).toBeLessThan(last);
      last = n;
      expect(Math.max(...body.whole(`level${k}`))).toBeLessThan(k === 1 ? body.meta.near : body.real('pos').length / 3);
      expect(Math.max(...heads.whole(`level${k}`))).toBeLessThan(heads.meta.near[k - 1]!);
    }
    expect(body.whole('level2').length / 3 + heads.whole('level2').length / 3).toBeLessThan(3000);
    expect(body.whole('level3').length / 3 + heads.whole('level3').length / 3).toBeLessThan(1000);
    const close = body.whole('limb0').length / 3 + body.whole('kit0').length / 3 + heads.whole('level0').length / 3;
    expect(close).toBeGreaterThan(18000);
    expect(close).toBeLessThan(30000);
  });

  it('list the same heads in the game as in the file, and the same parts as the build', () => {
    expect(heads.meta.heads.map((h) => h.id)).toEqual(HEADS.map((h) => h.id));
    heads.meta.heads.forEach((h, i) => { expect(h.tones).toEqual(HEADS[i]!.tones); expect(h.age).toBe(HEADS[i]!.age); });
    const build = readFileSync('tools/humans/lib/person.mjs', 'utf8') as string;
    const game = readFileSync('src/render/human/cast.ts', 'utf8') as string;
    const list = (t: string) => /PART = (\{[^}]*\})/.exec(t)![1]!.replace(/\s/g, '');
    expect(list(build)).toBe(list(game));
    expect([...body.whole('part')].every((p) => p >= 0 && p <= 9)).toBe(true);
    expect(body.whole('part').includes(PART_LIMB)).toBe(true);
  });

  it('carry the five face movements, which move the face and nothing else', () => {
    expect(heads.meta.faces).toEqual(['blink', 'joy', 'effort', 'pain', 'anger']);
    const base = heads.real('base');
    for (const f of heads.meta.faces) {
      const d = heads.real(`face-${f}`);
      let most = 0;
      for (let i = 0; i < d.length; i += 3) {
        const m = Math.hypot(d[i]!, d[i + 1]!, d[i + 2]!);
        most = Math.max(most, m);
        // the neck and the back of the head hardly move (an open mouth pulls the skin under the chin a little)
        if (base[i + 2]! < -0.16 || base[i]! < -0.03) expect(m, f).toBeLessThan(0.003);
      }
      expect(most, f).toBeGreaterThan(0.003);
      expect(most, f).toBeLessThan(0.03);
    }
  });

  it('are small enough to download, and every file has its licence written beside it', () => {
    const files = readdirSync(DIR).filter((f) => !f.endsWith('.md'));
    const bytes = files.reduce((n, f) => n + statSync(DIR + f).size, 0);
    expect(bytes).toBeLessThan(6 * 1024 * 1024);
    const note = new TextDecoder().decode(readFileSync(`${DIR}LICENCE.md`));
    for (const f of files) expect(note).toContain(f);
  });
});

describe('who each player is (src/render/human/people.ts)', () => {
  it('is the same man every time', () => {
    for (const t of TEAMS) expect(peopleOf(t)).toBe(peopleOf(t));
    const again = JSON.stringify(TEAMS.map((t) => peopleOf(t)));
    expect(again).toContain('"head"');
  });

  it('gives every man a head that may have his skin', () => {
    for (const t of TEAMS) peopleOf(t).forEach((p, i) => {
      const look = t.players[i]!.look;
      if (look) expect(HEADS[p.head]!.tones, `${t.players[i]!.name}`).toContain(look.skin);
    });
  });

  it('never puts twins on the pitch, in any match of the eight teams', () => {
    for (const a of TEAMS) for (const b of TEAMS) {
      if (a === b) continue;
      const all: Person[] = [...peopleOf(a).slice(0, 11), ...peopleOf(b).slice(0, 11)];
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(likeness(all[i]!, all[j]!), `${a.id} against ${b.id}: ${i} and ${j}`).toBeLessThan(TWINS);
    }
  });

  it('uses many heads in a match, and every head somewhere', () => {
    const used = new Set(TEAMS.flatMap((t) => peopleOf(t).map((p) => p.head)));
    expect(used.size).toBe(HEADS.length);
    for (const a of TEAMS) expect(new Set(peopleOf(a).slice(0, 11).map((p) => p.head)).size).toBeGreaterThanOrEqual(6);
  });

  it('puts the person and the name into the looks of a match, and frames a number that would be hard to read', () => {
    const tokens = TEAMS.find((t) => t.id === 'sporting-tokens')!;
    const looks = matchLooks(TEAMS[0]!, tokens, resolveKits(TEAMS[0]!, tokens));
    expect(looks.every((l) => l.person && l.name)).toBe(true);
    expect(looks[0]!.keeper).toBe(true);
    const halves = looks.find((l) => l.shirtPattern?.pattern === 'halves');
    if (halves) expect(numberEdge(halves)).not.toBeNull();
  });
});

void JOINT_COUNT;
