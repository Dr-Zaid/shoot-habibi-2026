import * as THREE from 'three';
import { SIM } from '../../sim/config';
import type { Ball } from '../../sim/world';

// A damped spring lattice in goal-local coordinates. Shared seam vertices carry
// waves across the back, sides and roof. No forces are sent back to the ball.
export class GoalNet {
  readonly mesh: THREE.LineSegments;
  /** The same net with ropes of their real thickness, for the close cameras. Hidden in live play. */
  readonly ropes: THREE.Mesh;
  private readonly knots: THREE.DataTexture;
  readonly rest: Float32Array;
  private readonly position: THREE.BufferAttribute;
  private readonly velocity: Float32Array;
  private readonly links: number[][];
  private readonly fixed: boolean[];
  private active = 0;
  private touching = false;
  private speed = 0;
  /** The ball's velocity on the step before, the way out through each wall (see `gaps`). */
  private readonly out = [0, 0, 0];
  /** The last hit: the wall (0 back, 1 roof, 2 sides), the way out through it, steps since. */
  private readonly hit = { axis: 0, way: 1, steps: 999 };

  constructor(private readonly side: number) {
    const { width, height, depth } = SIM.goal;
    const nx = 14, ny = 18, nz = 54;
    const lookup = new Map<number, number>();
    const points: number[] = [], edges: number[] = [];
    this.fixed = [];
    this.links = [];
    for (let x = 0; x <= nx; x++) for (let y = 0; y <= ny; y++) for (let z = 0; z <= nz; z++) {
      if (x !== nx && y !== ny && z !== 0 && z !== nz) continue;
      const id = points.length / 3;
      const key = x * 10000 + y * 100 + z;
      const sag = Math.sin(Math.PI * x / nx) * Math.sin(Math.PI * z / nz);
      points.push(side * depth * x / nx, height * y / ny - .085 * sag, width * (z / nz - .5));
      lookup.set(key, id);
      this.fixed.push(x === 0 || y === 0 || (x === nx && y === ny && (z === 0 || z === nz)));
      this.links.push([]);
      for (const step of [10000, 100, 1]) {
        const k = lookup.get(key - step);
        if (k === undefined) continue;
        this.links[id]!.push(k);
        this.links[k]!.push(id);
        edges.push(id, k);
      }
    }
    this.rest = new Float32Array(points);
    this.position = new THREE.BufferAttribute(this.rest.slice(), 3).setUsage(THREE.DynamicDrawUsage);
    this.velocity = new Float32Array(points.length);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.position);
    geometry.setIndex(edges);
    this.mesh = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
      color: 0xe5f5ff, transparent: true, opacity: .56, depthWrite: false,
    }));
    this.mesh.name = 'net';
    this.mesh.frustumCulled = false;
    this.knots = knotTexture(points.length / 3);
    this.ropes = ropeMesh(edges, this.knots);
    this.mesh.add(this.ropes);
  }

  /** The knots as they hang now (goal-local), and whether they are moving. */
  get shape(): Float32Array {
    return this.position.array as Float32Array;
  }

  get moving(): boolean {
    return this.active > 0;
  }

  /**
   * Where the ball looks to be: the simulation's ball springs back from a wall that does not give, while the drawn net runs on outwards, so
   * close up they would part in mid-air. For the first moments after a hit the drawn ball rides out and back in the pocket it has made.
   * Changes `at` (simulation axes) in place.
   */
  pocket(ball: Pick<Ball, 'x' | 'y' | 'z' | 'inNet'>, at: { [k: number]: number }): void {
    const { axis, way, steps } = this.hit;
    if (ball.inNet !== this.side || steps > 40) return;
    // how far out the net stands right where the ball is (its foot is tied down, so a ball on the grass gets almost nothing)
    const wall = axis === 0 ? this.side * SIM.goal.depth : axis === 1 ? SIM.goal.height : (way * SIM.goal.width) / 2;
    const x = ball.x - (this.side * SIM.pitch.length) / 2;
    let sum = 0, weight = 1e-6;
    for (let k = 0; k < this.rest.length; k += 3) {
      if (Math.abs(this.rest[k + axis]! - wall) > .1) continue;
      const a = axis === 0 ? 0 : this.rest[k]! - x, b = axis === 1 ? 0 : this.rest[k + 1]! - ball.z, c = axis === 2 ? 0 : this.rest[k + 2]! + ball.y;
      const w = Math.exp(-(a * a + b * b + c * c) / .012);
      weight += w;
      sum += w * (this.position.array[k + axis]! - this.rest[k + axis]!) * way;
    }
    const bulge = Math.max(0, sum / weight);
    const r = SIM.ball.radius;
    const apart = axis === 0 ? SIM.goal.depth - (ball.x - this.side * SIM.pitch.length / 2) * this.side : axis === 1 ? SIM.goal.height - ball.z : SIM.goal.width / 2 - Math.abs(ball.y);
    const free = THREE.MathUtils.smoothstep(steps, 2, 34);
    const push = (bulge + Math.max(0, apart - r) * (1 - free)) * (1 - THREE.MathUtils.smoothstep(steps, 26, 40));
    if (axis === 0) at[0]! += way * push;
    else if (axis === 1) at[2]! += push;
    else at[1]! -= way * push;
  }

  /** Draws the ropes in this shape instead of the live net; null goes back to the live one. */
  close(shape: Float32Array | null): void {
    this.ropes.visible = shape !== null;
    // (the lines are the ropes' parent: hide them by their material, not by `visible`)
    (this.mesh.material as THREE.Material).visible = shape === null;
    if (!shape) return;
    const d = this.knots.image.data as Float32Array;
    for (let i = 0, k = 0; k < shape.length; i += 4, k += 3) {
      d[i] = shape[k]!;
      d[i + 1] = shape[k + 1]!;
      d[i + 2] = shape[k + 2]!;
    }
    this.knots.needsUpdate = true;
  }

  step(ball: Ball, restarted: boolean): void {
    if (restarted) {
      this.active = this.speed = 0;
      this.touching = false;
      this.out.fill(0);
      this.hit.steps = 999;
      this.velocity.fill(0);
      this.position.array.set(this.rest);
      this.position.needsUpdate = true;
      return;
    }
    const dx = ball.x - this.side * SIM.pitch.length / 2;
    const gaps = [SIM.goal.depth - dx * this.side, SIM.goal.height - ball.z, SIM.goal.width / 2 - Math.abs(ball.y)];
    const gap = Math.min(...gaps);
    const within = ball.inNet === this.side;
    // A quick ball meets the net and comes off it inside one step, so being close at the end of the step is not enough to go by: it has also
    // hit when it was on its way out through a wall it could reach, and no longer is.
    const now = [ball.vx * this.side, ball.vz, ball.vy * Math.sign(ball.y)];
    let axis = gap <= SIM.ball.radius + .008 ? gaps.indexOf(gap) : -1;
    for (let a = 0; a < 3; a++) if (this.out[a]! > 1.5 && now[a]! < .25 * this.out[a]! && gaps[a]! < SIM.ball.radius + .02 + 1.3 * this.out[a]! * SIM.dt) axis = a;
    const hit = within && axis >= 0;
    for (let a = 0; a < 3; a++) this.out[a] = within ? now[a]! : 0;
    this.hit.steps++;
    if (hit && !this.touching) {
      const direction = axis === 0 ? this.side : axis === 1 ? 1 : -Math.sign(ball.y);
      // A driven shot loads more neighbouring knots than a glancing touch.
      const spread = .16 + .18 * THREE.MathUtils.smoothstep(this.speed, 4, 29);
      const impulse = direction * THREE.MathUtils.clamp(this.speed * .64, 2, 17);
      for (let k = 0; k < this.rest.length; k += 3) {
        if (this.fixed[k / 3]) continue;
        const r2 = (this.rest[k]! - dx) ** 2 + (this.rest[k + 1]! - ball.z) ** 2 + (this.rest[k + 2]! + ball.y) ** 2;
        this.velocity[k + axis]! += Math.exp(-r2 / spread) * impulse;
      }
      if (this.speed > 4) Object.assign(this.hit, { axis, way: direction, steps: 0 });
      this.active = 132;
    }
    this.speed = Math.hypot(ball.vx, ball.vy, ball.vz);
    this.touching = hit;
    if (!this.active) return;

    const p = this.position.array;
    // Integrate all velocities before moving knots, so propagation is symmetric.
    for (let i = 0; i < this.links.length; i++) {
      if (this.fixed[i]) continue;
      const neighbours = this.links[i]!;
      for (let a = 0; a < 3; a++) {
        const k = 3 * i + a;
        const offset = p[k]! - this.rest[k]!;
        let pull = 0;
        for (const n of neighbours) pull += p[3 * n + a]! - this.rest[3 * n + a]! - offset;
        this.velocity[k] = (.947 - .014 * Math.min(1, Math.abs(offset))) * this.velocity[k]! + SIM.dt * (780 * pull - 66 * offset);
      }
    }
    for (let k = 0; k < p.length; k++) p[k]! += SIM.dt * this.velocity[k]!;
    if (--this.active === 0) {
      p.set(this.rest);
      this.velocity.fill(0);
    }
    this.position.needsUpdate = true;
  }
}

const KNOTS_WIDE = 64;

function knotTexture(count: number): THREE.DataTexture {
  const rows = Math.ceil(count / KNOTS_WIDE);
  return new THREE.DataTexture(new Float32Array(KNOTS_WIDE * rows * 4), KNOTS_WIDE, rows, THREE.RGBAFormat, THREE.FloatType);
}

/** One flat ribbon per rope, turned to the camera: 4.5 mm thick, and never thinner than two pixels (it fades instead, so it does not crawl). */
function ropeMesh(edges: readonly number[], knots: THREE.DataTexture): THREE.Mesh {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('rope', new THREE.InstancedBufferAttribute(new Float32Array(edges), 2));
  geometry.instanceCount = edges.length / 2;
  const size = { value: new THREE.Vector2(1600, 900) };
  const material = new THREE.ShaderMaterial({
    uniforms: { knots: { value: knots }, size },
    // (coverage, not blending: every sample is rope or not, colour and depth together, which is what the lens blur needs)
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    vertexShader: `
      attribute vec2 rope;
      uniform sampler2D knots;
      uniform vec2 size;
      varying float cover, across;
      vec4 knot(float id){ return vec4(texelFetch(knots,ivec2(int(id)%${KNOTS_WIDE},int(id)/${KNOTS_WIDE}),0).xyz,1.); }
      void main(){
        vec4 a=projectionMatrix*modelViewMatrix*knot(rope.x), b=projectionMatrix*modelViewMatrix*knot(rope.y);
        // a rope that runs past the lens is cut at the near side
        if(a.w<.05&&b.w<.05){ gl_Position=vec4(2.,2.,2.,1.); return; }
        if(a.w<.05) a=mix(b,a,(b.w-.05)/(b.w-a.w));
        if(b.w<.05) b=mix(a,b,(a.w-.05)/(a.w-b.w));
        vec2 run=(b.xy/b.w-a.xy/a.w)*size;
        vec2 aside=normalize(vec2(-run.y,run.x)+vec2(1e-5,0.));
        vec4 p=position.x<.5?a:b;
        float px=.0045*projectionMatrix[1][1]*.5*size.y/p.w;
        float wide=max(px,2.2);
        // right in front of the lens a rope is out of focus: a real one there is a faint thread, not a bar
        cover=min(1.,px/wide)*mix(.12,1.,smoothstep(.8,7.,p.w));
        across=position.y;
        p.xy+=aside*position.y*wide/size*p.w;
        gl_Position=p;
      }`,
    fragmentShader: `
      varying float cover, across;
      void main(){
        float edge=1.-smoothstep(.55,1.,abs(across));
        gl_FragColor=vec4(vec3(.7,.75,.8)*(1.-.25*across*across),(.06+.89*cover)*(.35+.65*edge));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'ropes';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget();
    if (target) size.value.set(target.width, target.height);
    else renderer.getDrawingBufferSize(size.value);
  };
  return mesh;
}
