/**
 * What the realistic player is made of: skin, eyes, hair and kit. Each is three.js's standard material with a few lines
 * changed, and each carries its own surroundings light (`env`), so nothing else in the scene changes.
 *
 * Every point of the mesh has three baked numbers in the `color` attribute: for skin and eyes, how much light reaches it,
 * how oily it is and how thin (ears); for hair, the shade of its strand and whether it is head hair or brow and lash;
 * for the kit, which garment it belongs to.
 */
import * as THREE from 'three';
import type { Cast } from './cast';
import { CELL_METRES, CELL_PX, CELLS, ROW } from './dress';

/** A spot on the shirt's picture where a number goes: its middle, and the steps for one metre right and one metre up. */
export interface NumberSpot {
  at: [number, number];
  right: [number, number];
  up: [number, number];
}

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** Swap a piece of three.js's shader; a piece that is not there is a mistake worth stopping for. */
function swap(source: string, find: string, put: string): string {
  if (!source.includes(find)) throw new Error(`shader piece not found: ${find}`);
  return source.replace(find, () => put);
}

/**
 * No point of a player is ever brighter than a lit white shirt: the replay's lens opens every brighter pixel into a white disc, and a
 * glancing lamp on an ear or a knuckle would come out as a sparkle. `most` is the limit before the film's tone curve.
 */
export function capped(shader: Shader, most: string): void {
  shader.fragmentShader = swap(shader.fragmentShader, '#include <tonemapping_fragment>', `gl_FragColor.rgb = min( gl_FragColor.rgb, vec3( ${most} ) );\n#include <tonemapping_fragment>`);
}

function withPoint(shader: Shader): void {
  shader.vertexShader = swap(`attribute vec3 color;\nvarying vec3 vPoint;\n${shader.vertexShader}`, '#include <begin_vertex>', '#include <begin_vertex>\nvPoint = color;');
  shader.fragmentShader = `varying vec3 vPoint;\n${shader.fragmentShader}`;
}

/** Light also sinks into skin and comes out redder a little way off: the edge of a shadow is soft and warm, never grey. */
const SKIN_LIGHT = swap(
  THREE.ShaderChunk.lights_physical_pars_fragment,
  'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
  `
  float facing = dot( geometryNormal, directLight.direction );
  vec3 sink = vec3( 0.24, 0.085, 0.045 );
  vec3 soft = saturate( ( vec3( facing ) + sink ) / ( 1.0 + sink ) );
  soft *= soft * ( 3.0 - 2.0 * soft ) * 0.35 + 0.65;
  // thin parts (ears, the edge of the nose) let light from behind through
  float behind = pow( saturate( dot( geometryViewDir, - normalize( directLight.direction + geometryNormal * 0.35 ) ) ), 3.0 );
  vec3 through = vPoint.b * ( 0.12 * saturate( - facing ) + 0.5 * behind ) * vec3( 1.0, 0.22, 0.1 );
  reflectedLight.directDiffuse += ( soft + through ) * directLight.color * diffuseBRDF * ( 1.0 - F );
`,
);

/**
 * In a match he is a hundred pixels tall and most of what makes him solid is smaller than a pixel. So with distance the
 * broad light is pushed a little: lower and inner parts darker, a cool edge where the floodlights behind catch him. Close
 * up it does nothing. `amount` is there to compare with and without.
 */
export const farLight = { value: 1 };
/** How many pixels high the picture is drawn: the far light goes by how big a man is on the screen, not by how far he is (a replay's long lens). */
export const farPixels = { value: 1000 };
const FAR = `
  float far = farLight * smoothstep( 95.0, 32.0, projectionMatrix[ 1 ][ 1 ] * 0.5 * farPixels / max( 0.3, length( vViewPosition ) ) );
  float upward = dot( normal, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) );
  float farShade = mix( 1.0, 0.62 + 0.5 * smoothstep( -0.75, 0.8, upward ), far );
  float farEdge = far * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 2.2 ) * smoothstep( -0.35, 0.5, upward );
`;

/** What every material of one squad shares: the people's pictures and what the squad wears. */
export interface Wardrobe {
  cast: Cast;
  rows: THREE.DataTexture;
  patterns: THREE.DataArrayTexture;
  numbers: THREE.Texture;
}

const HEAD_SHARE = 736 / 1136; // the head's part of the skin picture's width (tools/humans/lib/person.mjs, SKIN and REGIONS)
const RATIO = (140 / 255 + 0.055) / 1.055; // the skin pictures hold shares of his tone: this grey means exactly his tone
const num = (v: number) => v.toFixed(6);
const CAP_MOST = '1.25';

const ROWS = `
  uniform highp sampler2D rows;
  vec4 rowAt( int who, int col ) { return texelFetch( rows, ivec2( col, who ), 0 ); }
`;

/** The skin's own colour with the hair and beard that lie in it: painted from the shared pictures in his own colours. */
const PAINT_SKIN = `
  uniform lowp sampler2DArray masks;
  uniform sampler2D hairTile;
  float hairHere = 0.0; // how much of this point is hair, for its shine
  // uv from the top left; layers: cut, beard (below 0: none), brow
  float maskAt( vec2 uv, float layer ) { return layer < 0.0 ? 0.0 : texture( masks, vec3( uv.x / ${num(HEAD_SHARE)}, uv.y, layer ) ).r; }
  vec3 paintSkin( vec3 share, vec2 uv, vec3 tone, vec3 hair, vec3 layers, float brow, float close ) {
    vec3 c = tone * share * ${num(1 / RATIO ** 2.4)};
    if ( uv.x < ${num(HEAD_SHARE)} ) {
      vec3 tile = texture( hairTile, uv * vec2( 15.0, 19.0 ) ).rgb;
      float strand = mix( 0.75, tile.r * 1.3, close );
      float cover = maskAt( uv, layers.x );
      float beard = maskAt( uv, layers.y );
      vec3 dark = hair * 0.55 + c * 0.05;
      hairHere = max( cover, beard );
      c = mix( c, dark, clamp( cover * ( 0.62 + 0.62 * strand ) + 0.3 * smoothstep( 0.75, 0.95, cover ), 0.0, 0.97 ) );
      // a beard is many short hairs in his hair's colour with skin between them, never a painted block
      c = mix( c, hair * 0.72 + c * 0.1, clamp( beard * mix( 0.5, 1.05, strand ), 0.0, 0.84 ) );
      c = mix( c, hair * 0.42, clamp( maskAt( uv, layers.z ) * brow * 1.25, 0.0, 0.9 ) );
    }
    return c;
  }
`;

/** Shirt, shorts, socks, boots and gloves: the colour of a point, with its trims, pattern, number and name. */
const DRESS_VERTEX = `
  flat varying int vPart;
  flat varying vec3 vMain, vTrimTone, vNumTone, vNumEdge, vBackTone;
  flat varying float vLayer, vEdged, vBacked;
  varying vec2 vSpot, vCell, vSmallCell;
  uniform mat3 backSpot, frontSpot;
  uniform float backHalf;
  bool isBack( vec2 up ) { return BACK_LEFT ? up.x < backHalf : up.x > backHalf; }
  void dressPoint( int who, int part, vec2 at, vec2 spotAt ) {
    vPart = part;
    vec4 shirt = rowAt( who, ${ROW.shirt} );
    vLayer = part == 3 ? shirt.a : part == 4 && shirt.a >= 0.0 ? shirt.a + 1.0 : -1.0;
    vMain = shirt.rgb;
    vTrimTone = rowAt( who, ${ROW.trim} ).rgb;
    if ( part == 5 || part == 9 ) { vMain = rowAt( who, ${ROW.shorts} ).rgb; vTrimTone = rowAt( who, ${ROW.stripe} ).rgb; }
    if ( part == 6 ) { vMain = rowAt( who, ${ROW.socks} ).rgb; vTrimTone = rowAt( who, ${ROW.hoop} ).rgb; }
    if ( part == 7 ) { vMain = rowAt( who, ${ROW.boots} ).rgb; vTrimTone = vMain.g > 0.4 ? vec3( 0.03 ) : vec3( 0.75 ); }
    if ( part == 8 ) vTrimTone = rowAt( who, ${ROW.glove} ).rgb;
    if ( part == 4 && rowAt( who, ${ROW.glove} ).a > 0.5 ) vTrimTone = shirt.rgb;
    vec4 numberRow = rowAt( who, ${ROW.number} );
    vNumTone = numberRow.rgb;
    vBacked = numberRow.a;
    vBackTone = rowAt( who, ${ROW.backing} ).rgb;
    vNumEdge = rowAt( who, ${ROW.edge} ).rgb;
    vEdged = rowAt( who, ${ROW.boots} ).a;
    vSpot = spotAt;
    // where this point is on the number's cell, and on the small number in front (far outside when it is another piece)
    vec2 up = vec2( at.x, 1.0 - at.y );
    vCell = vSmallCell = vec2( 9.0 );
    if ( part == 3 ) {
      if ( isBack( up ) ) vCell = ( backSpot * vec3( up, 1.0 ) ).xy;
      else vSmallCell = ( frontSpot * vec3( up, 1.0 ) ).xy;
    }
  }
`;

const DRESS = `
  flat varying int vPart;
  flat varying vec3 vMain, vTrimTone, vNumTone, vNumEdge, vBackTone;
  flat varying float vLayer, vEdged, vBacked;
  varying vec2 vSpot, vCell, vSmallCell;
  uniform sampler2D kitZones, numbers;
  uniform mediump sampler2DArray patterns;
  // The slopes of the two number cells across the screen, taken before any branch: a picture read inside a branch has no
  // reliable slopes, and a cell's border then picked the most blurred version of the picture (a faint frame round the number).
  vec2 cellDx, cellDy, smallDx, smallDy;
  void numberSlopes() { cellDx = dFdx( vCell ); cellDy = dFdy( vCell ); smallDx = dFdx( vSmallCell ); smallDy = dFdy( vSmallCell ); }
  // 1 well inside the edge, fading to 0 at it over r
  float inside( float x, float edge, float r ) { return 1.0 - smoothstep( edge - r, edge, x ); }
  // figure, rim and patch at a point of a cell, up to \`top\`; near the cell's border it fades over as far as the blur reaches
  vec3 figure( vec2 cell, vec2 dx, vec2 dy, float top, int who ) {
    vec2 r = clamp( abs( dx ) + abs( dy ), 0.002, 0.12 );
    float k = inside( abs( cell.x ), 0.495, r.x ) * inside( cell.y, top, r.y ) * inside( - cell.y, 0.495, r.y );
    vec2 c = clamp( cell, -0.495, 0.495 );
    vec2 at = ( vec2( float( who % ${CELLS} ), float( who / ${CELLS} ) ) + vec2( c.x + 0.5, 0.5 - c.y ) ) / ${num(CELLS)};
    return textureGrad( numbers, at, vec2( dx.x, - dx.y ) / ${num(CELLS)}, vec2( dy.x, - dy.y ) / ${num(CELLS)} ).rgb * k;
  }
  float numberHere = 0.0, trimHere = 0.0;
  vec3 dress( vec2 uv, int who ) {
    vec3 base = vMain;
    vec3 zone = texture( kitZones, uv ).rgb;
    if ( vLayer >= 0.0 ) base = texture( patterns, vec3( vSpot.x, vSpot.y / 0.5, vLayer ) ).rgb;
    else if ( vPart == 3 || vPart == 4 ) base *= 1.0 + 0.16 * zone.g;
    // an edge is a slope in the picture; it is cut here, as sharp as the screen allows at any distance
    float cut = max( fwidth( zone.r ), 0.015 );
    trimHere = smoothstep( 0.5 - cut, 0.5 + cut, zone.r );
    base = mix( base, vTrimTone, trimHere );
    if ( vPart == 3 ) {
      // the small number in front stops under the name, which the picture also holds
      vec3 f = figure( vCell, cellDx, cellDy, 0.495, who ) + figure( vSmallCell, smallDx, smallDy, 0.31, who );
      // cut sharp close up; from afar it melts, and the thin rim and the name go first
      float px = fwidth( vCell.x + vSmallCell.x ) * ${CELL_PX}.0;
      float w = clamp( 0.1 + 0.07 * px, 0.15, 0.5 );
      float edge = smoothstep( 0.5 - w, 0.5 + w, f.g ) * vEdged * ( vCell.y < 5.0 ? 1.0 : smoothstep( 9.0, 4.0, px ) );
      numberHere = smoothstep( 0.5 - w, 0.5 + w, f.r );
      // a busy pattern gives way to a plain patch of the shirt's own colour round the number
      float plain = smoothstep( 0.5 - w, 0.5 + w, f.b ) * vBacked;
      if ( vCell.y > 0.32 && vCell.y < 5.0 ) { float far = smoothstep( 7.0, 4.0, px ); edge *= far; numberHere *= mix( 0.5, 1.0, far ); }
      base = mix( base, vBackTone, plain );
      base = mix( base, vNumEdge, edge );
      base = mix( base, vNumTone, numberHere );
      numberHere = max( numberHere, edge );
    }
    if ( vPart == 6 ) base *= .95 + .05*cos(uv.x*640.)*(1.-smoothstep(.001,.006,fwidth(uv.x)));
    if ( vPart == 7 ) base *= .93 + .12 * zone.g;
    if ( vPart == 9 ) base *= 0.35;
    float glove = 0.0;
    if ( vPart == 8 ) {
      float w = max( fwidth( vSpot.x ), 0.004 );
      glove = smoothstep( 0.435 - w, 0.435 + w, vSpot.x );
      base = mix( base, vTrimTone, glove );
      float pad = smoothstep(.48, .5, vSpot.x) * (1. - smoothstep(.54, .57, vSpot.x));
      base = mix(base, vMain, .35 * pad * glove);
      // the strap round the wrist
      base = mix( base, vMain * 0.45, glove * smoothstep( 0.475 + w, 0.475 - w, vSpot.x ) );
    }
    // woven cloth gives back less light, and less pure a colour, than the paint chip it is named after
    float cloth = vPart == 7 ? 0.0 : 1.0 - glove;
    base = mix( vec3( dot( base, vec3( 0.3, 0.59, 0.11 ) ) ), base, 1.0 + 0.06 * cloth ) * ( 1.0 - 0.24 * cloth );
    return base;
  }
`;

/** From the shirt's picture to a number's cell: metres across and up from the middle of the spot, over the cell's size. */
function toCell(s: NumberSpot, size: number, rise: number): { value: THREE.Matrix3 } {
  const det = s.right[0] * s.up[1] - s.up[0] * s.right[1];
  const a = s.up[1] / det / size;
  const b = -s.up[0] / det / size;
  const c = -s.right[1] / det / size;
  const d = s.right[0] / det / size;
  const [u, v] = s.at;
  return { value: new THREE.Matrix3().set(a, b, -a * u - b * v, c, d, -c * u - d * v - rise / size, 0, 0, 1) };
}

function dressUniforms(shader: Shader, w: Wardrobe): void {
  const p = w.cast.pictures;
  const { back, front } = w.cast.body.meta.numberSpots;
  Object.assign(shader.uniforms, {
    rows: { value: w.rows }, patterns: { value: w.patterns }, numbers: { value: w.numbers }, kitZones: { value: p.kitZones },
    backSpot: toCell(back, CELL_METRES, -0.03), frontSpot: toCell(front, CELL_METRES * 0.42, -0.012),
    backHalf: { value: (back.at[0] + front.at[0]) / 2 }, farLight, farPixels,
  });
}
const backLeft = (w: Wardrobe) => (w.cast.body.meta.numberSpots.back.at[0] < w.cast.body.meta.numberSpots.front.at[0] ? 'true' : 'false');

/** Light on cloth: folds dark, the inside of a sleeve darker, fuzz bright at the edges. */
const CLOTH_LIGHT = `
  float open = openAt * openAt * 0.35 + openAt * 0.65;
  if ( ! gl_FrontFacing ) open *= 0.5;
  reflectedLight.indirectDiffuse *= open;
  reflectedLight.directDiffuse *= mix( 1.0, open, 0.5 );
  reflectedLight.indirectSpecular *= open;
  reflectedLight.directSpecular *= open;
  float rimAt = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
  reflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * rimAt * 1.2;
`;
const FAR_LIGHT = (shine: string) => `
  float shineHere = ${shine};
  reflectedLight.directDiffuse *= farShade;
  reflectedLight.indirectDiffuse *= farShade;
  reflectedLight.indirectDiffuse += farEdge * ( diffuseColor.rgb * 0.55 + vec3( 0.03, 0.037, 0.052 ) * shineHere );
`;

// ------------------------------------------------------------------------------------------------ close up, one player at a time

export function skinMaterial(w: Wardrobe, who: number, skin: number): THREE.MeshStandardMaterial {
  const p = w.cast.pictures;
  const m = new THREE.MeshStandardMaterial({ map: p.skins[skin]!, normalMap: p.pores, normalScale: new THREE.Vector2(1.5, 1.5), roughness: 1, envMap: w.cast.env, envMapIntensity: 0.7 });
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    Object.assign(shader.uniforms, { rows: { value: w.rows }, masks: { value: p.masks }, hairTile: { value: p.hairTile }, who: { value: who }, farLight, farPixels });
    let f = `uniform float farLight, farPixels;
uniform mat4 projectionMatrix;\nuniform int who;\n${ROWS}${PAINT_SKIN}${shader.fragmentShader}`;
    f = swap(f, '#include <lights_physical_pars_fragment>', SKIN_LIGHT);
    f = swap(f, '#include <map_fragment>', `
      vec4 toneRow = rowAt( who, ${ROW.skin} ), hairRow = rowAt( who, ${ROW.hair} );
      diffuseColor.rgb = paintSkin( texture2D( map, vMapUv ).rgb, vMapUv, toneRow.rgb, hairRow.rgb, vec3( hairRow.a, rowAt( who, ${ROW.iris} ).a, 0.0 ), 0.0, 1.0 );
    `);
    f = swap(f, '#include <roughnessmap_fragment>', `
      float poreLight = texture2D( normalMap, vNormalMapUv ).b;
      float roughnessFactor = mix( 0.66, 0.41, saturate( ( vPoint.g - 0.5 ) * 2.0 ) ) + 0.3 * ( 0.75 - poreLight ) * smoothstep( 4.0, 1.0, length( fwidth( vNormalMapUv ) ) * 256.0 ) + 0.25 * hairHere;
      diffuseColor.rgb *= 0.9 + 0.13 * poreLight;
    `);
    // the tile's blue is the height of the skin, not part of the slope
    f = swap(f, '#include <normal_fragment_maps>', `
      float poreSize = length( fwidth( vNormalMapUv ) ) * 256.0; // pixels of the pore tile under one screen pixel
      vec2 pore = ( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0 ) * normalScale * smoothstep( 0.1, 0.5, vPoint.g ) * smoothstep( 3.0, 1.0, poreSize );
      normal = normalize( tbn * vec3( pore, 1.0 ) );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      float open = vPoint.r;
      // a crease in skin goes dark red, not black
      vec3 crease = pow( vec3( open ), vec3( 0.85, 1.1, 1.16 ) );
      reflectedLight.indirectDiffuse *= crease;
      reflectedLight.directDiffuse *= mix( vec3( 1.0 ), crease, 0.55 );
      reflectedLight.indirectSpecular *= open * open;
      reflectedLight.directSpecular *= smoothstep( 0.1, 0.7, open ) * ( 1.0 - 0.6 * hairHere );
      reflectedLight.indirectSpecular *= 1.0 - 0.75 * hairHere;
      // skin and eyes shine softly: no hot pixel the film's lens would blow up into a white disc
      reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 0.22 ) );
      reflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( 0.22 * 0.8 ) );
      ${FAR}
      ${FAR_LIGHT('1.0 - 0.8 * hairHere')}
    `);
    shader.fragmentShader = f;
    capped(shader, CAP_MOST);
  };
  return m;
}

export function eyeMaterial(w: Wardrobe, who: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: w.cast.pictures.eye, roughness: 1, envMap: w.cast.env, envMapIntensity: 0.75 });
  const look = { value: new THREE.Vector2() };
  m.userData.look = look;
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    Object.assign(shader.uniforms, { rows: { value: w.rows }, who: { value: who }, look });
    // the eye turns about its own middle: the other three numbers of a point say where that is
    shader.vertexShader = swap(`attribute vec3 middle;\nuniform vec2 look;\n${shader.vertexShader}`, '#include <begin_vertex>', `
      vec3 out1 = position - middle;
      float cy = cos( look.x ), sy = sin( look.x ), cp = cos( look.y ), sp = sin( look.y );
      out1 = vec3( cp * out1.x - sp * out1.z, out1.y, sp * out1.x + cp * out1.z );
      out1 = vec3( cy * out1.x - sy * out1.y, sy * out1.x + cy * out1.y, out1.z );
      vec3 transformed = middle + out1;
      vPoint = color;
    `).replace('#include <begin_vertex>\nvPoint = color;', '');
    let f = `uniform int who;\n${ROWS}${shader.fragmentShader}`;
    f = swap(f, '#include <map_fragment>', `
      vec3 eyeShade = texture2D( map, vMapUv ).rgb;
      float fromMiddle = length( vMapUv - 0.5 );
      float inIris = smoothstep( ${num(w.cast.heads.meta.iris * 1.07)}, ${num(w.cast.heads.meta.iris * 0.95)}, fromMiddle );
      vec3 irisTone = rowAt( who, ${ROW.iris} ).rgb;
      // the fibres: darker and lighter round his own colour
      eyeShade *= mix( 0.6, 1.0, inIris );
      diffuseColor.rgb = mix( eyeShade, eyeShade * irisTone * 5.2 + irisTone * 0.12 * eyeShade.r * 6.0, inIris );
    `);
    f = swap(f, '#include <roughnessmap_fragment>', `
      // small on the screen, the wet shine would be one hot pixel: it widens instead
      float roughnessFactor = max( mix( 0.06, 0.24, smoothstep( 0.12, 0.17, fromMiddle ) ), smoothstep( 0.004, 0.03, length( fwidth( vMapUv ) ) ) * 0.5 );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      float open = vPoint.r;
      reflectedLight.indirectDiffuse *= open;
      reflectedLight.directDiffuse *= open;
      reflectedLight.indirectSpecular *= smoothstep( 0.25, 0.85, open );
      reflectedLight.directSpecular *= smoothstep( 0.2, 0.6, open );
      // skin and eyes shine softly: no hot pixel the film's lens would blow up into a white disc
      reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 0.3 ) );
      reflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( 0.3 * 0.8 ) );
    `);
    shader.fragmentShader = f;
    capped(shader, CAP_MOST);
  };
  return m;
}

/** Hair shines in a band across the strands, not in a spot: a clear one near white and a wider one in its own colour. */
const HAIR_LIGHT = swap(
  swap(THREE.ShaderChunk.lights_physical_pars_fragment, 'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;', `
  float away = saturate( dot( geometryNormal, directLight.direction ) * 0.65 + 0.35 );
  vec3 halfway = normalize( directLight.direction + geometryViewDir );
  float along1 = dot( normalize( strandWay + geometryNormal * ( 0.10 + 0.12 * strandLight ) ), halfway );
  float along2 = dot( normalize( strandWay - geometryNormal * 0.12 ), halfway );
  float band1 = pow( sqrt( max( 0.0, 1.0 - along1 * along1 ) ), 110.0 );
  float band2 = pow( sqrt( max( 0.0, 1.0 - along2 * along2 ) ), 22.0 );
  reflectedLight.directSpecular += away * directLight.color * ( band1 * 0.1 * strandLight + band2 * 1.1 * hairTone ) * strandShine;
`),
  'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
  'reflectedLight.directDiffuse += away * directLight.color * diffuseBRDF;',
);

/**
 * Straight hair is drawn in two goes: `core`, the solid middle of each lock, cut out and sorted by depth; then `soft`, the same
 * locks blended, which adds the fine ends the cut leaves ragged. `fine` is the brows and lashes: single hairs over skin, blended.
 */
export type HairPass = 'core' | 'soft' | 'fine';

export function hairMaterial(w: Wardrobe, colour: string, pass: HairPass): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: w.cast.pictures.strands, color: 0xffffff, roughness: 1, envMap: w.cast.env, envMapIntensity: 0.3, side: THREE.DoubleSide });
  if (pass === 'core') {
    m.alphaTest = 0.5;
    m.alphaToCoverage = true;
  } else {
    m.transparent = true;
    m.depthWrite = false;
    if (pass === 'soft') m.alphaTest = 0.02;
  }
  const tone = { value: new THREE.Color(colour) };
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    shader.uniforms.hairTone = tone;
    let f = `uniform vec3 hairTone;\nvec3 strandWay;\nfloat strandLight, strandShine;\n${shader.fragmentShader}`;
    f = swap(f, '#include <lights_physical_pars_fragment>', HAIR_LIGHT);
    f = swap(f, '#include <map_fragment>', `
      #include <map_fragment>
      float head = step( 0.5, vPoint.b );
      strandLight = sampledDiffuseColor.r;
      strandShine = head * vPoint.r;
      diffuseColor.rgb = hairTone * mix( 0.85, 0.44 + 1.24 * strandLight, head ) * vPoint.r;
      diffuseColor.a = sampledDiffuseColor.a * mix( vPoint.g, 1.0, head );
    `);
    f = swap(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = 0.8;');
    // a card is lit the same from both sides; the way its strands run is the way its picture runs
    f = swap(f, '#include <normal_fragment_begin>', `${swap(THREE.ShaderChunk.normal_fragment_begin, 'gl_FrontFacing ? 1.0 : - 1.0', '1.0')}
      vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition );
      vec2 ux = dFdx( vMapUv ), uy = dFdy( vMapUv );
      strandWay = normalize( ( py * ux.x - px * uy.x ) * sign( ux.x * uy.y - uy.x * ux.y ) + vec3( 1e-5 ) );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      reflectedLight.indirectSpecular *= 0.5 * strandLight * strandShine * ( hairTone * 4.0 + 0.1 );
      // skin and eyes shine softly: no hot pixel the film's lens would blow up into a white disc
      reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 0.3 ) );
      reflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( 0.3 * 0.8 ) );
    `);
    shader.fragmentShader = f;
    capped(shader, CAP_MOST);
  };
  return m;
}

/**
 * Short, curly and facial hair: the scalp drawn again and again a little further out, each time keeping only the middle of
 * every hair, so a cropped head, an afro or a beard has real depth and a soft outline. `lift` (metres) is how deep it is there.
 */
export function pileMaterial(w: Wardrobe, colour: string, curly: boolean, layers: number, cutLayer: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, envMap: w.cast.env, envMapIntensity: 0.12 });
  const u = { pileLayers: { value: layers }, pileCurly: { value: curly ? 1 : 0 }, pileTone: { value: new THREE.Color(colour) }, hairTile: { value: w.cast.pictures.hairTile }, masks: { value: w.cast.pictures.masks }, cutLayer: { value: cutLayer } };
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = swap(`attribute float lift;\nattribute float beardly;\nuniform float pileLayers, cutLayer;\nuniform lowp sampler2DArray masks;\nvarying vec2 vPile;\nvarying float vAt, vDeep, vBeardly;\n${shader.vertexShader}`, '#include <begin_vertex>', `
      vAt = ( float( gl_InstanceID ) + 1.0 ) / pileLayers;
      // near the hairline the hair lies down: it stands up only where the painted hairline is full
      float grows = smoothstep( 0.35, 0.97, textureLod( masks, vec3( uv.x / ${num(HEAD_SHARE)}, uv.y, cutLayer ), 1.0 ).r );
      vDeep = lift * grows;
      vBeardly = beardly;
      vPile = uv;
      vec3 transformed = position + normal * vDeep * vAt;
      transformed.z -= vDeep * beardly * vAt * vAt * 0.35;
    `);
    let f = `uniform float pileCurly, cutLayer;\nuniform lowp sampler2DArray masks;\nuniform vec3 pileTone;\nuniform sampler2D hairTile;\nvarying vec2 vPile;\nvarying float vAt, vDeep, vBeardly;\n${shader.fragmentShader}`;
    f = swap(f, '#include <map_fragment>', `
      float curl = pileCurly * ( 1.0 - vBeardly );
      vec2 pq = vPile * mix( vec2( 15.0, 19.0 ), vec2( 6.0, 7.6 ), curl );
      vec3 tile = texture2D( hairTile, pq ).rgb;
      vec3 broad = texture2D( hairTile, vPile * vec2( 2.3, 2.9 ) ).rgb;
      // curls: two sizes of coil, and some tufts taller than others, so the outline is never a clean ball
      float coils = 0.62 * tile.g + 0.5 * texture2D( hairTile, pq * 1.83 + 0.37 ).g;
      float tall = mix( tile.r, coils * ( 0.62 + 0.55 * smoothstep( 0.1, 0.8, broad.g ) ), curl );
      // where it is short (the hairline, the nape) the hair is thinner too, so its edge fades into the skin
      tall *= mix( 0.5, 1.0, smoothstep( 0.002, 0.014, vDeep ) );
      // and only where the painted hairline says hair grows: the two edges are one
      tall *= smoothstep( 0.2, 0.75, texture( masks, vec3( vPile.x / ${num(HEAD_SHARE)}, vPile.y, cutLayer ) ).r );
      if ( vDeep < 0.0006 || tall < mix( vAt * 0.92, pow( vAt, 1.15 ) * 0.86, curl ) ) discard;
      float inside = mix( 0.2, 1.0, vAt * vAt ) * mix( 1.0, 0.55 + 0.75 * tall, curl );
      diffuseColor.rgb = ( pileTone * ( 0.62 + 0.75 * tile.b ) * mix( 1.0, 1.35, curl ) + 0.006 * max( curl, vBeardly ) ) * inside;
    `);
    f = swap(f, '#include <aomap_fragment>', `
      reflectedLight.indirectDiffuse *= inside;
      reflectedLight.directSpecular *= 0.15 * inside;
      reflectedLight.indirectSpecular *= 0.15 * inside;
      // skin and eyes shine softly: no hot pixel the film's lens would blow up into a white disc
      reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 0.2 ) );
      reflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( 0.2 * 0.8 ) );
    `);
    shader.fragmentShader = f;
    capped(shader, CAP_MOST);
  };
  return m;
}

export function kitMaterial(w: Wardrobe, who: number, pull = { value: 0 }): THREE.MeshStandardMaterial {
  const p = w.cast.pictures;
  const m = new THREE.MeshStandardMaterial({ normalMap: p.kitForm, normalScale: new THREE.Vector2(1, 1), roughness: 1, envMap: w.cast.env, envMapIntensity: 0.6, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    dressUniforms(shader, w);
    Object.assign(shader.uniforms, { pull, who: { value: who }, kitKnit: { value: p.knit } });
    shader.vertexShader = swap(`uniform float pull;\nattribute vec2 spot;\nattribute vec4 info;\nuniform int who;\nvarying float vOpen;\n#define BACK_LEFT ${backLeft(w)}\n${ROWS}${DRESS_VERTEX}${shader.vertexShader}`, '#include <begin_vertex>', `
      #include <begin_vertex>
      dressPoint( who, int( info.x + 0.5 ), uv, spot );
      if (vPart == 3) {
        float waist = 1.0 - smoothstep(.03, .18, abs(spot.y - .11));
        transformed += normal * waist * (.003 + .003 * sin(spot.x * 45. + spot.y * 52. + pull * 3.));
      }
      vOpen = info.z / 255.0;
    `);
    let f = `uniform float farLight, farPixels;
uniform mat4 projectionMatrix;\nuniform int who;\nuniform sampler2D kitKnit;\nvarying float vOpen;\n${DRESS}${shader.fragmentShader}`;
    f = swap(f, '#include <map_fragment>', `
      numberSlopes();
      vec2 kuv = vNormalMapUv;
      vec3 base = dress( kuv, who );
      vec4 formAt = texture2D( normalMap, kuv );
      float knitHere = ( vPart == 6 ? 0.4 : vPart == 7 || vPart == 8 ? 0.0 : 1.0 ) * ( 1.0 - 0.85 * numberHere );
      vec3 knit = texture2D( kitKnit, kuv * 62.0 ).rgb;
      base *= mix( 1.0, 0.82 + 0.24 * knit.b, knitHere );
      diffuseColor.rgb = base;
      float openAt = formAt.b * vOpen;
    `);
    f = swap(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = vPart == 7 ? mix( 0.29, 0.58, trimHere ) : vPart == 8 ? 0.6 : mix( 0.78, 0.5, numberHere );');
    f = swap(f, '#include <normal_fragment_maps>', `
      vec2 slope = formAt.xy * 2.0 - 1.0;
      slope.y = - slope.y; // drawn with up as up; the picture is counted from the top
      slope += ( knit.xy * 2.0 - 1.0 ) * 0.3 * knitHere;
      normal = normalize( tbn * vec3( slope, sqrt( max( 0.05, 1.0 - dot( slope, slope ) ) ) ) );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      ${CLOTH_LIGHT}
      ${FAR}
      farShade *= mix( 1.0, openAt * openAt, far * 0.6 );
      ${FAR_LIGHT('1.0')}
    `);
    shader.fragmentShader = f;
    capped(shader, CAP_MOST);
  };
  return m;
}

// ------------------------------------------------------------------------------------------------ from a distance: everybody at once

/**
 * Everybody in one drawing: each point says whose it is and what it is, and one picture holds where every bone of every player is.
 * `bones`: twelve numbers a bone (three texels), a row a player.
 */
export function squadMaterial(w: Wardrobe, bones: THREE.DataTexture): THREE.MeshStandardMaterial {
  const p = w.cast.pictures;
  const m = new THREE.MeshStandardMaterial({ normalMap: p.kitForm, normalScale: new THREE.Vector2(1, 1), roughness: 1, envMap: w.cast.env, envMapIntensity: 0.6, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    dressUniforms(shader, w);
    Object.assign(shader.uniforms, { bones: { value: bones }, skinStack: { value: p.skinStack }, masks: { value: p.masks }, hairTile: { value: p.hairTile } });
    let v = `
      attribute vec2 spot;
      attribute vec4 info, boneAt, boneShare;
      uniform highp sampler2D bones;
      #define BACK_LEFT ${backLeft(w)}
      ${ROWS}${DRESS_VERTEX}
      flat varying int vWho;
      varying float vOpen;
      mat4 boneOf( int who, float b ) {
        int x = int( b + 0.5 ) * 3;
        return transpose( mat4( texelFetch( bones, ivec2( x, who ), 0 ), texelFetch( bones, ivec2( x + 1, who ), 0 ), texelFetch( bones, ivec2( x + 2, who ), 0 ), vec4( 0.0, 0.0, 0.0, 1.0 ) ) );
      }
      ${shader.vertexShader}`;
    v = swap(v, '#include <skinbase_vertex>', `
      int who = int( info.y + 0.5 );
      mat4 place = boneShare.x * boneOf( who, boneAt.x ) + boneShare.y * boneOf( who, boneAt.y );
      if ( boneShare.z > 0.0 ) place += boneShare.z * boneOf( who, boneAt.z ) + boneShare.w * boneOf( who, boneAt.w );
    `);
    v = swap(v, '#include <skinnormal_vertex>', 'objectNormal = mat3( place ) * objectNormal;');
    v = swap(v, '#include <skinning_vertex>', `
      transformed = ( place * vec4( transformed, 1.0 ) ).xyz;
      dressPoint( who, int( info.x + 0.5 ), uv, spot * 2.0 );
      vWho = who;
      vOpen = info.z / 255.0;
    `);
    shader.vertexShader = v;
    let f = `
      uniform float farLight, farPixels;
uniform mat4 projectionMatrix;
      uniform mediump sampler2DArray skinStack;
      flat varying int vWho;
      varying float vOpen;
      ${ROWS}${PAINT_SKIN}${DRESS}
      float openAt = 1.0;
      ${shader.fragmentShader}`;
    f = swap(f, '#include <map_fragment>', `
      numberSlopes();
      vec4 formAt = vec4( 0.5, 0.5, 1.0, 1.0 );
      bool cloth = vPart > 2;
      openAt = vOpen;
      if ( cloth ) {
        diffuseColor.rgb = dress( vNormalMapUv, vWho );
        formAt = texture2D( normalMap, vNormalMapUv );
        openAt *= formAt.b;
      } else if ( vPart == 2 ) {
        float r = length( vNormalMapUv - 0.5 );
        vec3 irisTone = rowAt( vWho, ${ROW.iris} ).rgb;
        diffuseColor.rgb = mix( irisTone * 0.8, vec3( 0.36, 0.33, 0.3 ), smoothstep( ${num(w.cast.heads.meta.iris * 0.85)}, ${num(w.cast.heads.meta.iris * 1.1)}, r ) ) * smoothstep( 0.01, 0.06, r );
        openAt *= 0.8;
      } else {
        vec4 toneRow = rowAt( vWho, ${ROW.skin} ), hairRow = rowAt( vWho, ${ROW.hair} );
        diffuseColor.rgb = paintSkin( texture( skinStack, vec3( vNormalMapUv, toneRow.a ) ).rgb, vNormalMapUv, toneRow.rgb, hairRow.rgb * rowAt( vWho, ${ROW.hoop} ).a, vec3( hairRow.a, rowAt( vWho, ${ROW.iris} ).a, rowAt( vWho, ${ROW.trim} ).a ), rowAt( vWho, ${ROW.shorts} ).a, 0.35 );
      }
    `);
    f = swap(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = vPart == 7 ? mix( 0.29, 0.58, trimHere ) : vPart == 2 ? 0.5 : cloth ? mix( 0.78, 0.5, numberHere ) : mix( 0.53, 0.95, hairHere );');
    f = swap(f, '#include <normal_fragment_maps>', `
      if ( cloth ) {
        vec2 slope = formAt.xy * 2.0 - 1.0;
        slope.y = - slope.y;
        normal = normalize( tbn * vec3( slope, sqrt( max( 0.05, 1.0 - dot( slope, slope ) ) ) ) );
      }
    `);
    f = swap(f, '#include <aomap_fragment>', `
      ${CLOTH_LIGHT}
      ${FAR}
      farShade *= mix( 1.0, openAt * openAt, far * ( cloth ? 0.6 : 0.25 ) );
      if ( vPart == 2 ) { farEdge = 0.0; reflectedLight.indirectSpecular *= 0.3; }
      if ( ! cloth ) {
      // skin and eyes shine softly: no hot pixel the film's lens would blow up into a white disc
      reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 0.22 ) );
      reflectedLight.indirectSpecular = min( reflectedLight.indirectSpecular, vec3( 0.22 * 0.8 ) );
      }
      reflectedLight.indirectSpecular *= 1.0 - 0.75 * hairHere;
      reflectedLight.directSpecular *= 1.0 - 0.6 * hairHere;
      ${FAR_LIGHT('1.0 - 0.8 * hairHere')}
    `);
    shader.fragmentShader = f;
    capped(shader, CAP_MOST);
  };
  return m;
}

/**
 * The light around him, made in code: a dark hall with a big soft lamp high in front, a long strip behind for the edge of
 * his silhouette, and warm light coming up off the grass. Built once for a renderer.
 */
export function studioLight(renderer: THREE.WebGLRenderer): THREE.Texture {
  const s = new THREE.Scene();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const lamp = (x: number, y: number, z: number, w: number, h: number, colour: number, power: number) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(power) }));
    m.position.set(x, y, z);
    m.scale.set(w, h, 0.1);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'varying vec3 d; void main(){ float u = normalize(d).y; vec3 sky = mix(vec3(.30,.36,.46), vec3(.16,.20,.30), smoothstep(0.,1.,u)); vec3 grass = vec3(.10,.15,.07); gl_FragColor = vec4(mix(grass, sky, smoothstep(-.12,.12,u)), 1.); }',
  }));
  s.add(dome);
  lamp(8, 8, 7, 7, 5, 0xfff1de, 9);
  lamp(9, 5, -7, 3, 5, 0xdfe9ff, 4);
  lamp(-9, 7, -5, 3, 7, 0xe6efff, 8);
  lamp(-8, 6, 7, 2, 6, 0xfff4e6, 5);
  const gen = new THREE.PMREMGenerator(renderer);
  const t = gen.fromScene(s, 0.02).texture;
  gen.dispose();
  box.dispose();
  dome.geometry.dispose();
  s.traverse((o) => { if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose(); });
  return t;
}
