/**
 * The people's files, loaded once: the one body everybody has, the heads, the haircuts and the pictures (made by tools/humans/).
 * Everything that differs between two players is put together from these in src/render/human/squad.ts.
 */
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { makeSkeleton, type Skeleton } from '../../motion';
import { studioLight, type NumberSpot } from './materials';
import { Pack, type Unpacker } from './pack';
import type { BeardKind, Cut } from './people';

/** What each point of a player is (tools/humans/lib/person.mjs has the same list; a test compares them). */
// `arm` is a goalkeeper's: a long sleeve and a glove, told apart by how far down the arm a point is
export const PART = { limb: 0, head: 1, eye: 2, shirt: 3, sleeve: 4, shorts: 5, sock: 6, boot: 7, arm: 8, lining: 9 } as const;

export interface BodyMeta {
  height: number;
  build: number;
  bind: number[];
  numberSpots: { back: NumberSpot; front: NumberSpot };
  collar: number[][];
  near: number;
  marks: { joint: number; at: number[]; bones: number[]; shares: number[] }[];
}
export interface HeadMeta {
  id: string;
  tones: string[];
  skin: string;
  brow: number;
  browStrength: number;
  age: number;
  lashFrom: number;
  eyes: { c: [number, number, number]; r: number }[];
}
export interface HeadsMeta {
  centre: [number, number, number];
  heads: HeadMeta[];
  skins: string[];
  masks: { names: string[]; cols: number; w: number; h: number };
  near: [number, number, number];
  /** How far out from the middle of the eye's picture the iris ends. */
  iris: number;
  /** The face's movements close up, in this order: blink, joy, effort, pain, anger. */
  faces: string[];
  cuts: Record<Cut, { cards: boolean; curly: boolean }>;
  beards: Exclude<BeardKind, 'none'>[];
  bones: number[];
  shares: number[];
}

export interface CastPictures {
  /** Each skin at full size (close up), and all of them small in one stack (far away). */
  skins: THREE.Texture[];
  skinStack: THREE.DataArrayTexture;
  masks: THREE.DataArrayTexture;
  strands: THREE.Texture;
  hairTile: THREE.Texture;
  eye: THREE.Texture;
  kitForm: THREE.Texture;
  kitZones: THREE.Texture;
  knit: THREE.Texture;
  pores: THREE.Texture;
}
export interface Cast {
  body: Pack<BodyMeta>;
  heads: Pack<HeadsMeta>;
  pictures: CastPictures;
  env: THREE.Texture;
  /** The skeleton the body was modelled on, and the pose. */
  skeleton: Skeleton;
  bind: Float64Array;
  /** Bytes fetched, for the report. */
  bytes: number;
}

const STACK_W = 284;
const STACK_H = 346;

async function bytesOf(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

function pixels(picture: CanvasImageSource, w: number, h: number): Uint8ClampedArray {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('2d canvas not available');
  g.imageSmoothingQuality = 'high';
  g.drawImage(picture, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** `base` is where the site lives (it may be under a sub-path). Throws when a file does not arrive: the caller keeps the first bodies. */
export async function loadCast(renderer: THREE.WebGLRenderer, base: string = import.meta.env.BASE_URL): Promise<Cast> {
  const dir = `${base}assets/humans/`;
  let bytes = 0;
  const most = renderer.capabilities.getMaxAnisotropy();
  const picture = async (file: string, o: { colour?: boolean; wrap?: boolean; raw?: boolean } = {}): Promise<THREE.Texture> => {
    const b = await bytesOf(dir + file);
    bytes += b.length;
    // decoded off the page's own thread, and never bent by a colour profile or by its own see-through parts
    const bitmap = await createImageBitmap(new Blob([b as Uint8Array<ArrayBuffer>], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const t = new THREE.Texture(bitmap);
    if (o.colour) t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.anisotropy = Math.min(8, most);
    if (o.wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  };
  const pack = async (file: string) => { const b = await bytesOf(dir + file); bytes += b.length; return b; };
  const [bodyBytes, headBytes] = await Promise.all([pack('body.bin'), pack('heads.bin'), MeshoptDecoder.ready]);
  const unpacker = MeshoptDecoder as unknown as Unpacker;
  const body = new Pack<BodyMeta>(bodyBytes, unpacker);
  const heads = new Pack<HeadsMeta>(headBytes, unpacker);
  const [maskSheet, strands, hairTile, eye, kitForm, kitZones, knit, pores, ...skins] = await Promise.all([
    picture('masks.webp'), picture('strands.webp'), picture('hairtile.webp', { wrap: true }), picture('eye.webp', { colour: true }),
    picture('kit-form.webp'), picture('kit-zones.webp'), picture('knit.webp', { wrap: true }), picture('pores.webp', { wrap: true }),
    ...heads.meta.skins.map((s) => picture(`skin-${s}.webp`, { colour: true })),
  ]);
  pores.repeat.set(27, 34);

  // the skins again, small, in one stack: what the far versions read
  const stack = new Uint8Array(STACK_W * STACK_H * 4 * skins.length);
  skins.forEach((s, i) => stack.set(pixels(s.image as ImageBitmap, STACK_W, STACK_H), i * STACK_W * STACK_H * 4));
  const skinStack = new THREE.DataArrayTexture(stack, STACK_W, STACK_H, skins.length);
  skinStack.colorSpace = THREE.SRGBColorSpace;
  // the grey pictures of beards, hairlines and brows, cut out of their sheet
  const { names, cols, w, h } = heads.meta.masks;
  const sheet = maskSheet.image as ImageBitmap;
  const grey = pixels(sheet, sheet.width, sheet.height);
  const layers = new Uint8Array(w * h * names.length);
  for (let m = 0; m < names.length; m++) {
    const [x0, y0] = [(m % cols) * w, Math.floor(m / cols) * h];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) layers[(m * h + y) * w + x] = grey[((y0 + y) * sheet.width + x0 + x) * 4]!;
  }
  maskSheet.dispose();
  sheet.close();
  const masks = new THREE.DataArrayTexture(layers, w, h, names.length);
  masks.format = THREE.RedFormat;
  masks.unpackAlignment = 1;
  for (const t of [skinStack, masks]) {
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(4, most);
    t.needsUpdate = true;
  }
  const meta = body.meta;
  return {
    body, heads, bytes, env: studioLight(renderer),
    pictures: { skins, skinStack, masks, strands, hairTile, eye, kitForm, kitZones, knit, pores },
    skeleton: makeSkeleton(meta.height, meta.build), bind: Float64Array.from(meta.bind),
  };
}

export function disposeCast(c: Cast): void {
  const p = c.pictures;
  for (const t of [...p.skins, p.skinStack, p.masks, p.strands, p.hairTile, p.eye, p.kitForm, p.kitZones, p.knit, p.pores, c.env]) t.dispose();
}
