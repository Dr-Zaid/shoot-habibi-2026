import * as THREE from 'three';
import { seat, perimeter } from './bowl';

/**
 * Eight boards in one picture, top to bottom, made by tools/boards.mjs: ADD OR CHANGE A BOARD THERE. Row 0 is the game's own name.
 * It arrives after the first frame; until then the boards are dark, as a screen that is not on yet.
 */
function picture(): THREE.Texture {
  const tex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}assets/boards/boards.webp`);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** Where (|x|, m) the boards start to step back towards the ends, and half the width (m) of the gap left behind each goal. */
const BOARD_END_FROM = 50.5;
const BOARD_GAP = 6;

export function addBoards(scene: THREE.Scene) {
  const vertices: number[] = [], uvs: number[] = [], indices: number[] = [];
  const panels = 32;
  const segments = panels * 12;
  // Behind each goal the boards stand further back and lower, and leave a dark gap right behind the net: the low camera of a penalty and the
  // replay's cameras behind the goal look past them, as in a real ground, instead of into one board.
  const end = (s: number) => {
    const p = seat(s, -3.4, 0);
    return THREE.MathUtils.smoothstep(Math.abs(p.x), BOARD_END_FROM, BOARD_END_FROM + 5);
  };
  const behindGoal = (s: number) => Math.abs(seat(s, -3.4, 0).z) < BOARD_GAP && end(s) > 0.99;
  // whole boards only: one that would reach into the gap is left out altogether, so no advert ends half way
  const gone = new Set<number>();
  for (let i = 0; i < segments; i++) if (behindGoal(((i + 0.5) / segments) * perimeter)) gone.add(Math.floor(((i + 0.5) / segments) * panels));
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const back = end(u * perimeter);
    const bottom = seat(u * perimeter, -3.4 + 2.3 * back, .035);
    const top = seat(u * perimeter, -3.25 + 2.3 * back, 1.35 - .4 * back);
    vertices.push(...bottom.toArray(), ...top.toArray());
    uvs.push(u * panels / 2, 0, u * panels / 2, 1);
    const j = 2 * i;
    if (i < segments && !gone.has(Math.floor(((i + 0.5) / segments) * panels))) indices.push(j, j + 2, j + 1, j + 2, j + 3, j + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  const time = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: { ads: { value: picture() }, time },
    vertexShader: `
      varying vec2 panel;
      void main(){
        panel=vec2(uv.x*2.,uv.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform sampler2D ads;
      uniform float time;
      varying vec2 panel;
      // Every fourth place keeps the game's own name. The others take turns.
      float design(float place, float turn){
        float n=mod(place,4.);
        return n<.5?0.:1.+mod(place-floor(place/4.)-1.+turn,7.);
      }
      vec3 ad(float row, vec2 at, vec2 dx, vec2 dy){
        return textureGrad(ads,vec2(at.x,(7.-row+clamp(at.y,.03,.97))/8.),dx,dy).rgb;
      }
      void main(){
        float place=floor(panel.x);
        vec2 at=vec2(fract(panel.x),panel.y);
        vec2 dx=dFdx(panel)*vec2(1.,.125), dy=dFdy(panel)*vec2(1.,.125);
        // one turn every nine seconds, running round the ring: the new board is wiped in behind a bright line
        float clock=time/9.-.035*mod(place,8.);
        float turn=floor(clock);
        float wipe=fract(clock)*11.-at.x-.12*at.y;
        float row=design(place,wipe>0.?turn:turn-1.);
        vec3 col=ad(row,at,dx,dy);
        float changes=step(.5,mod(place,4.));
        col+=changes*vec3(.9,1.,1.1)*exp(-abs(wipe)*70.);
        float sweep=fract(.11*time+.13*place)*3.-.6-at.x+.2*at.y;
        col*=1.+.22*exp(-sweep*sweep*60.);
        // rows of lamps, seen only from close by
        vec2 dots=panel*vec2(1160.,128.);
        float led=1.-smoothstep(.29,.55,length(fract(dots)-.5));
        col*=mix(.5+.8*led,1.,smoothstep(.2,.7,fwidth(dots.y)));
        float edge=min(min(at.x,1.-at.x)*9.4,min(at.y,1.-at.y));
        gl_FragColor=vec4(mix(vec3(.004,.006,.012),col*1.12,smoothstep(.012,.03,edge)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const board = new THREE.Mesh(geo, mat);
  board.name = 'Ribbon';
  scene.add(board);
  return (seconds: number) => { time.value = seconds; };
}
