# Milestone 4: rules, set pieces, cards, substitutions

Queue item Q5. Written 2026-12-12.

The match from Milestone 3 learns the Laws of the Game that PRD section 7 lists for version 1: throw-ins, goal kicks, corners, fouls and free kicks, penalties, offside, yellow and red cards, injury time, and substitutions from a bench of 7 with up to 5 changes. Defending gets the controls PRD section 6 gives it (press, slide tackle, switch player, call help), because fouls come from tackles. Penalties and free kicks near goal get tilt-to-aim for a human with a phone.

Rules come from the IFAB Laws of the Game as recorded in [../research.md](../research.md) section 11; numbers (fouls, cards, offsides, set pieces per match) from the same section, scaled to the 10-minute match as it explains. Only rows marked "Checked" may set a test bar.

## Shape

| Part | Where | Rule |
| --- | --- | --- |
| The laws | `src/sim/rules/` (new) | Pure, deterministic, no drawing. A referee object watches the world each step: decides when play stops, what the restart is, who takes it, where, and when play restarts. |
| Restarts | `Match` | The stand-in restart from Milestone 3 is replaced. Players are moved to legal positions by walking there (no teleporting except where the laws allow a set-up, e.g. a penalty or a kick-off), and the taker restarts through `SimInput` like any kick. |
| Computer players | `src/sim/ai/` | Learn each restart (who takes it, where the others stand, the wall), the slide tackle (only when the chance is good), staying onside, and holding a defensive line. Still only through `SimInput`. |
| Humans | `src/sim/human.ts`, host page | The defending buttons, taking restarts, tilt-to-aim, the pause menu for substitutions. |

**Determinism and the existing rules still hold:** one seeded generator; no `Math.random`, `Date`, `performance.now` in `src/sim/`; the balance is re-run after every step and recorded.

## Steps

### Step 1. Defending controls, tackles and fouls

- PRD section 6 buttons when the other team has the ball: 1 **Press** (hold: chase the carrier), 2 **Slide tackle**, 3 **Switch player**, 4 **Call help** (a second teammate closes in; hold: the keeper comes out). This replaces Milestone 3's stop-gap of switching on Pass.
- Slide tackle in `World`: a committed slide along the facing, the tackler on the ground about 1 s (PRD), wins the ball if he reaches it first.
- The referee judges every challenge: ball first or man first, from behind or the side, speed, force. Outcome: no foul, foul, foul and yellow (reckless, stopping a promising attack), foul and red (excessive force; denying an obvious goal-scoring opportunity, with the in-area reduction to yellow when the ball was challenged), as Law 12 in research section 11. Advantage: play on for a few seconds when the fouled team keeps a good chance, then come back to the foul if it does not.
- The computer slides only when the chance is good and rarely from behind.
- **Bars:** a test per outcome with scripted challenges (clean slide wins the ball; late from behind is a foul; reckless is a yellow; last-man foul on a clear run is a red; advantage played and then called back); a test for each defending button.

### Step 2. Restarts: throw-in, goal kick, corner, kick-off, dropped ball

- The laws as of the 2026/27 edition (research section 11): a dropped ball goes to the team that had or would have kept possession (in the penalty area, to the keeper; others 4 m away); throw-ins and goal kicks have a 5-second countdown once ready (a late throw-in goes to the opponents, a late goal kick gives a corner); a keeper holding the ball more than 8 seconds concedes a corner.

- Ball out over a touchline: throw-in to the team that did not touch it last, from where it went out, opponents 2 m away; a throw is a hand-thrown pass (its own kick kind, short range); a goal cannot be scored directly from it.
- Over a goal line: goal kick (from the goal area, opponents outside the area) or corner (from the corner arc, opponents 9.15 m) by who touched it last.
- The taker: the nearest suitable player walks to the spot; a human on that team is given control of him. The others take their positions (computer set-piece shapes: near post, far post, edge of the area, a man back).
- **Bars:** a test per restart: right team, right spot, legal distances before the kick, ball in play when kicked and clearly moving, no direct goal from a throw-in; a corner and a goal kick each lead to play within a bounded time.

### Step 3. Free kicks and penalties, with tilt-to-aim

- Direct and indirect free kicks per research section 11; the 9.15 m distance; a wall of computer defenders sized by distance and angle to goal; attackers 1 m from the wall; quick free kick when nobody is in the way.
- Penalty: the ball on the spot, the keeper on his line, everyone else outside the area and arc; a computer taker picks a side; a computer keeper reads with his reaction model.
- Tilt-to-aim for a human with a phone (PRD section 6): the camera goes low behind the kicker (drawing in step 7); tilting left, right and up moves an aim mark on the goal; hold Shoot for power; a twist at release adds curl. A human keeper facing a penalty dives by a quick tilt left or right. The keyboard and the stick work as fallbacks.
- **Bars:** the aim maths with synthetic tilt input (a given tilt lands the mark where expected; smoothing and dead zone behave; curl from a twist bends the ball the right way); a penalty and a free-kick test for each side (human and computer, scored and saved cases); the wall stands 9.15 m away.

### Step 4. Offside

- Judged at the moment a teammate plays or touches the ball: any scoring body part (head, body, feet; not arms) in the opponents' half nearer the goal line than both the ball and the second-last opponent; level is onside; no offence from a goal kick, throw-in or corner; an offence only when he then becomes involved in active play. Restart: indirect free kick where he became involved.
- Computer attackers time their runs to stay onside; the back line steps up together as a line.
- **Bars:** a scripted test for each case (offside and involved; offside but not involved; level; in his own half; from a throw-in; from a corner; from a goal kick; the second-last opponent being the keeper or not).

### Step 5. Cards, red cards, injury time

- Yellow and red per step 1; a second yellow is a red; a sent-off player leaves and is not replaced; his team re-shapes for 10 (formation data for 10 men).
- Injury time: stoppages (goals, cards, substitutions, injuries are not in version 1, long restarts) add time, scaled to the match length; shown as "+N"; the half ends at the end of it.
- Cards in proportion to fouls, as in real football (research section 11: 4.06 yellows and 0.19 reds for 23.6 fouls): over 200 matches, yellows (first and second) 10 to 25 % of fouls and straight reds at most 2 % of fouls. Step 1 measured 53 % and 6 %, mostly the computer's rash slides from behind.
- **Bars:** the card proportions above; a test for each: second yellow sends off; a team of 10 keeps a sensible shape (the step-2 shape test with 10); injury time is added and the half ends after it.
- **Built (2026-12-13):** `src/sim/rules/discipline.ts` (the walk off), `stoppage.ts` (added time), `squads.ts` (who is on the pitch; a sent-off man walks to the boundary in the new match state `stoppage`, the restart waits for him, and a sent-off keeper is replaced in goal by the outfield man with the best goalkeeping rating), `src/sim/shorthanded.ts` (4-4-1, 4-3-1, 4-2-1, 3-2-1 as data, men given places by the cheapest assignment). Cards tuned through the computer's rash slide (see balance-m4.md). Added time and the computer's changes are options on `Match` (`addedTime`, `computerSubs`), off by default so the older tests keep counting steps; the host page and the balance tool turn them on. Tests: `tests/rules-cards.test.ts`, `tests/rules-time.test.ts`; the card proportions are a bar of `npm run balance` (it exits with 1 when they are out).

### Step 6. Substitutions

- A bench of 7 from the team file; up to 5 changes in at most 3 stoppages plus half-time (research section 11); a substitute enters at the halfway line after the replaced player has left; only at a stoppage.
- The computer replaces tired players (stamina from `World`) at sensible times, and an injured-looking poor performer never (no injuries in version 1).
- Humans: a pause menu on the host page (pause from the phone's top-centre Pause, or Escape) lists the eleven and the bench; pick out and in with the stick and buttons or the mouse; the change happens at the next stoppage.
- **Bars:** the limits hold (6th change refused, 4th window refused); the substitute enters only at a stoppage from the halfway line; the computer makes changes for tired players.
- **Built (2026-12-13):** `src/sim/rules/subs.ts` (the limits and the computer's choice), `squads.ts` (the walk off and on, the persona swap), `src/host/pause.ts` (Escape or the phone's Pause opens a plain list of the eleven and the bench; arrows and Enter, the mouse, or the phone's stick and Pass; the change is queued for the next stoppage). The computer changes only a team nobody plays. A substitute keeper may replace the keeper only, and a keeper is replaced by the bench keeper only. Not built: a substitute goalkeeper after a keeper is sent off (an outfield man goes in goal instead), injuries, the 2026/27 one-minute rule for a treated player. The shirt number and look of a substitute are not drawn yet: the stage builds each body's look once from the team file's first eleven (`src/render/` untouched, as asked). Tests: `tests/rules-subs.test.ts`.

### Step 7. Balance, drawing, and closing

- `npm run balance` with every rule on: goals, shots, on target, conversion still inside PRD targets; fouls 2 to 6 per match (PRD); cards, offsides, corners, throw-ins, penalties reported against research section 11 scaled to the game. Tuning recorded as in Milestone 3.
- Drawing: the referee's decisions shown quietly (a small caption: "Foul", "Offside", "Yellow card", the card colour next to the player's number); the wall, the set-piece positions; the low camera behind the kicker for tilt-aim; the slide tackle and the player on the ground; the pause menu.
- Movement guard still passes with the slide tackle and throw-ins (new movements: a slide, a throw-in pose; built in `src/motion/` with the same bars).
- Set-piece counts per match are reported against research section 11 scaled to the game; they are not bars (the game is busier than real football by design, so real counts per live minute are a reference, not a target). Fouls 2 to 6 per match is a bar (PRD), and the research scaled figure, 4.1, sits inside it.
- **Bars:** `npm run verify` passes, with the match keyboard test extended to a throw-in, a corner and a free kick; `npm run balance` inside targets; screenshots of each restart, a card, the wall, a penalty with the aim mark, and the pause menu, opened and described by the orchestrator.

## What goes to Zaid

The feel of tilt-to-aim (PRD: tested with him until it feels right, otherwise the stick aims), how strict the referee is, how often the computer slides, the substitution menu.

## Not in this milestone

Injuries. Extra time and penalty shoot-outs (Milestone 5, with Cup mode). Video review. Handball beyond the keeper outside his area (the ball never touches arms in this game's physics).
