/**
 * The ball for the close cameras: the live ball is a few pixels wide and is built for that, this one fills a tenth of the picture. Same size,
 * same white ball with twelve dark patches in the same places (so the cut does not show), but with panel seams, a true round edge and a soft
 * sheen, all worked out in the shader from the direction on the sphere.
 */
import * as THREE from 'three';
import { BALL_DRAW_RADIUS } from './field';

export function closeBall(): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 skin;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nskin=position;');
    shader.fragmentShader =
      `varying vec3 skin;
       // The panels are the faces of a cut icosahedron: 12 fives at its corners, 20 sixes at the middles of its sides. Folding by the signs
       // brings every corner to one of three places and every side's middle to one of four.
       const float P=1.618034;
       void panels(vec3 d, out float five, out float seam){
         vec3 a=abs(d);
         vec3 c=vec3(dot(a,vec3(1.,P,0.)),dot(a,vec3(0.,1.,P)),dot(a,vec3(P,0.,1.)))/1.902113;
         vec4 f=vec4((a.x+a.y+a.z)/1.7320508,vec3(dot(a,vec3(0.,P,1./P)),dot(a,vec3(1./P,0.,P)),dot(a,vec3(P,1./P,0.)))/1.7320508);
         float corner=max(c.x,max(c.y,c.z));
         // the size of the fives against the sixes: a shade larger than on a true cut icosahedron, as the live ball's patches are
         float k5=corner*.998;
         float one=0., two=0.;
         for(int i=0;i<4;i++){ if(f[i]>one){ two=one; one=f[i]; } else two=max(two,f[i]); }
         // the second six can be the mirror of the first across a folding plane
         vec3 g=vec3(dot(a,vec3(0.,P,-1./P)),dot(a,vec3(-1./P,0.,P)),dot(a,vec3(P,-1./P,0.)))/1.7320508;
         two=max(two,max(g.x,max(g.y,g.z)));
         vec3 h=vec3(-a.x+a.y+a.z,a.x-a.y+a.z,a.x+a.y-a.z)/1.7320508;
         two=max(two,max(h.x,max(h.y,h.z)));
         five=k5-one;
         seam=five>0.?five:min(-five,one-two);
       }
` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 dirOn=normalize(skin);
          float five, seam;
          panels(dirOn,five,seam);
          float soft=fwidth(five)+.002;
          float dark=smoothstep(-soft,soft,five);
          float groove=1.-smoothstep(.004,.016+fwidth(seam),seam);
          diffuseColor.rgb=mix(vec3(.90,.92,.90),vec3(.028,.034,.045),dark);
          diffuseColor.rgb*=1.-.55*groove*(1.-.6*dark);`,
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(.4,.3,dark)+.35*groove;');
  };
  const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(BALL_DRAW_RADIUS, 12), material);
  ball.name = 'ball close';
  ball.visible = false;
  return ball;
}
