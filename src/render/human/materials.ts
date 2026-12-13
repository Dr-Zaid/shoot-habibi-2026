/**
 * What the realistic player is made of: skin, eyes, hair and kit. Each is three.js's standard material with a few lines
 * changed, and each carries its own surroundings light (`env`), so nothing else in the scene changes.
 *
 * Every point of the mesh has three baked numbers in the `color` attribute: for skin and eyes, how much light reaches it,
 * how oily it is and how thin (ears); for hair, the shade of its strand and whether it is head hair or brow and lash;
 * for the kit, which garment it belongs to.
 */
import * as THREE from 'three';
import type { KitColours } from '../character';

export interface HumanTextures {
  skin: THREE.Texture;
  eye: THREE.Texture;
  hair: THREE.Texture;
  kitForm: THREE.Texture;
  kitZones: THREE.Texture;
  pores: THREE.Texture;
  knit: THREE.Texture;
}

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
  vec3 sink = vec3( 0.30, 0.115, 0.06 );
  vec3 soft = saturate( ( vec3( facing ) + sink ) / ( 1.0 + sink ) );
  soft *= soft * ( 3.0 - 2.0 * soft ) * 0.35 + 0.65;
  // thin parts (ears, the edge of the nose) let light from behind through
  float behind = pow( saturate( dot( geometryViewDir, - normalize( directLight.direction + geometryNormal * 0.35 ) ) ), 3.0 );
  vec3 through = vPoint.b * ( 0.12 * saturate( - facing ) + 0.5 * behind ) * vec3( 1.0, 0.22, 0.1 );
  reflectedLight.directDiffuse += ( soft + through ) * directLight.color * diffuseBRDF * ( 1.0 - F );
`,
);

export function skinMaterial(t: HumanTextures, env: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: t.skin, normalMap: t.pores, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1, envMap: env, envMapIntensity: 0.7 });
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    let f = shader.fragmentShader;
    f = swap(f, '#include <lights_physical_pars_fragment>', SKIN_LIGHT);
    f = swap(f, '#include <roughnessmap_fragment>', `
      float poreLight = texture2D( normalMap, vNormalMapUv ).b;
      float roughnessFactor = mix( 0.66, 0.44, ( vPoint.g - 0.5 ) * 2.0 ) + 0.16 * ( 0.75 - poreLight );
      diffuseColor.rgb *= 0.94 + 0.08 * poreLight;
    `);
    // the tile's blue is the height of the skin, not part of the slope
    f = swap(f, '#include <normal_fragment_maps>', `
      vec2 pore = ( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0 ) * normalScale;
      normal = normalize( tbn * vec3( pore, 1.0 ) );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      float open = vPoint.r;
      // a crease in skin goes dark red, not black
      vec3 crease = pow( vec3( open ), vec3( 0.9, 1.08, 1.14 ) );
      reflectedLight.indirectDiffuse *= crease;
      reflectedLight.directDiffuse *= mix( vec3( 1.0 ), crease, 0.55 );
      reflectedLight.indirectSpecular *= open * open;
      reflectedLight.directSpecular *= smoothstep( 0.1, 0.7, open );
    `);
    shader.fragmentShader = f;
  };
  return m;
}

export function eyeMaterial(t: HumanTextures, env: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: t.eye, roughness: 1, envMap: env, envMapIntensity: 1.15 });
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    let f = shader.fragmentShader;
    f = swap(f, '#include <roughnessmap_fragment>', `
      float fromMiddle = length( vMapUv - 0.5 );
      float roughnessFactor = mix( 0.05, 0.2, smoothstep( 0.12, 0.17, fromMiddle ) );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      float open = vPoint.r;
      reflectedLight.indirectDiffuse *= open;
      reflectedLight.directDiffuse *= open;
      reflectedLight.indirectSpecular *= smoothstep( 0.25, 0.85, open );
      reflectedLight.directSpecular *= smoothstep( 0.2, 0.6, open );
    `);
    shader.fragmentShader = f;
  };
  return m;
}

/** Hair (cut-out cards), or with `fine` the brows and lashes (a few hairs over skin, blended so each stays soft). */
export function hairMaterial(t: HumanTextures, env: THREE.Texture, colour: string, fine = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: t.hair, color: 0xffffff, roughness: 1, envMap: env, envMapIntensity: 0.28, side: THREE.DoubleSide });
  if (fine) {
    m.transparent = true;
    m.depthWrite = false;
  } else {
    m.alphaTest = 0.36;
    m.alphaToCoverage = true;
  }
  const tone = { value: new THREE.Color(colour) };
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    shader.uniforms.hairTone = tone;
    let f = `uniform vec3 hairTone;\n${shader.fragmentShader}`;
    f = swap(f, '#include <map_fragment>', `
      #include <map_fragment>
      float strand = sampledDiffuseColor.r;
      float head = step( 0.5, vPoint.b );
      diffuseColor.rgb = hairTone * mix( 1.5, ( 0.4 + 1.3 * strand * strand ), head ) * vPoint.r;
      diffuseColor.a = sampledDiffuseColor.a * mix( vPoint.g, 1.0, head );
    `);
    f = swap(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.9, 0.7 - 0.15 * strand, head );');
    // a card is lit the same from both sides
    f = swap(f, '#include <normal_fragment_begin>', swap(THREE.ShaderChunk.normal_fragment_begin, 'gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    f = swap(f, '#include <aomap_fragment>', `
      // the shine of hair takes the colour of the hair
      vec3 shine = ( hairTone * 5.0 + 0.04 ) * head * vPoint.r;
      reflectedLight.directSpecular *= ( 0.04 + 0.2 * strand ) * shine;
      reflectedLight.indirectSpecular *= 0.6 * strand * shine;
    `);
    shader.fragmentShader = f;
  };
  return m;
}

/** The two numbers, drawn once: the big one for the back, the same picture smaller on the chest. */
function numberPicture(n: number): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `900 480px "Helvetica Neue", "Arial Black", Arial, sans-serif`;
  const s = String(n);
  const w = g.measureText(s).width;
  g.save();
  g.translate(256, 430);
  g.scale(Math.min(1.0, 480 / w), 1.08);
  g.fillText(s, 0, 0);
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}

export function kitMaterial(t: HumanTextures, env: THREE.Texture, kit: KitColours, number: number, spots: { back: NumberSpot; front: NumberSpot }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ normalMap: t.kitForm, normalScale: new THREE.Vector2(1, 1), roughness: 1, envMap: env, envMapIntensity: 0.6, side: THREE.DoubleSide });
  const col = (hex: string) => ({ value: new THREE.Color(hex) });
  const picture = numberPicture(number);
  // from the shirt's picture to the number's: metres across and up from the middle of the spot, over the number's size
  const toNumber = (s: NumberSpot, size: number) => {
    const det = s.right[0] * s.up[1] - s.up[0] * s.right[1];
    const a = s.up[1] / det / size;
    const b = -s.up[0] / det / size;
    const c = -s.right[1] / det / size;
    const d = s.right[0] / det / size;
    const [u, v] = s.at;
    return { value: new THREE.Matrix3().set(a, b, 0.5 - a * u - b * v, c, d, 0.5 - c * u - d * v, 0, 0, 1) };
  };
  m.onBeforeCompile = (shader) => {
    withPoint(shader);
    Object.assign(shader.uniforms, {
      kitZones: { value: t.kitZones },
      kitKnit: { value: t.knit },
      kitNumber: { value: picture },
      kitShirt: col(kit.shirt),
      kitTrim: col(kit.trim ?? kit.shirt),
      kitShorts: col(kit.shorts),
      kitSocks: col(kit.socks),
      kitBoots: col(kit.boots),
      kitNumberTone: col(kit.number),
      backSpot: toNumber(spots.back, 0.3),
      frontSpot: toNumber(spots.front, 0.125),
    });
    let f = `
      uniform sampler2D kitZones, kitKnit, kitNumber;
      uniform vec3 kitShirt, kitTrim, kitShorts, kitSocks, kitBoots, kitNumberTone;
      uniform mat3 backSpot, frontSpot;
      float numberAt( mat3 spot, vec2 uv ) {
        vec2 q = ( spot * vec3( uv, 1.0 ) ).xy;
        float inside = step( abs( q.x - 0.5 ), 0.5 ) * step( abs( q.y - 0.5 ), 0.5 );
        return inside * texture2D( kitNumber, q ).r;
      }
      ${shader.fragmentShader}`;
    f = swap(f, '#include <map_fragment>', `
      vec2 kuv = vNormalMapUv;
      vec3 zone = texture2D( kitZones, kuv ).rgb;
      vec3 part = step( vec3( 0.5 ), vPoint );
      float boot = 1.0 - clamp( part.r + part.g + part.b, 0.0, 1.0 );
      float knitAt = part.r + part.g + 0.4 * part.b;
      vec3 base = kitShirt * part.r + kitShorts * part.g + kitSocks * part.b + kitBoots * boot;
      base *= 1.0 + 0.16 * zone.g * part.r;
      vec3 trim = mix( kitTrim, kitShirt, part.g );
      base = mix( base, trim, zone.r );
      float num = part.r * max( numberAt( backSpot, vec2( kuv.x, 1.0 - kuv.y ) ), numberAt( frontSpot, vec2( kuv.x, 1.0 - kuv.y ) ) );
      num = smoothstep( 0.4, 0.6, num );
      base = mix( base, kitNumberTone, num );
      vec4 formAt = texture2D( normalMap, kuv );
      vec3 knit = texture2D( kitKnit, kuv * 62.0 ).rgb;
      float knitHere = knitAt * ( 1.0 - 0.85 * num );
      base *= mix( 1.0, 0.82 + 0.24 * knit.b, knitHere );
      diffuseColor.rgb = base;
      float openAt = formAt.b;
    `);
    f = swap(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = mix( mix( 0.78, 0.5, num ), mix( 0.36, 0.55, zone.r ), boot );');
    f = swap(f, '#include <normal_fragment_maps>', `
      vec2 slope = formAt.xy * 2.0 - 1.0;
      slope.y = - slope.y; // drawn with up as up; the picture is counted from the top
      slope += ( knit.xy * 2.0 - 1.0 ) * 0.3 * knitHere;
      normal = normalize( tbn * vec3( slope, sqrt( max( 0.05, 1.0 - dot( slope, slope ) ) ) ) );
    `);
    f = swap(f, '#include <aomap_fragment>', `
      float open = openAt * openAt * 0.35 + openAt * 0.65;
      // the inside of a sleeve or a leg is dark
      if ( ! gl_FrontFacing ) open *= 0.35;
      reflectedLight.indirectDiffuse *= open;
      reflectedLight.directDiffuse *= mix( 1.0, open, 0.5 );
      reflectedLight.indirectSpecular *= open;
      reflectedLight.directSpecular *= open;
      // the fuzz of cloth catches light at its edges
      float rimAt = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );
      reflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * rimAt * 1.2 * ( 1.0 - boot );
    `);
    shader.fragmentShader = f;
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
