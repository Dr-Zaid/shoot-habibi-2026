import * as THREE from 'three';
import { lamps } from './floodlights';
import type { GraphicsLevel } from '../../ui/graphics';

// Tangent runs around a rounded rectangle. Both decks and every seat share these coordinates.
const halfX = 49, halfZ = 30, radius = 12;
const quarter = Math.PI * radius / 2;
export const perimeter = 4 * (halfX + halfZ + quarter);
export function seat(s: number, depth: number, y: number): THREE.Vector3 {
  const sign = s >= perimeter / 2 ? -1 : 1;
  let u = sign === -1 ? s - perimeter / 2 : s;
  const r = radius + depth;
  if (u < 2 * halfX) return new THREE.Vector3(sign * (u - halfX), y, -sign * (halfZ + r));
  u -= 2 * halfX;
  if (u < quarter) return new THREE.Vector3(sign * (halfX + r * Math.sin(u / radius)), y, -sign * (halfZ + r * Math.cos(u / radius)));
  u -= quarter;
  if (u < 2 * halfZ) return new THREE.Vector3(sign * (halfX + r), y, sign * (u - halfZ));
  const a = (u - 2 * halfZ) / radius;
  return new THREE.Vector3(sign * (halfX + r * Math.cos(a)), y, sign * (halfZ + r * Math.sin(a)));
}
export function rowAt(row: number) {
  return { depth: row * .83 + (row >= 16 ? 1.8 : 0), y: 1.16 + row * .49 + (row >= 16 ? 3.35 + (row - 16) * .1 : 0) };
}
export const bays = 40;
export const rows = 32;

// Prelit concrete treads, recessed hospitality level and pleated shell. One static batch.
function terraces() {
  const positions: number[] = [], colours: number[] = [];
  const c = new THREE.Color();
  const divisions = bays * 6;
  for (let i = 0; i < divisions; i++) {
    const a = perimeter * i / divisions, b = perimeter * (i + 1) / divisions;
    const aisle = i % 6 === 0;
    const panel = (d: number, y: number, e: number, h: number, colour: number, intensity = 1, slope = 0) => {
      const p = seat(a, d, y), q = seat(b, d, y + slope), r = seat(b, e, h + slope), t = seat(a, e, h);
      c.setHex(colour).multiplyScalar(intensity);
      for (const v of [p, q, r, p, r, t]) {
        positions.push(v.x, v.y, v.z);
        colours.push(c.r, c.g, c.b);
      }
    };
    panel(-4, -.07, 0, -.07, 0x243236);
    panel(0, -.07, 0, 1.16, 0x233040);
    panel(-.02, 1.08, -.02, 1.18, 0x79b6b8);
    for (let row = 0; row < rows; row++) {
      const { depth, y } = rowAt(row);
      const gate = (row % 16 < 5 && i % 6 === 3);
      panel(depth, y, depth + .83, y, gate ? 0x08111a : aisle ? 0x8795a0 : 0x35495e, 1 - row * .014);
      panel(depth + .83, y, depth + .83, y + .49 + (row >= 16 ? .1 : 0), gate ? 0x09111c : aisle ? 0x47505a : 0x192b41);
      if (gate && row % 16 === 4) {
        panel(depth, y, depth, y + .22, 0x35475a);
        panel(depth - .02, y + .04, depth - .02, y + .1, 0xadffdc, 2.1);
      }
      if (aisle && row % 2 === 0) panel(depth + .8, y, depth + .8, y + .064, 0xffc778, 1.6);
    }
    panel(13.28, 9, 14.9, 9.12, 0x162433);
    panel(14.9, 9.12, 14.9, 12.43, 0x101927);
    panel(14.88, 9.5, 14.88, 10.94, aisle ? 0x1c3546 : 0x79b2cd, .28 + .27 * Math.sin(i * 74)**2);
    panel(14.82, 10.97, 14.82, 11.11, 0xffbe77, 2);
    // Recessed soffit, aluminium lip and safety rail along the upper deck.
    panel(13.68, 11.19, 14.91, 11.16, 0x283c50);
    panel(13.66, 11.17, 13.66, 11.26, 0x7191a9);
    panel(13.79, 12.9, 13.79, 12.96, 0x8b9cad);
    panel(13.7, 11.2, 13.7, 12.57, 0x153352);
    panel(13.65, 12.46, 13.65, 12.59, 0x64fce6, 1.6);
    panel(13.7, 12.57, 15.2, 12.57, 0x546272);
    panel(28.4, -.12, 28.4, 27, aisle ? 0x314559 : 0x101927);
    const fold = (n: number) => 1.8 * Math.sin(Math.PI * (n % 6) / 6);
    const rise = fold(i + 1) - fold(i);
    const lip = 26 + fold(i);
    panel(29, lip + 2, 0, lip, 0x364d65, .75 + .5 * rise, rise);
    panel(29, lip + 1, 0, lip - 1, 0x16273f, .85 + .6 * rise, rise);
    panel(0, lip - 1, 0, lip, 0x335674, 1, rise);
    panel(-.04, lip - .97, -.04, lip - .76, 0x5ee7e9, 2.8, rise);
    if (!aisle) panel(-.05, lip - .59, -.05, lip - .31, 0xb8dcff, 5, rise);
    panel(29, lip + 1, 29, lip + 2, 0x5693ad, 1, rise);
    panel(28.5, 18, 28.5, 18.3, 0x58e8d1, 1.7);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // Cut away only the near structure if the tracking camera travels through the stand.
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 ground;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nground=position;');
    shader.fragmentShader = 'varying vec3 ground;\n' + shader.fragmentShader.replace('#include <clipping_planes_fragment>',
      'if(cameraPosition.y<60. && ground.z>37. && cameraPosition.z>36.) discard;');
  };
  return new THREE.Mesh(geometry, mat);
}

function sky() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w;
      }`,
    fragmentShader: `
      varying vec3 ray;
      float hash(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711,.00583))));}
      void main(){
        vec3 v=normalize(ray);
        float horizon=exp(-6.*abs(v.y));
        vec3 col=mix(vec3(.002,.007,.032),vec3(.047,.093,.179),horizon);
        vec2 star=v.xz/(v.y+.001)*260.;
        col+=step(.997,hash(floor(star)))*(1.-smoothstep(.0,.35,length(fract(star)-.5)))*max(v.y,0.);
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 20), material);
  dome.frustumCulled = false;
  dome.renderOrder = 1;
  return dome;
}

export function addStadium(scene: THREE.Scene) {
  const around = new THREE.Group();
  around.name = 'Surroundings';
  around.add(terraces(), sky());
  scene.add(around);
  scene.fog = new THREE.FogExp2(0x617a9c, .00222);
  const beam = new THREE.ShaderMaterial({
    // (the far wall of each cone only, at twice the strength: the same light as both walls for half the pixels, from inside the cone too)
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    vertexShader: `
      varying float rim, along;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        rim=abs(dot(normalize(normalMatrix*normal),normalize(-p.xyz)));
        along=uv.y;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader: `
      varying float rim, along;
      void main(){
        // (with several samples a pixel, a value is read a little outside the cone too: below nought the power is not a number, and one such
        // pixel spreads through every blur after it)
        float scatter=pow(clamp(along,0.,1.),2.6)*smoothstep(0.,.82,rim);
        gl_FragColor=vec4(.42,.69,1.,.128*scatter);
      }`,
  });
  beam.forceSinglePass = true;
  const shafts = new THREE.Group();
  for (const p of lamps) {
    for (const offset of [-1, 1]) {
      const source = p.clone();
      source.x += offset * 2.2;
      const target = new THREE.Vector3(p.x * .22 + offset * 17, 0, 0);
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 20, source.distanceTo(target), 24, 1, true), beam);
      cone.position.lerpVectors(target, source, .5);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), source.sub(target).normalize());
      shafts.add(cone);
    }
  }
  scene.add(shafts);
  return (level: GraphicsLevel) => {
    shafts.visible = level !== 'Minimum' && level !== 'Low';
    for (let i = 0; i < shafts.children.length; i++) shafts.children[i]!.visible = level !== 'Medium' || i % 2 === 0;
  };
}
