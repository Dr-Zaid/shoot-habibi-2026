import * as THREE from 'three';
import type { GraphicsLevel } from '../ui/graphics';

const vertexShader = `
varying vec2 vUv;
void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

// Only the emission above diffuse white goes into the bloom chain. Its mip levels
// give the lamp cores and the much wider halo different diffusion radii.
const extract = `
varying vec2 vUv;
uniform sampler2D image;
uniform vec2 pixel;
vec3 bright(vec2 offset){
  vec3 c=texture2D(image,vUv+offset*pixel).rgb;
  return clamp(c-1.35,0.,14.);
}
void main(){
  gl_FragColor=vec4(.25*(bright(vec2(-1,1))+bright(vec2(1,1))+bright(vec2(1,-1))+bright(vec2(-1,-1))),1.);
}`;

const finish = `
varying vec2 vUv;
uniform sampler2D image, glow, zBuffer;
uniform vec2 pixel, clipRange;
uniform bool ultra;
float distanceAt(vec2 uv){
  float z=texture2D(zBuffer,uv).r;
  return clipRange.x*clipRange.y/mix(clipRange.y,clipRange.x,z);
}
// Paired depth differences cancel planar slopes. Reject distant discontinuities at silhouettes.
float occlusion(float d,vec2 stepUV){
  float a=d-distanceAt(vUv-stepUV), b=d-distanceAt(vUv+stepUV);
  return smoothstep(.018,.24,a+b)*(1.-smoothstep(.35,1.7,max(abs(a),abs(b))));
}
vec3 haze(float lod){
  vec2 r=pixel*exp2(lod);
  return .25*(textureLod(glow,vUv+r,lod).rgb+textureLod(glow,vUv-r,lod).rgb
             +textureLod(glow,vUv+vec2(-r.x,r.y),lod).rgb+textureLod(glow,vUv+vec2(r.x,-r.y),lod).rgb);
}
void main(){
  float d=distanceAt(vUv);
  vec2 r=pixel*clamp(150./d,1.5,10.);
  float ao=occlusion(d,vec2(r.x,0))+occlusion(d,vec2(0,r.y));
  if(ultra) ao+=occlusion(d,r*.7)+occlusion(d,vec2(r.x,-r.y)*.7);
  vec3 c=texture2D(image,vUv).rgb*(1.-ao*(ultra?.105:.16));
  c+=.21*haze(1.)+.36*haze(3.);
  if(ultra) c+=.56*haze(5.);
  vec2 q=vUv-.5;
  c*=1.-.36*dot(q,q);
  // Cool the dark end while leaving the whites nearly neutral.
  c=mix(c*vec3(.91,1.,1.09)+vec3(.0015,.003,.008),c,smoothstep(.02,.68,dot(c,vec3(.21,.72,.07))));
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Film {
  private readonly hdr = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1),
  });
  private readonly glow = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  private readonly pixel = new THREE.Vector2();
  private readonly nearFar = new THREE.Vector2();
  private readonly uniforms = {
    image: { value: this.hdr.texture }, zBuffer: { value: this.hdr.depthTexture }, glow: { value: this.glow.texture },
    pixel: { value: this.pixel }, clipRange: { value: this.nearFar }, ultra: { value: false },
  };
  private readonly highlights = new THREE.ShaderMaterial({ vertexShader, fragmentShader: extract, uniforms: this.uniforms, toneMapped: false });
  private readonly output = new THREE.ShaderMaterial({ vertexShader, fragmentShader: finish, uniforms: this.uniforms });
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.output);
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly supported: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.supported = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.quad.frustumCulled = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
  }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, level: GraphicsLevel): void {
    const r = this.renderer;
    if (!this.supported || level === 'Minimum' || level === 'Low' || level === 'Medium') {
      if (this.hdr.width > 1) {
        this.hdr.setSize(1, 1);
        this.glow.setSize(1, 1);
      }
      r.render(scene, camera);
      return;
    }
    const { width, height } = r.domElement;
    this.pixel.set(1 / width, 1 / height);
    this.nearFar.set(camera.near, camera.far);
    this.uniforms.ultra.value = level === 'Ultra';
    this.hdr.setSize(width, height);
    this.glow.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
    r.setRenderTarget(this.hdr);
    r.render(scene, camera);
    r.setRenderTarget(this.glow);
    this.quad.material = this.highlights;
    r.render(this.quad, this.camera);
    r.setRenderTarget(null);
    this.quad.material = this.output;
    r.render(this.quad, this.camera);
  }

  dispose(): void {
    this.hdr.dispose();
    this.glow.dispose();
    this.quad.geometry.dispose();
    this.highlights.dispose();
    this.output.dispose();
  }
}

/** Radial visibility falloff for foot, body and ball contact. */
export function contactTexture(): THREE.DataTexture {
  const data = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 4096; i++) {
    const r2 = ((i % 64 - 31.5) ** 2 + (Math.floor(i / 64) - 31.5) ** 2) / 1024;
    data[4 * i + 3] = Math.round(255 * Math.max(0, 1 - r2) ** 2.5);
  }
  const tex = new THREE.DataTexture(data, 64, 64);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
