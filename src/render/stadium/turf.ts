import * as THREE from 'three';
import { SIM } from '../../sim/config';
import type { GraphicsLevel } from '../../ui/graphics';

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

export function turf(lines: THREE.Texture, margin: number) {
  const tile = fibres();
  const size = new THREE.Vector2(SIM.pitch.length + margin * 2, SIM.pitch.width + margin * 2);
  const mat = new THREE.MeshStandardMaterial({ map: lines });
  mat.onBeforeCompile = shader => {
    shader.uniforms.fibre = { value: tile };
    shader.uniforms.fieldSize = { value: size };
    shader.fragmentShader = 'uniform sampler2D fibre; uniform vec2 fieldSize;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
        vec2 field=(vMapUv-.5)*fieldSize;
        vec4 grain=texture2D(fibre,field*vec2(.085,.052));
        vec3 clump=texture2D(fibre,field*.012).rgb;
        vec3 sward=texture2D(fibre,field*.0016).rgb;
        float chalk=texture2D(map,vMapUv).a;
        float lane=(field.x+.014*(clump.g-.5))/6.5625;
        float cut=smoothstep(-.028,.028,sin(3.141593*lane));
        float nap=mix(-1.,1.,cut);
        float irregular=.18*(sward.g-.5)+.19*(clump.r-.5)+.46*(grain.r-.5);
        float wear=1.-smoothstep(.21,1.16,length(vec2((abs(field.x)-51.)/4.1,field.y/5.8))
                   +.49*(clump.y-.5)+.48*(grain.z-.5));
        vec3 green=mix(vec3(.022,.109,.033),vec3(.036,.157,.048),cut);
        green*=1.+irregular+.033*sin(field.y*1.52)+.014*sin(field.x*32.);
        green=mix(green,vec3(.129,.102,.043)*(.5+grain.b),wear*(.35+.44*sward.r));
        diffuseColor.rgb=mix(green,vec3(.92,.94,.89),chalk);
      `)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.57+.115*grain.g,.83,max(chalk,wear));')
      .replace('#include <normal_fragment_maps>', `
        vec3 bent=vec3(nap*.089+.18*(grain.g-.5),0.,.13*(grain.r-.5));
        normal=normalize(normal+mat3(viewMatrix)*bent*(1.-chalk));
      `);
  };
  return new THREE.Mesh(new THREE.PlaneGeometry(size.x, size.y), mat);
}

// A toroidal lattice in front of the lens. Seeds are world cells, so only blades
// at the faded outer boundary are recycled when the camera tracks the ball.
export function grassBlades(scene: THREE.Scene) {
  const geometry = new THREE.InstancedBufferGeometry();
  // Bundle 256 triangles per instance so drivers can process vertices in parallel.
  const block = new Float32Array(256 * 9);
  for (let i = 0; i < 256; i++) block.set([-.5, 0, i, .5, 0, i, 0, 1, i], i * 9);
  geometry.setAttribute('position', new THREE.BufferAttribute(block, 3));
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { grid: { value: 256 } },
    vertexShader: `
      uniform float grid;
      varying vec3 colour;
      float hash(vec2 p){vec3 v=fract(p.xyx*.1031); v+=dot(v,v.yzx+33.33); return fract((v.x+v.y)*v.z);}
      void main(){
        float aerial=smoothstep(2.,16.,cameraPosition.y);
        float spacing=mix(.038,.099,aerial);
        vec2 forward=normalize(-vec2(viewMatrix[0][2],viewMatrix[2][2]));
        vec2 origin=cameraPosition.xz+forward*mix(3.6,22.,aerial);
        float id=float(gl_InstanceID)*256.+position.z;
        vec2 cell=vec2(mod(id,grid),floor(id/grid))+floor(origin/spacing)-grid*.5;
        vec2 seed=vec2(hash(cell),hash(cell.yx+23.5));
        vec2 base=(cell+2.25*seed)*spacing;
        float fade=1.-smoothstep(.16,.5,distance(base,origin)/(grid*spacing));
        fade*=1.-smoothstep(31.,41.,cameraPosition.y);
        fade*=1.-smoothstep(38.,39.,abs(base.y));
        fade*=1.-smoothstep(57.,58.,abs(base.x));
        fade*=smoothstep(.6,4.,length(vec2(abs(base.x)-51.,base.y)));
        float h=position.y*(.019+.044*seed.x)*fade;
        vec2 lean=vec2(sign(sin(base.x*.4787))*.36+seed.x-.5,seed.y-.5);
        vec2 xz=base+lean*h+vec2(-forward.y,forward.x)*position.x*mix(.007,.018,aerial)*fade;
        gl_Position=projectionMatrix*viewMatrix*vec4(xz.x,h,xz.y,1.);
        colour=mix(vec3(.009,.051,.017),vec3(.085,.27,.073),.6*position.y+.4*seed.y);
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
  mesh.frustumCulled = false;
  scene.add(mesh);
  return (level: GraphicsLevel) => {
    mesh.visible = level === 'High' || level === 'Ultra';
    const grid = level === 'Ultra' ? 384 : 256;
    geometry.instanceCount = grid * grid / 256;
    material.uniforms.grid!.value = grid;
  };
}
