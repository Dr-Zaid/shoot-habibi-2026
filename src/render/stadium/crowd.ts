import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { CharacterLook } from '../character';
import type { GraphicsLevel } from '../../ui/graphics';
import { bays, perimeter, rowAt, rows, seat } from './bowl';

// Eight arm positions, eight outfits per end. Each rectangle has a transparent gutter.
function supporters(home: string, away: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 16 * 64;
  canvas.height = 8 * 96;
  const g = canvas.getContext('2d')!;
  for (let col = 0; col < 16; col++) for (let frame = 0; frame < 8; frame++) {
    g.save();
    g.translate(col * 64 + 32, (7 - frame) * 96);
    const shirt = col < 8 ? home : away;
    const cloth = [shirt, shirt, '#e2e9ed', shirt, '#172437', '#323648', shirt, '#d5d2c6'][col % 8]!;
    const skin = ['#a46944', '#dd9d70', '#75482e', '#ebb68c', '#c28259'][col % 5]!;
    const lift = frame / 7;
    g.lineCap = 'round';
    for (const side of [-1, 1]) {
      const limb = (fromX: number, fromY: number, toX: number, toY: number, width: number, colour: string) => {
        g.strokeStyle = colour;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(fromX * side, fromY);
        g.lineTo(toX * side, toY);
        g.stroke();
      };
      limb(5, 62, 7, 91, 8, '#172036');
      limb(10, 39, 17 + 4 * lift, 55 - 30 * lift, 7, cloth);
      limb(17 + 4 * lift, 55 - 30 * lift, 14 + 9 * lift, 67 - 58 * lift, 5, skin);
    }
    const jersey = g.createLinearGradient(-13, 0, 13, 0);
    jersey.addColorStop(0, '#172845');
    jersey.addColorStop(.3, cloth);
    jersey.addColorStop(1, cloth);
    g.fillStyle = jersey;
    g.beginPath();
    g.roundRect(-12, 34, 24, 33, 5);
    g.fill();
    const fold = g.createLinearGradient(0, 34, 0, 67);
    fold.addColorStop(0, 'rgba(255,255,255,.27)');
    fold.addColorStop(.27, 'rgba(0,0,0,0)');
    fold.addColorStop(1, 'rgba(3,7,27,.65)');
    g.fillStyle = fold;
    g.fill();
    g.fillStyle = col % 2 ? '#fff' : shirt;
    g.fillRect(-12, 41, 24, 3);
    g.fillStyle = skin;
    g.beginPath();
    g.ellipse(0, 28, 7, 9, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = col % 3 === 1 ? shirt : '#221821';
    g.beginPath();
    g.ellipse(0, 23, 7.6, 4 + col % 3, 0, 0, Math.PI * 2);
    g.fill();
    if (col % 3 === 1) g.fillRect(-8, 23, 18, 2);
    g.fillStyle = '#281e26';
    g.fillRect(-4, 27, 2, 2);
    g.fillRect(2, 27, 2, 2);
    g.fillRect(-2, 31, 4, frame > 4 ? 3 : 1);
    g.fillStyle = 'rgba(24,11,30,.23)';
    g.fillRect(-6, 25, 4, 8);
    g.fillRect(-6, 33, 12, 3);
    if (frame >= 6 && col % 3 === 0) {
      g.fillStyle = shirt;
      g.fillRect(-25, 65 - 58 * lift, 50, 7);
      g.fillStyle = '#eff7ff';
      for (const u of [-20, -15, 13, 18]) g.fillRect(u, 65 - 58 * lift, 2, 7);
    }
    g.restore();
  }
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  return atlas;
}

export class Crowd {
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly uniforms = {
    fans: { value: supporters('#267ed5', '#ed4242') }, time: { value: 0 }, noise: { value: new THREE.Vector2() },
  };
  private readonly mesh: THREE.Mesh;
  private readonly total: number;
  /** How loud the home and the away end are now, and the simulation time of that. */
  readonly mood = { home: .08, away: .08, time: -1 };

  constructor(scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry.setIndex(quad.index);
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('uv', quad.getAttribute('uv'));
    const places: number[] = [];
    let seed = 993;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    // Interleaving the columns keeps a full bowl at lower levels of detail.
    for (const offset of [0, 2, 1, 3]) for (let bay = 0; bay < bays; bay++) for (let row = 0; row < rows; row++) {
      const { depth, y } = rowAt(row);
      const seats = 16 + 4 * Math.floor(row / 10);
      for (let i = offset; i < seats; i += 4) {
        const u = (i + .5 + .28 * (random() - .5) + .2 * (row % 2)) / seats;
        if (u < 1 / 6 || (row % 16 < 5 && u > .5 && u < 2 / 3)) continue;
        const p = seat((bay + u) * perimeter / bays, depth + .43, y);
        const homeEnd = p.x + (random() - .5) * 13 < 0;
        places.push(p.x, y + .17 * random(), p.z, (homeEnd ? 0 : 8) + random() * 7.99);
      }
    }
    this.total = places.length / 4;
    this.geometry.setAttribute('place', new THREE.InstancedBufferAttribute(new Float32Array(places), 4));
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        attribute vec4 place;
        uniform float time;
        uniform vec2 noise;
        varying vec2 atlas;
        varying float light;
        void main(){
          float seed=fract(place.w);
          float reaction=place.w<8.?noise.x:noise.y;
          float wave=sin(time*(4.5+seed*3.)+place.x*.32+place.z*.41+seed*15.);
          float cheer=smoothstep(seed*.6,.63+seed*.37,reaction);
          float phase=clamp(.09+.1*wave+cheer*(.82+.26*wave),0.,1.);
          float rise=.04*wave+cheer*(.38+.21*wave);
          vec4 v=viewMatrix*vec4(place.xyz,1.);
          v.xy+=vec2(position.x*1.34+wave*.045,uv.y*(1.88+seed*.28)-.46+rise);
          gl_Position=projectionMatrix*v;
          if(cameraPosition.y<60. && place.z>37. && cameraPosition.z>36.) gl_Position=vec4(2.,2.,2.,1.);
          atlas=(uv+vec2(floor(place.w),floor(phase*7.+.5)))/vec2(16.,8.);
          light=(.23+.48*seed)*(1.-.023*place.y);
        }`,
      fragmentShader: `
        uniform sampler2D fans;
        varying vec2 atlas;
        varying float light;
        void main(){
          vec4 c=texture2D(fans,atlas);
          if(c.a<.32) discard;
          gl_FragColor=vec4(c.rgb*light+vec3(.005,.01,.022),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'Supporters';
    scene.add(this.mesh);
  }

  teams(looks: readonly CharacterLook[]) {
    this.uniforms.fans.value.dispose();
    this.uniforms.fans.value = supporters(looks[1]?.kit.shirt ?? '#267ed5', looks[12]?.kit.shirt ?? looks[0]!.kit.shirt);
  }

  /** Call after every simulation step. The noise swells and dies away (it used to jump), so a goal in slow motion shows the stand getting up. */
  step(world: World): void {
    const { ball } = world;
    const end = world.players[0]?.keeper.side || -1;
    const x = -ball.x * end;
    const goal = -ball.inNet * end;
    const attack = THREE.MathUtils.smoothstep(Math.abs(x), 21, 48);
    const roar = (side: number) => goal === side ? 1 : goal ? .03 : .08 + attack * (side * x > 0 ? .61 : .22);
    const m = this.mood;
    const follows = world.time >= m.time && world.time - m.time < .1;
    const swell = (now: number, want: number) => follows ? now + (want - now) * (want > now ? .075 : .03) : want;
    m.home = swell(m.home, roar(1));
    m.away = swell(m.away, roar(-1));
    m.time = world.time;
  }

  /** Draws the crowd at a moment: live, or one read back from the replay's recording. */
  show(home: number, away: number, time: number, level: GraphicsLevel): void {
    this.uniforms.noise.value.set(home, away);
    this.uniforms.time.value = time;
    this.mesh.visible = level !== 'Minimum';
    this.geometry.instanceCount = Math.floor(this.total * (level === 'Low' ? .5 : level === 'Medium' ? .75 : 1));
  }
}
