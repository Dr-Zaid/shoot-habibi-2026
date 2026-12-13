import * as THREE from 'three';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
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
#ifdef LENS
uniform sampler2D disc;
uniform float halfTexel;
#include <tonemapping_pars_fragment>
BLUR_OF
#endif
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
  vec3 c=texture2D(image,vUv).rgb;
  #ifdef LENS
  vec4 soft=texture2D(disc,vUv);
  // (a blur smaller than the half-size picture can hold is left to the sharp one, so a rope nearly in focus stays a clean line)
  float out1=0.;
  for(int i=0;i<4;i++){
    float b=blurAt(distanceAt(vUv+pixel*(vec2(i&1,i>>1)-.5)));
    out1+=.25*(b>0.?smoothstep(halfTexel,3.*halfTexel,b):smoothstep(2.*halfTexel,6.*halfTexel,-b));
  }
  float blurred=out1+soft.a-out1*soft.a;
  ao*=1.-blurred;
  c=mix(c*(1.-ao*(ultra?.105:.16)),soft.rgb,blurred);
  #else
  c*=1.-ao*(ultra?.105:.16);
  #endif
  c+=.21*haze(1.)+.36*haze(3.);
  if(ultra) c+=.56*haze(5.);
  vec2 q=vUv-.5;
  c*=1.-.36*dot(q,q);
  // Cool the dark end while leaving the whites nearly neutral.
  c=mix(c*vec3(.91,1.,1.09)+vec3(.0015,.003,.008),c,smoothstep(.02,.68,dot(c,vec3(.21,.72,.07))));
  #ifdef LENS
  // (drawn into a picture of its own first, to have its edges smoothed: the screen's own steps are done here by hand)
  gl_FragColor=sRGBTransferOETF(vec4(ACESFilmicToneMapping(c),1.));
  #else
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #endif
}`;

// ------------------------------------------------------------------ the replay's lens
//
// Depth of field for the close cameras, High and Ultra only, and only while a lens is asked for: live play never runs a line of it.
// A point at depth z, with the lens sharp at S, blurs to a disc of radius K |z - S| / z: what a real lens does. Three passes at half size and one over the finished picture:
// the picture with each pixel's signed blur beside it, a gather over the disc, and a small fill that closes the gaps between the taps. The last one smooths edges.
// Every tap counts only if its OWN blur reaches the pixel, so a sharp player never smears onto the stand behind him, while somebody
// blurred in front spreads over what is sharp, as he does in a photograph. Highlights weigh more: lamps and lit boards open into discs.

const blurOf = `
uniform vec4 lens; // focus (m), blur at infinity, largest blur (shares of the picture's height), width / height
float blurAt(float z){
  float c=(z-lens.x)/z;
  return clamp(sign(c)*max(abs(c)-.045,0.)*lens.y/lens.z,-1.,1.);
}`;

const spread = `
varying vec2 vUv;
uniform sampler2D image, zBuffer;
uniform vec2 pixel, clipRange;
${blurOf}
void main(){
  vec3 sum=vec3(0.); float weight=0., nearest=1., mean=0.;
  for(int i=0;i<4;i++){
    vec2 uv=vUv+pixel*(vec2(i&1,i>>1)-.5);
    float z=texture2D(zBuffer,uv).r;
    float b=blurAt(clipRange.x*clipRange.y/mix(clipRange.y,clipRange.x,z));
    float w=.02+abs(b);
    sum+=w*min(texture2D(image,uv).rgb,vec3(18.)); weight+=w;
    nearest=min(nearest,b); mean+=.25*b;
  }
  gl_FragColor=vec4(sum/weight,nearest<0.?nearest:mean);
}`;

const gather = `
varying vec2 vUv;
uniform sampler2D soft;
uniform int taps;
uniform vec4 lens;
uniform vec2 grain;
void main(){
  vec4 here=texture2D(soft,vUv);
  float own=here.a;
  vec4 far=vec4(0.), near=vec4(0.);
  float soften=grain.x;
  for(int i=0;i<taps;i++){
    float r=sqrt((float(i)+.5)/float(taps)), a=float(i)*2.3999632;
    vec4 s=texture2D(soft,vUv+r*lens.z*vec2(cos(a)/lens.w,sin(a)));
    float light=1.+2.2*smoothstep(.9,4.,max(s.r,max(s.g,s.b)));
    // behind: no wider than this pixel's own blur. Where the pixel itself is blurred in front, this fills in what it hides
    float back=step(-.004,s.a);
    float f=(clamp((max(min(abs(own),s.a),0.)-r+soften)/soften,0.,1.)*light+.0005)*back;
    float n=clamp((-s.a-r+soften)/soften,0.,1.)*smoothstep(.5*soften,1.5*soften,-s.a);
    far+=vec4(s.rgb,1.)*f;
    // a point's light is shared out over its own disc, so a body stays solid and a thin rope thins out
    near+=vec4(s.rgb,1.)*n/max(s.a*s.a,soften*soften);
  }
  far.rgb/=max(far.a,.0001);
  near.rgb/=max(near.a,.0001);
  float over=clamp(1.15*near.a/float(taps),0.,1.);
  // (a disc too small for the taps to measure: the pixel simply is what it is)
  over=max(over,smoothstep(.5*soften,1.5*soften,-own)*(1.-smoothstep(.2,.4,-own)));
  // what shows where the front does not cover: the scene behind, but a body only a little out of focus hides it and stays solid
  vec3 under=far.a>0.?far.rgb:here.rgb;
  if(own<0.) under=mix(here.rgb,under,smoothstep(.2,.4,-own));
  gl_FragColor=vec4(mix(under,near.rgb,over),over);
}`;

const fill = `
varying vec2 vUv;
uniform sampler2D soft, disc;
uniform int taps;
uniform vec4 lens;
void main(){
  vec4 mid=texture2D(disc,vUv);
  float own=max(abs(texture2D(soft,vUv).a),mid.a);
  float reach=own*lens.z*1.5/sqrt(float(taps));
  vec4 sum=mid;
  for(int i=0;i<10;i++){
    float r=sqrt((float(i)+.7)/10.), a=float(i)*2.3999632+.6;
    sum+=texture2D(disc,vUv+r*reach*vec2(cos(a)/lens.w,sin(a)));
  }
  gl_FragColor=sum/11.;
}`;

/** What a camera with a real lens adds: how far away it is sharp (m, along the view), and the blur's radius far behind that (share of the picture's height). */
export interface Lens {
  focus: number;
  blur: number;
}

/** The largest blur radius, as a share of the picture's height. */
const WIDEST = 0.03;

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
  /** The replay's lens: made the first time it is used. */
  private optics: Optics | null = null;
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

  /** True when a lens would be drawn at this level. */
  lensed(level: GraphicsLevel): boolean {
    return this.supported && (level === 'High' || level === 'Ultra');
  }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, level: GraphicsLevel, lens?: Lens): void {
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
    if (lens) {
      this.optics ??= new Optics(this.uniforms);
      this.glow.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
      this.optics.draw(r, this.quad, this.camera, scene, camera, this.glow, this.highlights, lens, level === 'Ultra' ? 80 : 48);
      this.uniforms.image.value = this.hdr.texture;
      this.uniforms.zBuffer.value = this.hdr.depthTexture;
      return;
    }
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

  /** Compiles what a lens needs, and these things of the scene that are only drawn close up. Most browsers do it on another thread. */
  warm(level: GraphicsLevel, things: readonly THREE.Object3D[], camera: THREE.Camera, scene: THREE.Scene): void {
    const r = this.renderer;
    const lens = this.lensed(level);
    if (lens) {
      this.optics ??= new Optics(this.uniforms);
      this.optics.warm(r, this.quad, this.camera);
      r.setRenderTarget(this.hdr);
    }
    for (const t of things) r.compile(t, camera, scene);
    r.setRenderTarget(null);
  }

  /** The replay is over: give its pictures' memory back. */
  rest(): void {
    this.optics?.rest();
  }

  dispose(): void {
    this.optics?.dispose();
    this.hdr.dispose();
    this.glow.dispose();
    this.quad.geometry.dispose();
    this.highlights.dispose();
    this.output.dispose();
  }
}

type Shared = { image: { value: THREE.Texture }; zBuffer: { value: THREE.Texture | null }; glow: { value: THREE.Texture }; pixel: { value: THREE.Vector2 } };

/** The targets and passes of the replay's lens. Its picture is drawn with four samples a pixel: close up, edges count. */
class Optics {
  private readonly sharp = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) });
  private readonly half = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })) as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  /** The finished picture, before its edges are smoothed. */
  private readonly done = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly lens = new THREE.Vector4();
  private readonly grain = new THREE.Vector2();
  private readonly uniforms;
  private readonly spread;
  private readonly gather;
  private readonly fill;
  private readonly finish;
  private readonly edges = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: FXAAShader.fragmentShader, toneMapped: false, depthTest: false, depthWrite: false,
    uniforms: { tDiffuse: { value: this.done.texture }, resolution: { value: new THREE.Vector2() } },
  });

  constructor(private readonly shared: Shared) {
    this.uniforms = {
      ...shared, lens: { value: this.lens }, taps: { value: 48 }, grain: { value: this.grain }, halfTexel: { value: 0.01 }, toneMappingExposure: { value: 1 },
      soft: { value: this.half[0].texture }, disc: { value: this.half[1].texture },
    };
    const pass = (fragmentShader: string, more: object = {}) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, toneMapped: false, depthTest: false, depthWrite: false, ...more });
    this.spread = pass(spread);
    this.gather = pass(gather);
    this.fill = pass(fill);
    this.finish = pass(finish.replace('BLUR_OF', blurOf), { defines: { LENS: 1 } });
  }

  warm(r: THREE.WebGLRenderer, quad: THREE.Mesh, flat: THREE.Camera): void {
    const was = quad.material;
    for (const [material, target] of [[this.spread, this.half[0]], [this.gather, this.half[1]], [this.fill, this.half[2]], [this.finish, this.done], [this.edges, null]] as const) {
      r.setRenderTarget(target);
      quad.material = material;
      r.compile(quad, flat);
    }
    quad.material = was;
  }

  draw(r: THREE.WebGLRenderer, quad: THREE.Mesh, flat: THREE.Camera, scene: THREE.Scene, camera: THREE.PerspectiveCamera, glow: THREE.WebGLRenderTarget, highlights: THREE.Material, lens: Lens, taps: number): void {
    const { width, height } = r.domElement;
    const w = Math.ceil(width / 2);
    const h = Math.ceil(height / 2);
    this.sharp.setSize(width, height);
    this.done.setSize(width, height);
    this.edges.uniforms.resolution!.value.set(1 / width, 1 / height);
    this.uniforms.toneMappingExposure.value = r.toneMappingExposure;
    for (const t of this.half) t.setSize(w, h);
    this.lens.set(lens.focus, lens.blur, WIDEST, width / height);
    this.uniforms.taps.value = taps;
    // one half-size pixel, as a share of the widest blur: the edge of a disc fades over about two of them
    const texel = 1 / (h * WIDEST);
    this.grain.set(2 * texel, 0);
    this.uniforms.halfTexel.value = 0.5 * texel;
    this.shared.image.value = this.sharp.texture;
    this.shared.zBuffer.value = this.sharp.depthTexture;
    const pass = (material: THREE.Material, target: THREE.WebGLRenderTarget | null): void => {
      r.setRenderTarget(target);
      quad.material = material;
      r.render(quad, flat);
    };
    r.setRenderTarget(this.sharp);
    r.render(scene, camera);
    pass(highlights, glow);
    this.uniforms.disc.value = this.half[1].texture;
    pass(this.spread, this.half[0]);
    pass(this.gather, this.half[1]);
    pass(this.fill, this.half[2]);
    this.uniforms.disc.value = this.half[2].texture;
    pass(this.finish, this.done);
    pass(this.edges, null);
  }

  rest(): void {
    this.sharp.setSize(1, 1);
    this.done.setSize(1, 1);
    for (const t of this.half) t.setSize(1, 1);
  }

  dispose(): void {
    this.sharp.dispose();
    this.done.dispose();
    for (const t of this.half) t.dispose();
    for (const m of [this.spread, this.gather, this.fill, this.finish, this.edges]) m.dispose();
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
