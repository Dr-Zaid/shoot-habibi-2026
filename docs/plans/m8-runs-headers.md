# Round 8: teammates who run and attack the ball in the air

Zaid, 2026-12-13, after playing: "the head ball: when the ball is thrown or goes away, the players feel stupid... even with my team, my team feels stupid. I should control all the ball, and I can't. The thrown ball: the player should go and make a sprint, and I will throw to him." And the agreed moment: the keeper kicks long, while the ball is still climbing the striker is already sprinting to where it will drop with a defender beside him, they jump together, the better-timed one wins the header and nods it down to a midfielder who has already run into that space. The person pressed one button.

Read [../../CLAUDE.md](../../CLAUDE.md) first. Rules that matter most here: `src/sim/` stays deterministic and browser-free; computer players act only through `SimInput`; difficulty changes decisions and timing, never speed, reach or jump; never loosen a test or tune a number just to pass a check; `npm run balance` after any change in `src/sim/`.

## 1. The ball in the air is read by everyone (the person's teammates and the computer's players alike)

- From the moment a lofted ball is struck (long pass, keeper's kick, cross, clearance, throw-in, a header in the air, a high bounce), each side works out where and when it comes down (the ball physics already predicts it: `src/sim/ballphysics.ts`, `src/sim/ai/air.ts`, `interceptPoint` in `src/sim/ai/ball.ts`).
- The best-placed man of each side (by who gets there first, not who is nearest now) **sprints to the landing spot at once**, arriving in time to head, chest or control it; a second man of the attacking side runs to where a header or knock-down will drop (the "second ball"), and defenders mark the man attacking it.
- A person's own teammates do this too while he controls someone else. When the ball is aimed at a teammate (a person's long pass or throw-in), that teammate runs onto it (Round 7 already gives the person control of the receiver at the strike; the receiver now also moves to meet the ball by himself until the person moves the stick).
- Throw-ins: before the throw, a teammate makes a run down the line or comes short, so there is someone to throw to.

## 2. Aerial duels and headers

- Two men arriving under a high ball both jump; who wins goes by timing, height, jumping and heading ratings, and position (goal side, in front), from the same seeded generator. The loser is beaten, not passed through.
- The winner heads with purpose: a forward nods it down to a teammate running in or heads at goal; a defender clears it high and wide; a midfielder heads it on to a runner.

## 3. Runs you can pass into

- Attackers make timed runs in behind the defence (holding the line until the passer can play it, then going), onside; wide men run down the line; a midfielder arrives late into the box.
- Through and Long from a person aim at the runner's path, ahead of him (the pass assist already exists: `src/sim/ai/assist.ts`).

## Bars (new permanent tests and a measuring tool)

Scene tests in a real `Match` (several seeds each), counted before and after:
- A keeper's long kick, a long pass up the middle, a cross from each wing, a throw-in down the line: a player of the attacking side is at the landing spot when it lands in at least 7 of 10 (report the before figure).
- In those scenes, a header or first touch by a player is made (the ball is not left to bounce unchallenged) in at least 8 of 10.
- Two men going for the same high ball both jump; the better-rated, better-placed one wins more often (measured over many trials), and nobody passes through another.
- A person's long pass to a teammate: the teammate moves to meet the ball by himself and controls it in at least 7 of 10.
- Runs in behind: during the person's team's attacks, a runner beyond the last defender who is onside is available at least 2 times as often as before.
- `npm run balance` inside every PRD target; goals per match up from 1.97 towards 2.5 (the target is 2 to 4).
- Every existing test still passes unchanged.
