import * as THREE from 'three';

/** How much of the light on people, ball and goals comes from the stadium round them (the rest is the lamps and a little even fill). */
const STRENGTH = 0.95;

/**
 * The stadium as a light: one small picture of the stands, the roof lights, the sky and the grass, taken once from the middle of the pitch. Skin, boots, ball and
 * goalposts get green from below, the crowd's colours from the side and the roof's shine on what is smooth. The floodlights are left out: they are real lights.
 * Taken again when the teams change, so the stands' colours are today's.
 */
export function lightFromSurroundings(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return;
  (scene.environment as THREE.Texture | null)?.dispose();
  const hidden = scene.children.filter(o => o.visible && o.name !== 'Surroundings' && o.name !== 'Turf' && o.name !== 'Supporters' && o.name !== 'Ribbon');
  for (const o of hidden) o.visible = false;
  const maker = new THREE.PMREMGenerator(renderer);
  scene.environment = maker.fromScene(scene, 0.02, 0.5, 400, { size: 128, position: new THREE.Vector3(0, 1.3, 0) }).texture;
  scene.environmentIntensity = STRENGTH;
  maker.dispose();
  for (const o of hidden) o.visible = true;
}
