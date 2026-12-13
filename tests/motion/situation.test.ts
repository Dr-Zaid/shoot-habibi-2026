import { expect, it } from 'vitest';
import { J, Locomotion, makeSkeleton } from '../../src/motion';

function sample(pace = 75, stamina = 1, arrival = -1, loss = false, distant = false, end = 120) {
  const player = new Locomotion(makeSkeleton(1.8));
  player.reset(0, 0, 0);
  for (let i = 0; i <= end; i++) {
    player.setLookTarget(40, 0);
    player.situation(pace, stamina, arrival, loss && i === 101, i - 30, 0, distant);
    player.step(i / 12, 0, 0, 5);
  }
  return (joint: number) => Array.from(player.pose.local.slice(joint * 4, joint * 4 + 4));
}

it('checks the shoulder on approach and refocuses by reception', () => {
  const normal = sample();
  expect(Math.abs(sample(75, 1, 0.5)(J.neck)[2]!)).toBeGreaterThan(0.1);
  expect(sample(75, 1, 0.1)(J.neck)).toEqual(normal(J.neck));
  expect(sample(75, 1, -1, false, true)(J.neck)).not.toEqual(normal(J.neck));
});

it('individualises the stride and eases out of a turnover without moving the feet', () => {
  expect(sample(95)(J.elbowL)).not.toEqual(sample(55)(J.elbowL));
  expect(sample(75, 0.1)(J.spine)).not.toEqual(sample()(J.spine));
  const lost = sample(75, 1, -1, true);
  expect(lost(J.shoulderR)).not.toEqual(sample()(J.shoulderR));
  expect(lost(J.ankleR)).toEqual(sample()(J.ankleR));
  expect(sample(75, 1, -1, true, false, 170)(J.shoulderR)).toEqual(sample(75, 1, -1, false, false, 170)(J.shoulderR));
});
