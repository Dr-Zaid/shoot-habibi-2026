/**
 * The realistic footballer: loads his mesh and pictures (made by tools/humans/) and stands them on the motion skeleton.
 * He has the same `Character` interface as the first body (src/render/character.ts), so whatever drives one drives the other.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { JOINT_COUNT, makeSkeleton, type Pose } from '../../motion';
import type { Character, CharacterLook } from '../character';
import { eyeMaterial, hairMaterial, kitMaterial, skinMaterial, studioLight, type HumanTextures, type NumberSpot } from './materials';
import { BONE_COUNT, BONE_PARENT, H, HELPERS_A_SIDE, boneOffsets, helper, helperTurns, shortsHang } from './rig';

interface Extras {
  person: string;
  height: number;
  build: number;
  bind: number[];
  hair: string;
  numberSpots: { back: NumberSpot; front: NumberSpot };
}

export interface HumanAsset {
  extras: Extras;
  geometry: { skin: THREE.BufferGeometry; eyes: THREE.BufferGeometry; hair: THREE.BufferGeometry; fine: THREE.BufferGeometry; kit: THREE.BufferGeometry };
  textures: HumanTextures;
  env: THREE.Texture;
}

const PARTS = ['skin', 'eyes', 'hair', 'fine', 'kit'] as const;

/** Load a person once; build as many players from him as needed. `base` is where the site lives (it may be under a sub-path). */
export async function loadHuman(renderer: THREE.WebGLRenderer, name = 'first', base: string = import.meta.env.BASE_URL): Promise<HumanAsset> {
  const at = `${base}assets/humans/`;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const images = new THREE.TextureLoader();
  const most = renderer.capabilities.getMaxAnisotropy();
  const picture = async (file: string, colour: boolean, repeat = 0): Promise<THREE.Texture> => {
    const t = await images.loadAsync(at + file);
    if (colour) t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false; // the mesh file counts from the top left
    t.anisotropy = Math.min(8, most);
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat, repeat);
    }
    return t;
  };
  const [gltf, skin, eye, hair, kitForm, kitZones, pores, knit] = await Promise.all([
    loader.loadAsync(`${at}${name}.glb`),
    picture(`${name}-skin.webp`, true),
    picture(`${name}-eye.webp`, true),
    picture(`${name}-hair.webp`, false),
    picture(`${name}-kit-form.webp`, false),
    picture(`${name}-kit-zones.webp`, false),
    picture('pores.webp', false, 34),
    picture('knit.webp', false, 1),
  ]);
  const geometry = {} as HumanAsset['geometry'];
  gltf.scene.updateMatrixWorld(true);
  for (const part of PARTS) {
    const node = gltf.scene.getObjectByName(part);
    if (!(node instanceof THREE.Mesh)) throw new Error(`${name}.glb has no ${part}`);
    geometry[part] = unpacked(node.geometry as THREE.BufferGeometry, node.matrixWorld);
  }
  return { extras: gltf.scene.userData as Extras, geometry, textures: { skin, eye, hair, kitForm, kitZones, pores, knit }, env: studioLight(renderer) };
}

/** The file keeps positions as whole numbers in a box; put them back in metres. */
function unpacked(g: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const out = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(out, i * 3);
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return g;
}

export interface HumanLook {
  kit: CharacterLook['kit'];
  number: number;
}

export function buildHuman(asset: HumanAsset, look: HumanLook): Character {
  const { extras, geometry, textures, env } = asset;
  const skel = makeSkeleton(extras.height, extras.build);
  const bind = Float64Array.from(extras.bind);
  const extra = new Float64Array(HELPERS_A_SIDE * 8);
  const hang = new Float64Array(6);

  const bones: THREE.Bone[] = [];
  const off = boneOffsets(skel);
  for (let j = 0; j < BONE_COUNT; j++) {
    const b = new THREE.Bone();
    b.name = `j${j}`;
    b.position.set(off[j * 3]!, off[j * 3 + 1]!, j === 0 ? skel.restRootHeight : off[j * 3 + 2]!);
    bones.push(b);
    const p = BONE_PARENT[j]!;
    if (p >= 0) bones[p]!.add(b);
  }
  const pelvis = bones[0]!;
  const [legL, legR] = [helper(H.shortsLeg, true), helper(H.shortsLeg, false)];
  const turnBones = (root: Float64Array, local: Float64Array): void => {
    helperTurns(local, bind, extra);
    shortsHang(root, local, hang);
    bones[legL]!.position.set(off[legL * 3]! + hang[0]!, off[legL * 3 + 1]! + hang[1]!, off[legL * 3 + 2]! + hang[2]!);
    bones[legR]!.position.set(off[legR * 3]! + hang[3]!, off[legR * 3 + 1]! + hang[4]!, off[legR * 3 + 2]! + hang[5]!);
    for (let j = 1; j < JOINT_COUNT; j++) bones[j]!.quaternion.set(local[j * 4]!, local[j * 4 + 1]!, local[j * 4 + 2]!, local[j * 4 + 3]!);
    for (let j = JOINT_COUNT; j < BONE_COUNT; j++) {
      const o = (j - JOINT_COUNT) * 4;
      bones[j]!.quaternion.set(extra[o]!, extra[o + 1]!, extra[o + 2]!, extra[o + 3]!);
    }
  };

  const drawn: [(typeof PARTS)[number], THREE.MeshStandardMaterial][] = [
    ['skin', skinMaterial(textures, env)],
    ['eyes', eyeMaterial(textures, env)],
    ['kit', kitMaterial(textures, env, look.kit, look.number, extras.numberSpots)],
    ['hair', hairMaterial(textures, env, extras.hair, 'core')],
    ['hair', hairMaterial(textures, env, extras.hair, 'soft')],
    ['fine', hairMaterial(textures, env, extras.hair, 'fine')],
  ];
  const meshes = drawn.map(([part, material], i) => {
    const m = new THREE.SkinnedMesh(geometry[part], material);
    m.name = part;
    m.renderOrder = i; // the blended hair goes on after everything solid
    m.frustumCulled = false; // the root bone carries him round the pitch
    m.castShadow = part !== 'eyes' && !material.transparent;
    m.receiveShadow = true;
    return m;
  });
  const main = meshes[0]!;
  const root = new THREE.Group();
  root.rotation.x = -Math.PI / 2; // the game's (x, y, z) to three.js (x, z, -y)
  for (const m of meshes) root.add(m);
  main.add(pelvis);
  // the skin is bound in the pose he was modelled in (arms held out), then every pose is a turn away from that
  turnBones(Float64Array.of(0, 0, 0, 1), bind);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  for (const m of meshes) m.bind(skeleton, main.matrixWorld);

  return {
    root,
    mesh: main,
    skeleton: skel,
    bones,
    triangles: PARTS.reduce((n, p) => n + (geometry[p].index?.count ?? 0) / 3, 0),
    look: { skin: '#b07a55', hair: 'short', hairColour: extras.hair, beard: 'stubble', build: extras.build, height: extras.height, kit: look.kit, number: look.number },
    applyPose(pose: Pose): void {
      const rp = pose.rootPos;
      const rr = pose.rootRot;
      pelvis.position.set(rp[0]!, rp[1]!, rp[2]!);
      pelvis.quaternion.set(rr[0]!, rr[1]!, rr[2]!, rr[3]!).normalize();
      turnBones(rr, pose.local);
    },
    dispose(): void {
      for (const [, m] of drawn) m.dispose();
      skeleton.dispose();
    },
  };
}
