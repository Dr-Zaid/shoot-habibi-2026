import * as THREE from 'three';
import { SIM } from '../../sim/config';
import { pitchMarkings } from '../field';
import type { GraphicsLevel } from '../../ui/graphics';
import { lamps, lampColour, LAMP_POWER, LAMP_DECAY, SKY, SKY_POWER } from './floodlights';

/** Metres of grass around the lines. */
const MARGIN = 6;

// A repeatable tile with independent channels for tufts, moisture and soil.
// Hardware mip filtering keeps the fine fibres quiet during camera pans.
function fibres() {
  const pixels = new Uint8Array(512 * 512 * 4);
  let state = 721;
  for (let i = 0; i < pixels.length; i++) {
    state = Math.imul(1664525, state) + 1013904223 | 0;
    pixels[i] = state >>> 24;
  }
  const tile = new THREE.DataTexture(pixels, 512, 512);
  tile.generateMipmaps = true;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.magFilter = THREE.LinearFilter;
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.needsUpdate = true;
  return tile;
}

/**
 * A tile of drawn blades, 1.3 m wide, for cameras near the grass: red the light on each blade, green its colour (fresh to dry), blue the dark
 * between them. Drawn here, so there is nothing to download, and a moment after the first picture: no camera is near the grass before that.
 */
function blades(): THREE.Texture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = 'rgb(38,120,25)';
  g.fillRect(0, 0, size, size);
  const tile = new THREE.CanvasTexture(canvas);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.anisotropy = 8;
  setTimeout(() => {
    paintBlades(g, size);
    tile.needsUpdate = true;
  }, 400);
  return tile;
}

function paintBlades(g: CanvasRenderingContext2D, size: number): void {
  let seed = 5081;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  g.lineCap = 'round';
  const count = 5200;
  for (let i = 0; i < count; i++) {
    const depth = i / count; // later blades lie on top, and catch more light
    const x = random() * size, y = random() * size;
    const angle = -Math.PI / 2 + (random() - .5) * 2.3, long = 12 + 20 * random();
    const dx = Math.cos(angle) * long, dy = Math.sin(angle) * long, bend = (random() - .5) * 12;
    const light = 45 + 150 * depth + 55 * random();
    g.strokeStyle = `rgb(${light | 0},${(60 + 150 * random() ** 2) | 0},${(60 + 190 * depth) | 0})`;
    g.lineWidth = 1.3 + 1.5 * random();
    // drawn again over each edge it crosses, so the tile repeats without a seam
    for (const ox of x < 40 ? [0, size] : x > size - 40 ? [0, -size] : [0]) for (const oy of y < 40 ? [0, size] : y > size - 40 ? [0, -size] : [0]) {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.quadraticCurveTo(x + ox + dx * .5 + bend, y + oy + dy * .5, x + ox + dx, y + oy + dy);
      g.stroke();
    }
  }
}

/**
 * The white lines, as how much chalk lies at each place. The pitch is the same in all four quarters, so one quarter is drawn and the shader folds the
 * rest onto it: one byte a pixel, 32 pixels a metre.
 */
function lines(): THREE.DataTexture {
  const perMetre = 32;
  const width = Math.round((SIM.pitch.length / 2 + MARGIN) * perMetre), height = Math.round((SIM.pitch.width / 2 + MARGIN) * perMetre);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  // markings: every line, arc and spot comes from src/render/field.ts, in metres by the Laws. The middle of the pitch is the corner of the picture.
  g.scale(perMetre, perMetre);
  const marks = pitchMarkings();
  g.strokeStyle = g.fillStyle = '#fff';
  g.lineWidth = marks.lineWidth;
  for (const r of marks.rects) g.strokeRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
  for (const l of marks.lines) {
    g.beginPath();
    g.moveTo(l.x0, l.y0);
    g.lineTo(l.x1, l.y1);
    g.stroke();
  }
  for (const a of marks.arcs) {
    g.beginPath();
    g.arc(a.cx, a.cy, a.r, a.from, a.to);
    g.stroke();
  }
  for (const sp of marks.spots) {
    g.beginPath();
    g.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
    g.fill();
  }
  const drawn = g.getImageData(0, 0, width, height).data;
  const chalk = new Uint8Array(width * height);
  for (let i = 0; i < chalk.length; i++) chalk[i] = drawn[4 * i + 3]!;
  const tex = new THREE.DataTexture(chalk, width, height, THREE.RedFormat);
  tex.unpackAlignment = 1;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** What falls on flat ground here from the sky glow and the four lamps. The same sums three.js does for a lamp, done once for each corner of the mesh. */
export function groundLight(x: number, z: number, out = new THREE.Color()): THREE.Color {
  out.setHex(SKY).multiplyScalar(SKY_POWER);
  for (const lamp of lamps) {
    const d = Math.hypot(lamp.x - x, lamp.y, lamp.z - z);
    const c = lampColour(lamp);
    const e = (LAMP_POWER / d ** LAMP_DECAY) * (lamp.y / d);
    out.r += c.r * e;
    out.g += c.g * e;
    out.b += c.b * e;
  }
  return out.multiplyScalar(1 / Math.PI);
}

/**
 * The grass. It covers most of the screen, so it has a shader of its own that does only what grass needs: the lamps' light is worked out beforehand
 * for the corners of the mesh (it changes slowly over the pitch), and the wet sheen is one soft look at each lamp.
 */
export function turf(): THREE.Mesh {
  const size = new THREE.Vector2(SIM.pitch.length + MARGIN * 2, SIM.pitch.width + MARGIN * 2);
  const geometry = new THREE.PlaneGeometry(size.x, size.y, 26, 18).rotateX(-Math.PI / 2);
  const at = geometry.getAttribute('position');
  const light = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) groundLight(at.getX(i), at.getZ(i)).toArray(light, i * 3);
  geometry.setAttribute('light', new THREE.BufferAttribute(light, 3));
  const material = new THREE.ShaderMaterial({
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      fibre: { value: fibres() }, blade: { value: blades() }, chalkMap: { value: lines() }, quarter: { value: size.clone().multiplyScalar(.5) },
      lamps: { value: lamps }, lampLight: { value: lamps.map(l => { const c = lampColour(l); return new THREE.Vector3(c.r, c.g, c.b); }) },
    },
    vertexShader: `
      attribute vec3 light;
      varying vec3 lit;
      varying vec3 ground;
      #include <fog_pars_vertex>
      void main(){
        ground=position;
        lit=light;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D fibre, blade, chalkMap;
      uniform vec2 quarter;
      uniform vec3 lamps[4], lampLight[4];
      varying vec3 lit, ground;
      #include <fog_pars_fragment>
      void main(){
        vec2 field=ground.xz;
        vec3 eye=cameraPosition-ground;
        float away=length(eye);
        eye/=away;
        vec4 grain=texture2D(fibre,field*vec2(.085,.052));
        vec3 clump=texture2D(fibre,field*.012).rgb;
        vec3 sward=textureLod(fibre,field*.0016,0.).rgb;
        float chalk=texture2D(chalkMap,abs(field)/quarter).r*.92;
        float lane=(field.x+.08*(clump.g-.5)+.19*sin(.46*field.x+.04*field.y))/6.5625;
        float cut=smoothstep(-.028,.028,sin(3.141593*lane));
        // the mower lays the grass away from you in one lane and towards you in the next: the far side of the pitch sees it the other way round
        float facing=clamp(eye.z*2.2/(.25+length(eye.xz)),-1.,1.);
        float lay=.5+(cut-.5)*(.22+.68*facing)*(.89+.21*sward.r);
        float irregular=.18*(sward.g-.5)+.19*(clump.r-.5)+.46*(grain.r-.5);
        float wear=1.-smoothstep(.21,1.16,length(vec2((abs(field.x)-51.)/4.1,field.y/5.8))
                   +.49*(clump.y-.5)+.48*(grain.z-.5));
        vec3 green=mix(vec3(.031,.094,.024),vec3(.058,.152,.036),lay);
        // Broad cool patches and warm tufts share the existing fibre samples.
        green*=1.+irregular+.018*sin(field.y*1.52+clump.g*3.);
        green*=vec3(.97,1.04,1.12)+vec3(.32,.09,-.26)*(sward.b+clump.g-1.);

        // single blades, where the camera is near enough to see them
        float near=1.-smoothstep(7.,26.,away);
        vec2 dx=dFdx(field)*.77, dy=dFdy(field)*.77;
        if(near>0.){
          vec3 b=textureGrad(blade,field*.77,dx,dy).rgb;
          float shade=b.r*1.5*mix(.55,1.1,b.b);
          green*=mix(vec3(1.),mix(vec3(.9,1.,.75),vec3(1.5,1.16,.9),b.g)*(.28+1.28*shade),near);
        }
        green=mix(green,vec3(.129,.102,.043)*(.5+grain.b),wear*(.35+.44*sward.r));
        vec3 col=mix(green,vec3(.92,.94,.89),chalk)*lit;

        // Wet sheen. Blades stand in every direction, so grass never mirrors a lamp: it only gets a little paler towards it, in its own colour, and the
        // lower the eye the more the blades hide it from each other.
        vec3 shine=vec3(0.), bent=vec3((lay-.5)*.16+.3*(grain.g-.5),0.,.2*(grain.r-.5));
        for(int i=0;i<4;i++){
          vec3 l=lamps[i]-ground;
          float d=length(l);
          vec3 h=l/d+eye+bent;
          float k=h.y*h.y/dot(h,h);
          shine+=lampLight[i]*(k*k*k*k*k*k*k/d);
        }
        col+=shine*(1.-.8*chalk)*(1.-.7*wear)*mix(green*3.2,vec3(.1),.45)*smoothstep(.0,.42,eye.y)*(.42+.86*grain.g+.36*clump.b)*12.;
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Turf';
  return mesh;
}

// A toroidal lattice in front of the lens. Seeds are world cells, so only blades
// at the faded outer boundary are recycled when the camera tracks the ball.
// Blades are for cameras down at the players. Each is drawn only while it is at least about two pixels wide: smaller ones turn into dark specks, and
// there the blades drawn into the turf itself (above) take over.
export function grassBlades(scene: THREE.Scene) {
  const geometry = new THREE.InstancedBufferGeometry();
  // Bundle 256 triangles per instance so drivers can process vertices in parallel.
  const block = new Float32Array(256 * 9);
  for (let i = 0; i < 256; i++) block.set([-.5, 0, i, .5, 0, i, 0, 1, i], i * 9);
  geometry.setAttribute('position', new THREE.BufferAttribute(block, 3));
  const uniforms = { grid: { value: 320 }, tall: { value: 900 }, lit: { value: new THREE.Color() } };
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: `
      uniform float grid, tall;
      uniform vec3 lit;
      varying vec3 colour;
      float hash(vec2 p){vec3 v=fract(p.xyx*.1031); v+=dot(v,v.yzx+33.33); return fract((v.x+v.y)*v.z);}
      void main(){
        const float spacing=.021;
        vec2 forward=normalize(-vec2(viewMatrix[0][2],viewMatrix[2][2]));
        vec2 origin=cameraPosition.xz+forward*grid*spacing*.4;
        float id=float(gl_InstanceID)*256.+position.z;
        vec2 cell=vec2(mod(id,grid),floor(id/grid))+floor(origin/spacing)-grid*.5;
        vec2 seed=vec2(hash(cell),hash(cell.yx+23.5));
        vec2 base=(cell+2.25*seed)*spacing;
        float wide=mix(.0045,.0085,seed.y);
        float pixels=wide*projectionMatrix[1][1]*.5*tall/max(.05,(projectionMatrix*viewMatrix*vec4(base.x,0.,base.y,1.)).w);
        float fade=1.-smoothstep(.3,.5,distance(base,origin)/(grid*spacing));
        fade*=1.-smoothstep(38.,39.,abs(base.y));
        fade*=1.-smoothstep(57.,58.,abs(base.x));
        fade*=smoothstep(.6,4.,length(vec2(abs(base.x)-51.,base.y)));
        // whole blades drop out one after another towards the edge; none shrinks to a speck
        float grown=smoothstep(0.,.25,fade*smoothstep(1.9,3.6,pixels)-.75*hash(cell+7.7));
        float h=position.y*(.013+.019*seed.x)*grown;
        vec2 lean=vec2(sign(sin(base.x*.4787))*.42+1.5*(seed.x-.5),1.7*(hash(cell+3.1)-.5));
        vec2 xz=base+lean*h+vec2(-forward.y,forward.x)*position.x*wide*grown;
        gl_Position=grown>0.?projectionMatrix*viewMatrix*vec4(xz.x,h,xz.y,1.):vec4(2.,2.,2.,1.);
        // the light of the turf it stands in: dark at the root, paler and drier at the tip
        vec3 green=mix(vec3(.028,.09,.02),mix(vec3(.066,.19,.042),vec3(.13,.21,.055),seed.y*seed.y),position.y);
        colour=green*lit*(.42+.85*position.y)*(.75+.5*seed.x);
      }`,
    fragmentShader: `
      varying vec3 colour;
      void main(){
        gl_FragColor=vec4(colour,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Blades';
  mesh.frustumCulled = false;
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    uniforms.tall.value = renderer.getRenderTarget()?.height ?? renderer.getDrawingBufferSize(size).y;
    groundLight(camera.position.x, camera.position.z, uniforms.lit.value);
    // too high above the grass to see a blade: nothing to draw
    geometry.instanceCount = camera.position.y > 7 ? 0 : (uniforms.grid.value ** 2) / 256;
  };
  scene.add(mesh);
  return (level: GraphicsLevel) => {
    mesh.visible = level === 'High' || level === 'Ultra';
    uniforms.grid.value = level === 'Ultra' ? 448 : 320;
  };
}
