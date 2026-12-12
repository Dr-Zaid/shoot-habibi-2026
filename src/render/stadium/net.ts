import * as THREE from 'three';
import { SIM } from '../../sim/config';
import type { Ball } from '../../sim/world';

// A damped spring lattice in goal-local coordinates. Shared seam vertices carry
// waves across the back, sides and roof. No forces are sent back to the ball.
export class GoalNet {
  readonly mesh: THREE.LineSegments;
  private readonly rest: Float32Array;
  private readonly position: THREE.BufferAttribute;
  private readonly velocity: Float32Array;
  private readonly links: number[][];
  private readonly fixed: boolean[];
  private active = 0;
  private touching = false;
  private speed = 0;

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
  }

  step(ball: Ball, restarted: boolean): void {
    if (restarted) {
      this.active = this.speed = 0;
      this.touching = false;
      this.velocity.fill(0);
      this.position.array.set(this.rest);
      this.position.needsUpdate = true;
      return;
    }
    const dx = ball.x - this.side * SIM.pitch.length / 2;
    const gaps = [SIM.goal.depth - dx * this.side, SIM.goal.height - ball.z, SIM.goal.width / 2 - Math.abs(ball.y)];
    const gap = Math.min(...gaps);
    const hit = ball.inNet === this.side && gap <= SIM.ball.radius + .008;
    if (hit && !this.touching) {
      const axis = gaps.indexOf(gap);
      const direction = axis === 0 ? this.side : axis === 1 ? 1 : -Math.sign(ball.y);
      const impulse = direction * THREE.MathUtils.clamp(this.speed * .64, 2, 17);
      for (let k = 0; k < this.rest.length; k += 3) {
        if (this.fixed[k / 3]) continue;
        const r2 = (this.rest[k]! - dx) ** 2 + (this.rest[k + 1]! - ball.z) ** 2 + (this.rest[k + 2]! + ball.y) ** 2;
        this.velocity[k + axis]! += Math.exp(-r2 / .28) * impulse;
      }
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
        this.velocity[k] = .938 * this.velocity[k]! + SIM.dt * (780 * pull - 66 * offset);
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
