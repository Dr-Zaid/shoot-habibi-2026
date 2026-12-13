/**
 * The match camera's angles (Round 8, builder G): the order the V key and a controller's View button go round them, the stored option, the
 * Camera rows of Settings and the pause screen, the camera fitting for every angle, and the View button itself.
 * The headless check of what the camera shows in play is tests/e2e/camera.mjs.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_ANGLES, nextAngle } from '../src/render/camera-angles';
import { RIGS, allInside, blendPose, fitZoom, place, poseOf, type Pose } from '../src/render/camera-rig';
import { GP, GamepadHub, type GamepadLink, type PadLike } from '../src/input/gamepad';
import { initialState, reduce, rowsOf, type Facts, type MenuEvent, type MenuState } from '../src/ui/menu/machine';
import { CHOICES, DEFAULTS, parseOptions, withNextCamera, type Options } from '../src/ui/menu/options';
import { en } from '../src/ui/menu/texts';
import { ar } from '../src/ui/menu/texts-ar';

const facts = (over: Partial<Facts> = {}): Facts => ({
  room: 'open', phones: [false, false], teams: ['brazil', 'italy'], playing: 'match', canSubstitute: true, graphics: 'Auto', players: 'realistic',
  sound: [], canZoom: true, canRecolour: true, cup: [], cupMatch: false, ...over,
});
const LEARNED: Options = { ...DEFAULTS, learned: true, lastInput: 'keyboard' };
const ids = (s: MenuState, f: Facts) => rowsOf(s, f).map((r) => r.map((i) => i.id).join('+'));
const send = (s: MenuState, ev: MenuEvent, f = facts()) => reduce(s, ev, f);

describe('the camera angles', () => {
  it('are TV, TV Close, Wide, High and End to End, and the V key goes round them in that order', () => {
    expect([...CAMERA_ANGLES]).toEqual(['tv', 'close', 'wide', 'high', 'end']);
    const seen = ['tv'];
    for (let i = 0; i < 5; i++) seen.push(nextAngle(seen.at(-1) as (typeof CAMERA_ANGLES)[number]));
    expect(seen).toEqual(['tv', 'close', 'wide', 'high', 'end', 'tv']);
  });

  it('every angle has a name in English and in Arabic', () => {
    for (const a of CAMERA_ANGLES) {
      expect(en.settings.cameras[a]).toBeTruthy();
      expect(ar.settings.cameras[a]).toMatch(/[؀-ۿ]/);
    }
    expect(en.settings.zoom).toBe('Zoom'); // the old "Camera" row is the zoom; Camera is now the angle
    expect(en.settings.camera).toBe('Camera');
  });
});

describe('the camera option', () => {
  it('starts on TV, is remembered, and anything else falls back to TV', () => {
    expect(DEFAULTS.camera).toBe('tv');
    expect(CHOICES.camera).toEqual(CAMERA_ANGLES);
    expect(parseOptions(JSON.stringify({ camera: 'wide' })).camera).toBe('wide');
    expect(parseOptions(JSON.stringify({ camera: 'end', zoom: 'far' }))).toMatchObject({ camera: 'end', zoom: 'far' });
    expect(parseOptions(JSON.stringify({ camera: 'cinematic' })).camera).toBe('tv');
    expect(parseOptions(JSON.stringify({ camera: 3 })).camera).toBe('tv');
    expect(parseOptions(null).camera).toBe('tv'); // options saved before there was a camera angle
    expect(withNextCamera({ ...DEFAULTS, camera: 'end' }).camera).toBe('tv');
  });
});

describe('the Camera rows', () => {
  it('Settings > Picture has Zoom and Camera, next to each other', () => {
    let s = initialState(LEARNED, 'settings');
    s = send(s, { t: 'press', id: 'tab', value: 'picture' }).state;
    const rows = ids(s, facts());
    expect(rows.indexOf('camera')).toBe(rows.indexOf('zoom') + 1);
    const r = send(s, { t: 'press', id: 'camera', value: 'high' });
    expect(r.state.options.camera).toBe('high');
    expect(r.effects).toContainEqual({ e: 'save' });
  });

  it('the pause screen of a match has a Camera row under Controls; practice and a scene with no camera have none', () => {
    const s = send(initialState(LEARNED, 'none'), { t: 'open', screen: 'pause' }).state;
    expect(ids(s, facts())).toEqual(['resume', 'subs', 'settings', 'controls', 'camera', 'restart', 'quit']);
    expect(ids(s, facts({ playing: 'practice' }))).not.toContain('camera');
    expect(ids(s, facts({ canZoom: false }))).not.toContain('camera');
  });

  it('on the pause screen OK goes to the next angle, and the arrows step through them', () => {
    let s = send(initialState(LEARNED, 'none'), { t: 'open', screen: 'pause' }).state;
    s = send(s, { t: 'focus', id: 'camera' }).state;
    s = send(s, { t: 'key', key: 'confirm', by: 0 }).state;
    expect(s.options.camera).toBe('close');
    s = send(s, { t: 'key', key: 'right', by: 0 }).state;
    expect(s.options.camera).toBe('wide');
    s = send(s, { t: 'key', key: 'left', by: 0 }).state;
    expect(s.options.camera).toBe('close');
    expect(s.screen).toBe('pause'); // it changes the camera, it does not close the pause
    // a click on the line carries the next angle
    expect(send(s, { t: 'press', id: 'camera', value: 'wide' }).state.options.camera).toBe('wide');
  });

  it('the V key (the camera event) turns to the next angle from any screen, saves it, and does nothing without a camera', () => {
    let s = initialState(LEARNED, 'none');
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = send(s, { t: 'camera' });
      expect(r.effects).toEqual([{ e: 'save' }]);
      s = r.state;
      seen.push(s.options.camera);
    }
    expect(seen).toEqual(['close', 'wide', 'high', 'end', 'tv']);
    expect(s.screen).toBe('none');
    const none = send(s, { t: 'camera' }, facts({ canZoom: false }));
    expect(none.state.options.camera).toBe('tv');
    expect(none.effects).toEqual([]);
  });
});

describe('the camera fitting', () => {
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.5, 600);
  camera.updateProjectionMatrix();
  // the ball and two controlled players (head and foot) far apart, and some awkward places: a corner, behind the end camera
  const sets: THREE.Vector3[][] = [
    [new THREE.Vector3(10, 0.11, -5), new THREE.Vector3(-22, 0.1, 20), new THREE.Vector3(-22, 1.95, 20), new THREE.Vector3(30, 0.1, -30), new THREE.Vector3(30, 1.9, -30)],
    [new THREE.Vector3(-50, 0.11, 32), new THREE.Vector3(-45, 1.9, 30)],
    [new THREE.Vector3(0, 0.11, 0), new THREE.Vector3(-18, 0.1, 3), new THREE.Vector3(-18, 1.9, 3)],
  ];
  const poses: [string, Pose][] = [];
  for (const a of CAMERA_ANGLES) for (const dir of [1, -1] as const) poses.push([`${a} ${dir}`, poseOf(RIGS[a], dir)]);
  // half way through a change from TV to End to End
  poses.push(['tv to end', blendPose(poseOf(RIGS.tv, 1), poseOf(RIGS.end, 1), 0.5, poseOf(RIGS.tv, 1))]);

  it('for every angle (and half way between two) the zoom it finds puts every point inside the frame, and is no further than needed', () => {
    for (const [name, pose] of poses) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
      for (const pts of sets) {
        const tx = pts[0]!.x * 0.7;
        const tz = pts[0]!.z * 0.7;
        const z = fitZoom(camera, pose, pts, 0.02, tx, tz, 1, 40);
        expect(z, name).toBeLessThan(40);
        place(camera, pose, tx, tz, z);
        expect(allInside(camera, pts, 0.02 - 1e-4), `${name} at ${z}`).toBe(true);
        if (z > 1.01) {
          place(camera, pose, tx, tz, z * 0.98);
          expect(allInside(camera, pts, 0.02), `${name}: ${z} is further than needed`).toBe(false);
        }
      }
    }
  });

  it('the side angles look across the pitch, the end camera down its length towards the goal the home team attacks', () => {
    for (const a of ['tv', 'close', 'wide', 'high'] as const) {
      const p = poseOf(RIGS[a], 1);
      expect(p.eye.x).toBe(0);
      expect(p.eye.z).toBeGreaterThan(0); // on the near side
    }
    expect(poseOf(RIGS.end, 1).eye.x).toBeLessThan(0);
    expect(poseOf(RIGS.end, 1).aim.x).toBeGreaterThan(0);
    expect(poseOf(RIGS.end, -1).eye.x).toBeGreaterThan(0);
    // wider angles stand further off, TV Close nearer and lower
    const dist = (a: keyof typeof RIGS) => Math.hypot(RIGS[a].up, RIGS[a].back + RIGS[a].look);
    expect(dist('close')).toBeLessThan(dist('tv'));
    expect(RIGS.close.up).toBeLessThan(RIGS.tv.up);
    expect(dist('wide')).toBeGreaterThan(dist('tv'));
    expect(RIGS.high.up / RIGS.high.back).toBeGreaterThan(2); // steep
  });
});

describe("a controller's View button", () => {
  class Pad implements PadLike {
    index = 0;
    id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)';
    connected = true;
    mapping = 'standard';
    buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    axes = [0, 0, 0, 0];
    set(n: number, on: boolean): void {
      this.buttons[n] = { pressed: on, value: on ? 1 : 0 };
    }
  }

  it('turns the camera once per press, for the seat it sits in', () => {
    const pad = new Pad();
    const views: number[] = [];
    const hub = new GamepadHub({
      join: (l: GamepadLink) => l.sendControl({ t: 'welcome', player: 1, reconnect: false } as never),
      pads: () => [pad],
      notify: () => {},
      view: (player) => views.push(player),
    });
    hub.connected(pad);
    hub.poll(0);
    expect(views).toEqual([]);
    pad.set(GP.select, true);
    hub.poll(16);
    hub.poll(32); // still held: not again
    expect(views).toEqual([1]);
    pad.set(GP.select, false);
    hub.poll(48);
    pad.set(GP.select, true);
    hub.poll(64);
    expect(views).toEqual([1, 1]);
  });
});
