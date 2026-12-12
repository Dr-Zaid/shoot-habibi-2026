import * as THREE from 'three';
import { seat, perimeter } from './bowl';

// Two repeating panels. The typography stays still between sweeps for readability.
function lettering() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = 'italic 900 96px Arial, sans-serif';
  for (let i = 0; i < 2; i++) {
    const x = i * 1024;
    ctx.fillText('YOUR AD HERE', x + 512, 68, 780);
    for (const edge of [x + 22, x + 922]) {
      for (let stripe = 0; stripe < 3; stripe++) {
        const u = edge + stripe * 23;
        ctx.beginPath();
        ctx.moveTo(u, 95);
        ctx.lineTo(u + 20, 33);
        ctx.lineTo(u + 32, 33);
        ctx.lineTo(u + 12, 95);
        ctx.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function addBoards(scene: THREE.Scene) {
  const vertices: number[] = [], uvs: number[] = [], indices: number[] = [];
  const panels = 32;
  const segments = panels * 12;
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const bottom = seat(u * perimeter, -3.4, .035);
    const top = seat(u * perimeter, -3.25, 1.35);
    vertices.push(...bottom.toArray(), ...top.toArray());
    uvs.push(u * panels / 2, 0, u * panels / 2, 1);
    const j = 2 * i;
    if (i < segments) indices.push(j, j + 2, j + 1, j + 2, j + 3, j + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  const time = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { ad: { value: lettering() }, time },
    vertexShader: `
      varying vec2 panel;
      void main(){
        panel=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform sampler2D ad;
      uniform float time;
      varying vec2 panel;
      void main(){
        float cell=fract(panel.x*2.);
        float edge=min(min(cell,1.-cell)*8.,min(panel.y,1.-panel.y));
        float sweep=fract(.52*panel.x-.18*time-.018*panel.y);
        float pulse=smoothstep(.0,.07,sweep)*(1.-smoothstep(.07,.16,sweep));
        float change=smoothstep(-.04,.04,cos(.93*time-3.14159*floor(panel.x*2.))+.33*(cell-.5)-.1*panel.y);
        vec3 ink=vec3(.006,.014,.054);
        vec3 aqua=vec3(.014,.84,.72);
        vec3 bg=mix(ink,aqua,change);
        vec3 text=mix(vec3(1.25,1.38,1.48),ink,change);
        vec3 col=mix(bg,text,texture2D(ad,panel).a);
        col+=vec3(.04,.23,.33)*pulse;
        vec2 dotUV=panel*vec2(1024.,64.);
        float led=1.-smoothstep(.29,.53,length(fract(dotUV)-.5));
        col*=mix(.56+.54*led,1.,smoothstep(.24,.92,fwidth(dotUV.y)));
        gl_FragColor=vec4(mix(ink,col,smoothstep(.018,.036,edge)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const board = new THREE.Mesh(geo, mat);
  board.name = 'Ribbon';
  scene.add(board);
  return (seconds: number) => { time.value = seconds; };
}
