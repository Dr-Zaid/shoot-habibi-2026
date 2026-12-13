import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { CharacterLook } from '../character';
import type { GraphicsLevel } from '../../ui/graphics';
import { bays, perimeter, rowAt, rows, seat } from './bowl';

// Eight arm positions, sixteen outfits per end: the kit's shirt on most, everyday clothes on the rest, scarves, caps and flags.
// Each rectangle has a transparent gutter.
const COLUMNS = 32;
function supporters(home: string, away: string) {
  const canvas = document.createElement('canvas');
  canvas.width = COLUMNS * 64;
  canvas.height = 8 * 96;
  const g = canvas.getContext('2d')!;
  for (let col = 0; col < COLUMNS; col++) for (let frame = 0; frame < 8; frame++) {
    g.save();
    g.translate(col * 64 + 32, (7 - frame) * 96);
    const half = COLUMNS / 2;
    const shirt = col < half ? home : away;
    const c = col % half;
    const cloth = [shirt, shirt, '#e2e9ed', shirt, '#172437', '#323648', shirt, '#d5d2c6', shirt, '#7a2f2a', shirt, '#4d6f9a', shirt, '#1b1b1f', '#5d6b45', shirt][c]!;
    const skin = ['#a46944', '#dd9d70', '#75482e', '#ebb68c', '#c28259', '#8a5638', '#f0c39e'][col % 7]!;
    const hair = ['#221821', '#3b2a1e', '#0f0d10', '#6b4a2b', '#8c8174', '#221821'][col % 6]!;
    const cap = c % 5 === 1;
    const scarf = c % 4 === 2;
    const flag = c % 6 === 0;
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
      const reach = lift * (c % 3 === 1 && side < 0 ? .38 : 1);
      limb(5, 62, 7, 91, 8, '#172036');
      limb(10, 39, 17 + 4 * reach, 55 - 30 * reach, 7, cloth);
      limb(17 + 4 * reach, 55 - 30 * reach, 14 + 9 * reach, 67 - 58 * reach, 5, skin);
    }
    const jersey = g.createLinearGradient(-13, 0, 13, 0);
    jersey.addColorStop(0, '#172845');
    jersey.addColorStop(.3, cloth);
    jersey.addColorStop(1, cloth);
    g.fillStyle = jersey;
    g.beginPath();
    g.roundRect(-11 - c % 3, 34, 22 + 2 * (c % 3), 33, 5);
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
    g.fillStyle = cap ? shirt : hair;
    g.beginPath();
    g.ellipse(0, 23, 7.6, 4 + col % 3, 0, 0, Math.PI * 2);
    g.fill();
    if (cap) g.fillRect(-8, 23, 18, 2);
    g.fillStyle = '#281e26';
    g.fillRect(-4, 27, 2, 2);
    g.fillRect(2, 27, 2, 2);
    g.fillRect(-2, 31, 4, frame > 4 ? 3 : 1);
    g.fillStyle = 'rgba(24,11,30,.23)';
    g.fillRect(-6, 25, 4, 8);
    g.fillRect(-6, 33, 12, 3);
    if (scarf) {
      // a scarf round the neck, or held up over the head when he cheers
      const y = frame >= 5 ? 65 - 58 * lift : 36;
      g.fillStyle = shirt;
      g.fillRect(-25 + (frame >= 5 ? 0 : 13), y, frame >= 5 ? 50 : 24, frame >= 5 ? 7 : 5);
      g.fillStyle = '#eff7ff';
      for (const u of frame >= 5 ? [-20, -15, 13, 18] : [-9, 7]) g.fillRect(u, y, 2, frame >= 5 ? 7 : 5);
    }
    if (flag && frame >= 3) {
      // a small flag on a stick in the raised hand
      const hx = 14 + 9 * lift, hy = 67 - 58 * lift;
      g.strokeStyle = '#d9d4c8';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(hx, hy + 4);
      g.lineTo(hx + 2, hy - 20);
      g.stroke();
      g.fillStyle = shirt;
      g.fillRect(hx + 2, hy - 20, 16, 11);
      g.fillStyle = '#f2f4f6';
      g.fillRect(hx + 2, hy - 16, 16, 3);
    }
    g.restore();
  }
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  return atlas;
}

/**
 * The crowd at Minimum: two people a seat block on every row, flat cards of colour (a shirt, a head, the dark seat behind) on the
 * terraces. Opaque and in one draw, so it costs about what the empty seats it covers did.
 */
function paintedBand(colours: THREE.Color[]): THREE.Mesh {
  const positions: number[] = [], uvs: number[] = [], tones: number[] = [];
  let seed = 4242;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const divisions = bays * 6;
  for (let i = 0; i < divisions; i++) {
    if (i % 6 === 0) continue;
    for (let row = 0; row < rows; row++) {
      if (row % 16 < 5 && i % 6 === 3) continue;
      const { depth, y } = rowAt(row);
      for (let k = 0; k < 2; k++) {
        const a = perimeter * (i + (k + .12 + .1 * random()) / 2) / divisions, b = a + perimeter * .36 / divisions;
        const h = .82 + .22 * random();
        const p = seat(a, depth + .43, y), q = seat(b, depth + .43, y), lift = y + h;
        const homeEnd = p.x + (random() - .5) * 13 < 0;
        const pick = random();
        const colour = pick < .62 ? (homeEnd ? 0 : 1) : 2 + Math.floor(random() * 4);
        const tone = colour + Math.min(.99, (.23 + .48 * random()) * (1 - .023 * y) * 1.25);
        const skin = Math.floor(random() * 4);
        for (const [x, yy, z, u, v] of [[p.x, y, p.z, 0, 0], [q.x, y, q.z, 1, 0], [q.x, lift, q.z, 1, 1], [p.x, y, p.z, 0, 0], [q.x, lift, q.z, 1, 1], [p.x, lift, p.z, 0, 1]] as const) {
          positions.push(x, yy, z);
          uvs.push(u + 2 * skin, v);
          tones.push(tone);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('tone', new THREE.Float32BufferAttribute(tones, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { colours: { value: colours } },
    side: THREE.DoubleSide,
    vertexShader: `
      attribute float tone;
      varying vec2 at;
      varying float vTone;
      void main(){
        at=uv;
        vTone=tone;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        if(cameraPosition.y<60. && position.z>37. && cameraPosition.z>36.) gl_Position=vec4(2.,2.,2.,1.);
      }`,
    fragmentShader: `
      uniform vec3 colours[6];
      varying vec2 at;
      varying float vTone;
      void main(){
        int which=int(vTone);
        float light=fract(vTone);
        vec3 shirt=colours[0];
        for(int i=1;i<6;i++) if(i==which) shirt=colours[i];
        float u=fract(at.x*.5)*2.;
        vec3 skin=vec3(.66,.42,.28)*(.55+.2*floor(at.x*.5));
        vec3 seatBack=vec3(.035,.06,.1);
        vec3 c=shirt*(.75+.25*at.y);
        if(at.y>.68) c=abs(u-.5)<.2+.06*(at.y-.68)*-4.? skin:seatBack;
        if(at.y>.92&&abs(u-.5)<.2) c=mix(skin,vec3(.06,.04,.05),.7);
        gl_FragColor=vec4(c*light+vec3(.005,.01,.022),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Supporters (painted)';
  mesh.visible = false;
  // drawn before the terraces, so the seats it covers are not drawn as well
  mesh.renderOrder = -1;
  return mesh;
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
        places.push(p.x, y + .17 * random(), p.z, (homeEnd ? 0 : COLUMNS / 2) + random() * (COLUMNS / 2 - .01));
      }
    }
    this.total = places.length / 4;
    this.geometry.setAttribute('place', new THREE.InstancedBufferAttribute(new Float32Array(places), 4));
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      // (soft cut-out edges: every sample is fan or not, so the near rows of a close camera have no stair-stepped outline)
      alphaToCoverage: true,
      vertexShader: `
        attribute vec4 place;
        uniform float time;
        uniform vec2 noise;
        varying vec2 atlas;
        varying float light;
        varying float soft;
        void main(){
          float seed=fract(place.w);
          float reaction=place.w<${COLUMNS / 2}.?noise.x:noise.y;
          float wave=sin(time*(4.5+seed*3.)+place.x*.32+place.z*.41+seed*15.);
          // Shared pulse per section, with individual delays and jump heights.
          float section=sin(time*7.2+floor(place.x*.12)*.9+floor(place.z*.12)*.6);
          float cheer=smoothstep(seed*.46+place.y*.006,.65+seed*.34,reaction);
          float leap=smoothstep(.68,.98,reaction)*max(0.,section*.7+wave*.3);
          float phase=clamp(.09+.1*wave+cheer*(.82+.26*wave),0.,1.);
          float rise=.04*wave+cheer*(.33+.16*wave)+leap*(.22+.22*seed);
          vec4 v=viewMatrix*vec4(place.xyz,1.);
          v.xy+=vec2(position.x*1.34*(.88+.24*fract(seed*13.7))+wave*.045,uv.y*(1.79+seed*.43)-.46+rise);
          gl_Position=projectionMatrix*v;
          if(cameraPosition.y<60. && place.z>37. && cameraPosition.z>36.) gl_Position=vec4(2.,2.,2.,1.);
          vec2 face=vec2(fract(seed*7.31)<.5?uv.x:1.-uv.x,uv.y);
          atlas=(face+vec2(floor(place.w),floor(phase*7.+.5)))/vec2(${COLUMNS}.,8.);
          light=(.23+.48*seed)*(1.-.023*place.y);
          // the rows a close camera sees from a few metres are drawn from a softer picture: drawn people, not blocks
          soft=1.3*(1.-smoothstep(18.,50.,distance(cameraPosition,place.xyz)));
        }`,
      fragmentShader: `
        uniform sampler2D fans;
        varying vec2 atlas;
        varying float light;
        varying float soft;
        void main(){
          vec4 c=texture(fans,atlas,soft);
          float cover=smoothstep(.18,.5,c.a);
          if(cover<.02) discard;
          // (a see-through texel of the picture is black: dividing by the cover takes the black out of the blurred edges)
          gl_FragColor=vec4(c.rgb/max(c.a,.05)*light+vec3(.005,.01,.022),cover);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'Supporters';
    scene.add(this.mesh);
    this.band = paintedBand(this.bandColours);
    scene.add(this.band);
  }
  /** The shirts of the two ends, then everyday clothes: the painted band's colours. */
  private readonly bandColours = ['#267ed5', '#ed4242', '#dfe5ea', '#1a2638', '#34384a', '#cfcbbf'].map((c) => new THREE.Color(c));
  private readonly band: THREE.Mesh;

  teams(looks: readonly CharacterLook[]) {
    this.uniforms.fans.value.dispose();
    const home = looks[1]?.kit.shirt ?? '#267ed5', away = looks[12]?.kit.shirt ?? looks[0]!.kit.shirt;
    this.uniforms.fans.value = supporters(home, away);
    this.bandColours[0]!.set(home);
    this.bandColours[1]!.set(away);
  }

  /** Call after every simulation step. The noise swells and dies away (it used to jump), so a goal in slow motion shows the stand getting up. */
  step(world: World): void {
    const { ball } = world;
    const end = world.players[0]?.keeper.side || -1;
    const x = -ball.x * end;
    const goal = -ball.inNet * end;
    const central = 1 - THREE.MathUtils.smoothstep(Math.abs(ball.y), 8, 30);
    const attack = THREE.MathUtils.smoothstep(Math.abs(x), 21, 48) * (.68 + .32 * central);
    const roar = (side: number) => goal === side ? 1 : goal ? .03 : .08 + attack * (side * x > 0 ? .69 : .24);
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
    this.band.visible = level === 'Minimum';
    this.geometry.instanceCount = Math.floor(this.total * (level === 'Low' ? .5 : level === 'Medium' ? .75 : 1));
  }
}
