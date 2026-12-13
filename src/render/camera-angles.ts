/**
 * The names of the match camera's angles, in the order the V key and a controller's View button go round them. No three.js here: the menus'
 * options (src/ui/menu/options.ts) read it too. What each angle is: src/render/camera-rig.ts.
 */
export const CAMERA_ANGLES = ['tv', 'close', 'wide', 'high', 'end'] as const;
export type CameraAngle = (typeof CAMERA_ANGLES)[number];

/** The angle after this one, round in a circle. */
export function nextAngle(a: CameraAngle): CameraAngle {
  return CAMERA_ANGLES[(CAMERA_ANGLES.indexOf(a) + 1) % CAMERA_ANGLES.length]!;
}
