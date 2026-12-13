import * as THREE from 'three';
import { contactTexture } from '../film';
import { J } from '../../motion';
import type { GraphicsLevel } from '../../ui/graphics';
import type { Character } from '../character';
import { lamps } from './floodlights';

// Each instance covers just one projected pose. Pack two projected joints per vec4.
// The higher a limb, the softer its shadow: a lamp bank is metres wide.
// Joining the limbs in the fragment shader gives one soft silhouette with no dark seams at the joints.
const pairs = {
  trunk: [J.pelvis, J.chest], head: [J.neck, J.head], hips: [J.hipL, J.hipR],
  legL: [J.kneeL, J.ankleL], legR: [J.kneeR, J.ankleR], toes: [J.toeL, J.toeR],
  shoulders: [J.shoulderL, J.shoulderR], armL: [J.elbowL, J.wristL], armR: [J.elbowR, J.wristR],
};
const names = Object.keys(pairs);
const joints = Object.values(pairs).flat();
const stride = 4 + joints.length * 2;
const varying = names.map(name => `varying vec4 ${name};`).join('\n');

const vertexShader = `
  attribute vec4 bounds;
  ${names.map(name => `attribute vec4 a_${name};`).join('\n')}
  ${varying}
  varying vec2 p;
  uniform float lift;
  void main() {
    ${names.map(name => `${name} = a_${name};`).join('\n')}
    p = mix(bounds.xy, bounds.zw, uv);
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x, lift, p.y, 1.);
  }
`;

const fragmentShader = `
  ${varying}
  varying vec2 p;
  uniform float opacity;
  float limb(vec2 a, vec2 b, float radius, float blur) {
    vec2 ab = b - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 0.00001), 0., 1.);
    float d = length(p - a - t * ab);
    return 1. - smoothstep(radius - blur, radius + blur, d);
  }
  // Soften the join where two blurred silhouettes meet.
  float joinShapes(float a, float b) {
    return max(a, b) + .5 * min(a, b) * (1. - max(a, b));
  }
  float leg(vec2 hip, vec4 joints, vec2 toe) {
    return joinShapes(limb(hip, joints.xy, .115, .165),
           max(limb(joints.xy, joints.zw, .085, .085), limb(joints.zw, toe, .074, .045)));
  }
  float arm(vec2 shoulder, vec4 joints) {
    return max(limb(shoulder, joints.xy, .06, .26), limb(joints.xy, joints.zw, .045, .22));
  }
  void main() {
    float body = joinShapes(limb(trunk.xy, trunk.zw, .2, .25), limb(shoulders.xy, shoulders.zw, .115, .3));
    body = joinShapes(body, limb(head.xy, head.zw, .12, .35));
    body = joinShapes(body, max(arm(shoulders.xy, armL), arm(shoulders.zw, armR)));
    body = joinShapes(body, joinShapes(leg(hips.xy, legL, toes.xy), leg(hips.zw, legR, toes.zw)));
    gl_FragColor = vec4(.012, .025, .048, body * opacity);
  }
`;

export class PlayerShadows {
  private readonly contact = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, opacity: 0.57, depthWrite: false }), 66,
  );
  private readonly transform = new THREE.Matrix4();
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, uniforms: { opacity: { value: 0 }, lift: { value: 0.006 } },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  private readonly mesh = new THREE.Mesh(this.geometry, this.material);
  private readonly data: THREE.InstancedInterleavedBuffer;

  constructor(scene: THREE.Scene, private readonly bodies: readonly Character[]) {
    const plane = new THREE.PlaneGeometry();
    this.geometry.setAttribute('position', plane.getAttribute('position'));
    this.geometry.setAttribute('uv', plane.getAttribute('uv'));
    this.geometry.setIndex(plane.index);
    // The projected rectangle's second coordinate points along +z, facing down.
    this.material.side = THREE.BackSide;
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(bodies.length * lamps.length * stride), stride, 1);
    this.data.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('bounds', new THREE.InterleavedBufferAttribute(this.data, 4, 0));
    names.forEach((name, i) => this.geometry.setAttribute('a_' + name, new THREE.InterleavedBufferAttribute(this.data, 4, 4 + i * 4)));
    this.mesh.name = 'Player shadows';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.contact.frustumCulled = false;
    // Near the grass its blades are drawn one by one (turf.ts) and would stand in front of a shadow on the ground: there it lies on their tips.
    const low = (camera: THREE.Camera): number => (this.lush && camera.position.y < 7 ? 0.028 : 0);
    this.mesh.onBeforeRender = (_r, _s, camera) => void (this.material.uniforms.lift!.value = 0.006 + low(camera));
    this.contact.onBeforeRender = (_r, _s, camera) => void (this.contact.matrixWorld.elements[13] = low(camera));
    scene.add(this.mesh, this.contact);
  }

  private lush = false;

  /** After scene matrices update, so dives and raised arms are already in world space. One draw for the whole team sheet. */
  update(level: GraphicsLevel): void {
    this.lush = level === 'High' || level === 'Ultra';
    const count = level === 'Minimum' ? 0 : level === 'Low' ? 1 : level === 'Medium' ? 2 : 4;
    this.material.uniforms.opacity!.value = count === 4 ? 0.29 : count === 2 ? 0.31 : 0.42;
    const data = this.data.array;
    let index = 0;
    this.mesh.visible = count > 0;
    this.contact.count = 0;
    for (const body of this.bodies) {
      if (!body.root.visible) continue;
      for (const joint of [J.pelvis, J.ankleL, J.ankleR]) {
        const m = body.bones[joint]!.matrixWorld.elements;
        const wide = joint === J.pelvis;
        const weight = Math.max(0, 1 - m[13] / (wide ? 1.65 : 0.42));
        if (!weight) continue;
        if (wide) {
          this.transform.makeScale(1.9 * weight, 1, 1.6 * weight);
          this.transform.setPosition(m[12], .012, m[14]);
        } else {
          // The ellipse follows the sole from heel to toe as the foot pivots.
          const toe = body.bones[joint === J.ankleL ? J.toeL : J.toeR]!.matrixWorld.elements;
          const x = toe[12] - m[12], z = toe[14] - m[14];
          const a = Math.atan2(z, x), c = Math.cos(a) * weight, s = Math.sin(a) * weight;
          this.transform.set(.77*c, 0, -.42*s, m[12]+.48*x, 0, 1, 0, .012, .77*s, 0, .42*c, m[14]+.48*z, 0, 0, 0, 1);
        }
        this.contact.setMatrixAt(this.contact.count++, this.transform);
      }
      for (let i = 0; i < count; i++) {
        const light = lamps[i]!;
        const start = index;
        index += 4;
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (const joint of joints) {
          const m = body.bones[joint]!.matrixWorld.elements;
          // Intersect the ray from the lamp through this joint with the pitch (y = 0).
          const h = Math.max(0, m[13]);
          const t = h / (light.y - h);
          const x = m[12] + (m[12] - light.x) * t;
          const z = m[14] + (m[14] - light.z) * t;
          data[index++] = x;
          data[index++] = z;
          x0 = Math.min(x0, x); x1 = Math.max(x1, x);
          z0 = Math.min(z0, z); z1 = Math.max(z1, z);
        }
        data[start] = x0 - 0.5;
        data[start + 1] = z0 - 0.5;
        data[start + 2] = x1 + 0.5;
        data[start + 3] = z1 + 0.5;
      }
    }
    this.contact.instanceMatrix.needsUpdate = true;
    this.geometry.instanceCount = index / stride;
    if (index) {
      this.data.clearUpdateRanges();
      this.data.addUpdateRange(0, index);
      this.data.needsUpdate = true;
    }
  }

  dispose(): void {
    this.contact.removeFromParent();
    this.contact.dispose();
    this.contact.geometry.dispose();
    this.contact.material.map?.dispose();
    this.contact.material.dispose();
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
