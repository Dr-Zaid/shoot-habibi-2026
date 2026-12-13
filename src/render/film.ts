import * as THREE from 'three';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import type { GraphicsLevel } from '../ui/graphics';

const vertexShader = `
varying vec2 vUv;
void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

// Only the emission above diffuse white goes into the bloom chain. Its mip levels
// give the lamp cores and the much wider halo different diffusion radii.
// Sixteen looks at the picture cover everything under one of these large pixels, so a small lamp never blinks as the camera moves.
const extract = `
varying vec2 vUv;
uniform sampler2D image;
uniform vec2 glowPixel;
void main(){
  vec3 sum=vec3(0.);
  for(int i=0;i<16;i++) sum+=clamp(texture2D(image,vUv+(vec2(i&3,i>>2)-1.5)*.25*glowPixel).rgb-1.35,0.,14.);
  gl_FragColor=vec4(sum*.0625,1.);
}`;

// The haze round everything bright: the near glow and the wide one put together once, small, so the finishing reads them in one look.
const spreadGlow = `
varying vec2 vUv;
uniform sampler2D glow;
uniform vec2 glowPixel;
uniform int bloom;
vec3 haze(float lod){
  vec2 r=.5*glowPixel*exp2(lod);
  return .25*(textureLod(glow,vUv+r,lod).rgb+textureLod(glow,vUv-r,lod).rgb
             +textureLod(glow,vUv+vec2(-r.x,r.y),lod).rgb+textureLod(glow,vUv+vec2(r.x,-r.y),lod).rgb);
}
// The widest glow comes from a very small picture: nine looks in a ring, or its large pixels show as squares.
vec3 wide(float lod){
  vec2 r=1.25*glowPixel*exp2(lod);
  vec3 sum=2.*textureLod(glow,vUv,lod).rgb;
  for(int i=0;i<8;i++){ float a=.7853982*float(i)+.39; sum+=textureLod(glow,vUv+r*vec2(cos(a),sin(a)),lod).rgb; }
  return sum*.1;
}
void main(){
  vec3 c=.21*haze(0.)+.36*haze(2.);
  if(bloom>1) c+=.5*wide(3.5);
  gl_FragColor=vec4(c,1.);
}`;

const depthAt = `
uniform sampler2D zBuffer;
uniform vec2 clipRange;
float distanceAt(vec2 uv){
  float z=texture2D(zBuffer,uv).r;
  return clipRange.x*clipRange.y/mix(clipRange.y,clipRange.x,z);
}`;

// How much less light reaches a place where things meet. Made at half size: it is soft, and reading the depths is what costs.
const shadeOf = `
varying vec2 vUv;
uniform vec2 pixel, shadeReach;
// 1 two directions, 2 four
uniform int shade;
${depthAt}
// Paired depth differences cancel planar slopes. Reject distant discontinuities at silhouettes.
float occlusion(float d,vec2 stepUV){
  float a=d-distanceAt(vUv-stepUV), b=d-distanceAt(vUv+stepUV);
  return smoothstep(.018,.24,a+b)*(1.-smoothstep(.35,1.7,max(abs(a),abs(b))));
}
void main(){
  float d=distanceAt(vUv);
  // a reach in shares of the picture, so it looks the same however many pixels are drawn
  vec2 r=max(shadeReach*clamp(150./d,1.5,10.),1.5*pixel);
  float ao=occlusion(d,vec2(r.x,0))+occlusion(d,vec2(0,r.y));
  if(shade>1) ao+=occlusion(d,r*.7)+occlusion(d,vec2(r.x,-r.y)*.7);
  gl_FragColor=vec4(ao*(shade>1?.105:.16));
}`;

const finish = `
varying vec2 vUv;
uniform sampler2D image, haze, corners;
uniform vec2 pixel;
uniform int shade, bloom;
#include <tonemapping_pars_fragment>
#ifdef LENS
${depthAt}
uniform sampler2D disc;
uniform float halfTexel;
BLUR_OF
#endif
void main(){
  vec3 c=texture2D(image,vUv).rgb;
  float ao=shade>0?texture2D(corners,vUv).r:0.;
  #ifdef LENS
  vec4 soft=texture2D(disc,vUv);
  // (a blur smaller than the half-size picture can hold is left to the sharp one, so a rope nearly in focus stays a clean line)
  float out1=0.;
  for(int i=0;i<4;i++){
    float b=blurAt(distanceAt(vUv+pixel*(vec2(i&1,i>>1)-.5)));
    out1+=.25*(b>0.?smoothstep(halfTexel,3.*halfTexel,b):smoothstep(2.*halfTexel,6.*halfTexel,-b));
  }
  float blurred=out1+soft.a-out1*soft.a;
  c=mix(c*(1.-ao*(1.-blurred)),soft.rgb,blurred);
  #else
  c*=1.-ao;
  #endif
  if(bloom>0) c+=texture2D(haze,vUv).rgb;
  vec2 q=vUv-.5;
  c*=1.-.36*dot(q,q);
  // A night match: blue in the dark, the lamps' warmth where it is bright, and colours a little fuller.
  float level=dot(c,vec3(.21,.72,.07)), bright=smoothstep(.015,.5,level);
  c=c*mix(vec3(.88,.98,1.12),vec3(1.05,1.,.93),bright)+(1.-bright)*vec3(.001,.0024,.0065);
  c=max(mix(vec3(level),c,1.07),0.)*1.05;
  c=sRGBTransferOETF(vec4(ACESFilmicToneMapping(c),1.)).rgb;
  // half a step of noise, so that the night sky has no bands
  c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.;
  gl_FragColor=vec4(c,1.);
}`;

// The finished picture is enlarged onto the canvas. A Catmull-Rom curve keeps edges where they are and crisp (nine points in five looks), and a little of
// what differs from the surroundings is added back, never past the lightest and darkest neighbour, so there are no halos.
const enlarge = `
varying vec2 vUv;
uniform sampler2D done;
uniform vec2 pixel;
uniform float crisp;
void main(){
  vec2 at=vUv/pixel-.5, base=floor(at)+.5, f=at+.5-base;
  vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f);
  vec2 w=w1+w2, m=(base+w2/w)*pixel, a=(base-1.)*pixel, b=(base+2.)*pixel;
  vec3 n=texture2D(done,vec2(m.x,a.y)).rgb, s=texture2D(done,vec2(m.x,b.y)).rgb;
  vec3 l=texture2D(done,vec2(a.x,m.y)).rgb, r=texture2D(done,vec2(b.x,m.y)).rgb, c=texture2D(done,m).rgb;
  vec4 k=vec4(w.x*w0.y,w.x*w3.y,w0.x*w.y,w3.x*w.y);
  float kc=w.x*w.y;
  vec3 col=(n*k.x+s*k.y+l*k.z+r*k.w+c*kc)/(k.x+k.y+k.z+k.w+kc);
  vec3 low=min(c,min(min(n,s),min(l,r))), high=max(c,max(max(n,s),max(l,r)));
  col+=crisp*(col-.25*(n+s+l+r));
  gl_FragColor=vec4(clamp(col,low,high),1.);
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

/** Steps of the finishing that the speed test can leave out (src/host/bench.ts). Always on in the game. */
export const filmParts = { glow: true, ao: true, haze: true };

/** The glow is made at one size whatever is drawn: it is a blur, and this way it always looks the same and costs the same. */
const GLOW_HEIGHT = 202;

/**
 * Draws the scene into a picture of its own, with several samples a pixel, and finishes it onto the canvas. The canvas keeps its size (one sample, no depth of its
 * own: it only ever receives the finished picture); the picture inside may have fewer pixels, as many as the machine can draw in time (src/ui/tuner.ts).
 */
export class Film {
  /** Four bytes a pixel, light beyond white included (where the browser cannot draw into such a picture: ordinary colours, and no glow). */
  private readonly hdr: THREE.WebGLRenderTarget;
  private readonly hdrOptions = {
    format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, samples: 4, depthTexture: new THREE.DepthTexture(1, 1),
    // (the samples' own depths are of no use once the picture is made: not written back to memory)
    storeMultisampledDepthBuffer: false,
  } as const;
  /** The finished picture before it is enlarged. */
  private readonly small = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly glow = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
  });
  private readonly haze = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  /** The shade where things meet, at half size. */
  private readonly corners = new THREE.WebGLRenderTarget(1, 1, { format: THREE.RedFormat, depthBuffer: false });
  private readonly pixel = new THREE.Vector2();
  private readonly nearFar = new THREE.Vector2();
  private readonly uniforms = {
    image: { value: null as THREE.Texture | null }, zBuffer: { value: null as THREE.Texture | null }, glow: { value: this.glow.texture },
    pixel: { value: this.pixel }, clipRange: { value: this.nearFar }, shade: { value: 0 }, bloom: { value: 0 },
    haze: { value: this.haze.texture }, corners: { value: this.corners.texture },
    glowPixel: { value: new THREE.Vector2() }, shadeReach: { value: new THREE.Vector2() }, toneMappingExposure: { value: 1 },
  };
  private readonly enlargeUniforms = { done: { value: this.small.texture }, pixel: { value: this.pixel }, crisp: { value: 0.2 } };
  /** The drawn picture against the canvas, side by side (1 the same size), and the samples a pixel. Set by the stage before drawing. */
  share = 1;
  samples = 4;
  /** The replay's lens: made the first time it is used. */
  private optics: Optics | null = null;
  private readonly highlights = new THREE.ShaderMaterial({ vertexShader, fragmentShader: extract, uniforms: this.uniforms, toneMapped: false, depthTest: false, depthWrite: false, name: 'glow' });
  private readonly hazy = new THREE.ShaderMaterial({ vertexShader, fragmentShader: spreadGlow, uniforms: this.uniforms, toneMapped: false, depthTest: false, depthWrite: false, name: 'glow' });
  private readonly corner = new THREE.ShaderMaterial({ vertexShader, fragmentShader: shadeOf, uniforms: this.uniforms, toneMapped: false, depthTest: false, depthWrite: false, name: 'shade' });
  private readonly output = new THREE.ShaderMaterial({ vertexShader, fragmentShader: finish, uniforms: this.uniforms, toneMapped: false, depthTest: false, depthWrite: false, name: 'finish' });
  private readonly larger = new THREE.ShaderMaterial({ vertexShader, fragmentShader: enlarge, uniforms: this.enlargeUniforms, toneMapped: false, depthTest: false, depthWrite: false, name: 'enlarge' });
  private readonly quad = new THREE.Mesh<THREE.PlaneGeometry, THREE.Material>(new THREE.PlaneGeometry(2, 2), this.output);
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** False on the rare machine that cannot draw into a picture with light beyond white: it then has ordinary colours and no glow. */
  readonly supported: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.supported = renderer.extensions.has('EXT_color_buffer_float');
    this.hdr = new THREE.WebGLRenderTarget(1, 1, this.supported ? this.hdrOptions : { ...this.hdrOptions, format: THREE.RGBAFormat, type: THREE.UnsignedByteType });
    this.uniforms.image.value = this.hdr.texture;
    this.uniforms.zBuffer.value = this.hdr.depthTexture;
    this.quad.frustumCulled = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    // ready before the first time it is wanted, which is when the machine has no time to spare
    this.quad.material = this.larger;
    renderer.compile(this.quad, this.camera);
    this.quad.material = this.output;
  }

  /** True when a lens would be drawn at this level. */
  lensed(level: GraphicsLevel): boolean {
    return this.supported && (level === 'High' || level === 'Ultra');
  }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera, level: GraphicsLevel, lens?: Lens): void {
    const r = this.renderer;
    const canvas = r.domElement;
    const width = Math.max(2, Math.round(canvas.width * this.share));
    const height = Math.max(2, Math.round(canvas.height * this.share));
    const rich = level === 'High' || level === 'Ultra';
    const glows = rich && this.supported;
    const u = this.uniforms;
    this.pixel.set(1 / width, 1 / height);
    this.nearFar.set(camera.near, camera.far);
    u.toneMappingExposure.value = r.toneMappingExposure;
    u.shade.value = rich ? (filmParts.ao ? (level === 'Ultra' ? 2 : 1) : 0) : 0;
    u.bloom.value = glows && filmParts.haze ? (level === 'Ultra' ? 2 : 1) : 0;
    u.shadeReach.value.set(canvas.height / canvas.width, 1).divideScalar(1620);

    const { hdr } = this;
    if (hdr.samples !== this.samples) {
      hdr.samples = this.samples;
      hdr.dispose();
    }
    hdr.setSize(width, height);
    hdr.resolveDepthBuffer = rich;
    r.setRenderTarget(hdr);
    r.render(scene, camera);
    if (glows && filmParts.glow) {
      const across = Math.round((GLOW_HEIGHT * canvas.width) / canvas.height);
      this.glow.setSize(across, GLOW_HEIGHT);
      u.glowPixel.value.set(1 / across, 1 / GLOW_HEIGHT);
      this.pass(this.highlights, this.glow);
      if (u.bloom.value) {
        this.haze.setSize(across, GLOW_HEIGHT);
        this.pass(this.hazy, this.haze);
      }
    }
    if (u.shade.value) {
      this.corners.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      this.pass(this.corner, this.corners);
    }
    if (lens && glows) {
      this.optics ??= new Optics(u);
      this.optics.draw(r, this.quad, this.camera, width, height, lens, level === 'Ultra' ? 80 : 48);
      return;
    }
    const same = width === canvas.width && height === canvas.height;
    if (!same) this.small.setSize(width, height);
    this.pass(this.output, same ? null : this.small);
    if (!same) this.pass(this.larger, null);
  }

  private pass(material: THREE.Material, target: THREE.WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(target);
    this.quad.material = material;
    this.renderer.render(this.quad, this.camera);
  }

  /** Compiles what a lens needs, and these things of the scene that are only drawn close up. Most browsers do it on another thread. */
  warm(level: GraphicsLevel, things: readonly THREE.Object3D[], camera: THREE.Camera, scene: THREE.Scene): void {
    const r = this.renderer;
    if (this.lensed(level)) {
      this.optics ??= new Optics(this.uniforms);
      this.optics.warm(r, this.quad, this.camera);
    }
    r.setRenderTarget(this.hdr);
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
    this.small.dispose();
    this.glow.dispose();
    for (const t of [this.haze, this.corners]) t.dispose();
    for (const m of [this.larger, this.hazy, this.corner]) m.dispose();
    this.quad.geometry.dispose();
    this.highlights.dispose();
    this.output.dispose();
  }
}

type Shared = Record<string, THREE.IUniform> & { toneMappingExposure: { value: number } };

/** The targets and passes of the replay's lens. They work on the picture the film has just drawn. */
class Optics {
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
    name: 'lens', vertexShader, fragmentShader: FXAAShader.fragmentShader, toneMapped: false, depthTest: false, depthWrite: false,
    uniforms: { tDiffuse: { value: this.done.texture }, resolution: { value: new THREE.Vector2() } },
  });

  constructor(shared: Shared) {
    this.uniforms = {
      ...shared, lens: { value: this.lens }, taps: { value: 48 }, grain: { value: this.grain }, halfTexel: { value: 0.01 },
      soft: { value: this.half[0].texture }, disc: { value: this.half[1].texture },
    };
    const pass = (fragmentShader: string, more: object = {}) => new THREE.ShaderMaterial({ name: 'lens', vertexShader, fragmentShader, uniforms: this.uniforms, toneMapped: false, depthTest: false, depthWrite: false, ...more });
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

  draw(r: THREE.WebGLRenderer, quad: THREE.Mesh, flat: THREE.Camera, width: number, height: number, lens: Lens, taps: number): void {
    const w = Math.ceil(width / 2);
    const h = Math.ceil(height / 2);
    this.done.setSize(width, height);
    this.edges.uniforms.resolution!.value.set(1 / width, 1 / height);
    for (const t of this.half) t.setSize(w, h);
    this.lens.set(lens.focus, lens.blur, WIDEST, width / height);
    this.uniforms.taps.value = taps;
    // one half-size pixel, as a share of the widest blur: the edge of a disc fades over about two of them
    const texel = 1 / (h * WIDEST);
    this.grain.set(2 * texel, 0);
    this.uniforms.halfTexel.value = 0.5 * texel;
    const pass = (material: THREE.Material, target: THREE.WebGLRenderTarget | null): void => {
      r.setRenderTarget(target);
      quad.material = material;
      r.render(quad, flat);
    };
    this.uniforms.disc.value = this.half[1].texture;
    pass(this.spread, this.half[0]);
    pass(this.gather, this.half[1]);
    pass(this.fill, this.half[2]);
    this.uniforms.disc.value = this.half[2].texture;
    pass(this.finish, this.done);
    pass(this.edges, null);
  }

  rest(): void {
    this.done.setSize(1, 1);
    for (const t of this.half) t.setSize(1, 1);
  }

  dispose(): void {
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
