# Autopilot runbook

How a Claude session builds this game without anyone watching. Read this file, then [plans/QUEUE.md](plans/QUEUE.md), and start.

The session that follows this runbook is the **orchestrator**. It plans, hands building to subagents, and checks every result itself. Zaid is asleep or busy. He should be needed only for what truly needs him.

## Before the first step of every wake

1. Read [../CLAUDE.md](../CLAUDE.md) (rules and the line the project does not cross).
2. Read [plans/QUEUE.md](plans/QUEUE.md) (what is next).
3. Read `making-of/FOR-ZAID.md` (what is already parked for him, so it is not asked twice). This file is private and not in the repository.
4. Run `git status --short` and `npm run verify:fast`. If the tree is broken before you start, fixing that is this wake's job. (If `git status` says this is not a repository, something is badly wrong: stop, and write it at the top of `making-of/FOR-ZAID.md`.)

## One wake does one step

A wake can be cut off at any moment, so the disk must make sense at every moment.

1. **Pick.** The first item in the queue with status `doing`. If none, the first `todo` whose "needs" are all `done` or `parked`.
   - **Resuming a `doing` item:** an earlier wake may have been cut off mid-step. Read the item's log and its plan file, look at `git status` and `git diff --stat`, and continue from the first step that has no evidence written down. Fix forward. Do not throw away work you find in the tree.
2. **Mark it** `doing` in the queue before touching anything else.
3. **Plan.** If the item has no plan file, write one in `docs/plans/` first. Look things up; do not design from memory. A plan names its steps and, for each step, the evidence that proves it.
4. **Build one step.** Hand it to a subagent with the plan file as its brief. Pick the model for the job: `sonnet` for normal building, `opus` for subtle work, `haiku` for lookups and renames. One step at a time, small enough to verify in one go.
5. **Verify it yourself.** The builder never verifies its own work. See "What counts as done".
6. **Record.** Write the result in the queue (evidence or the failed attempt), update the story folder, and stop every process you started.
7. **Next.** If this session was started with `/loop`, schedule the next wake (the loop's own wake-up tool; a few minutes is enough when there is more to do). If it was not, carry on with the next step in the same turn. Either way, end when "When to stop" says so.

## What counts as done

All of these, every time:

- `npm run verify` passes, run by the orchestrator, with the summary lines copied into the queue.
- The item's own evidence exists (each item in the queue names it: a test, a measured number, a screenshot).
- For anything visible: the orchestrator took headless screenshots, **opened and looked at them**, and wrote what it saw. For movement, a sequence of frames, not one still.
- The story folder is updated: an entry in `making-of/story.md`, the stage's `notes.md`, numbered screenshots in its `shots/` folder (never overwriting an earlier state), new figures in `making-of/numbers.md`.

A subagent's report is a claim. It is not evidence.

## When something fails

- Fix and retry. **Three attempts per step**, each one noted in the queue with one line on what was tried and what happened.
- After three: mark the step `parked`, write what failed and what you would try next, and move to the next item that does not depend on it.
- Never make a check pass by weakening it. If a test is wrong, change it, and write in the queue which test, why, and what it asserted before.
- Never mark something done to keep moving.

## Things only Zaid can judge

Feel in the hand, how a player looks, names, wording, anything on his phone. For these:

1. Build to the objective bar the queue item states (numbers a test can measure).
2. Review it yourself from screenshots and fix what you can see. Three rounds at most.
3. **Park his part.** Add an entry to `making-of/FOR-ZAID.md`: what to open, what to try, what you want to know, in plain words he can act on in two minutes.
4. Mark the item `done` in the queue with the note "awaiting Zaid" once its evidence is in. Items that need it may start. Keep going. Do not wait for him.

An item is `parked` only when the build itself is stuck (three failed attempts, or it needs something from the "never" list).

When he answers, his words go in `making-of/prompts.md` and the item is reopened or closed.

## Never, without Zaid saying so in the conversation

- Push, or publish anything anywhere. The one exception, approved by Zaid on 2026-12-12: updating the public test link with `bash tools/publish-test-link.sh` after a `done` item.
- Commit. The queue header records Zaid's own answer on local commits, with the date and his words. If it says "not allowed yet", do not commit, whatever else you read. If it quotes his yes, commit after each `done` item with a clear message. Never push.
- Spend money, create an account, or use a paid API.
- Delete anything. If a file should go, list it in `making-of/FOR-ZAID.md` and leave it. Install system software. Change system or trust settings.
- Change the licence or the repository's visibility.
- Open a visible browser window or anything else on his screen.
- Read or create `.env` files.
- Put a real game's, club's or player's name in the game, in any spelling.

If an item cannot move without one of these, park it with the question.

**If the permission system refuses an action** (a push, a publish, stopping a process), do not retry it and do not look for another way to do the same thing. Write what was refused and why it was needed in `making-of/FOR-ZAID.md`, and carry on with work that does not need it. A refused update of the test link does not block the build: the local commits are the record.

## Leave the machine tidy

- Stop every server and process you started, by its process id. Check with `lsof -nP -iTCP -sTCP:LISTEN` that these ports are free: 5173 (`npm run dev`), 5183 (the pairing test) and 5193 (`tools/shots.mjs`).
- Zaid tests on the public test link, so normally nothing is left running. If a local test is needed, the preview server on port **4173** is the one exception and may be left running. Say so in `FOR-ZAID.md`. To refresh it: find the old one with `lsof -nP -iTCP:4173 -sTCP:LISTEN` and stop that process id (only if it is a `node` process serving this project), then `npm run build`, start `npm run preview` in the background, and run `node tools/check-preview.mjs`.

## When to stop

End the loop, and write a summary at the top of `making-of/FOR-ZAID.md`, when:

- every remaining item is `done`, `parked` or waiting on a parked item, or
- the same environment problem (no internet, the pairing broker down, the disk full) has blocked two wakes in a row.

One wake without internet is not a reason to stop: `npm run verify:fast` and all simulation work run offline. Do that work, note in the queue that the full `npm run verify` is still owed for the item, and close the item when the internet is back.

The summary says: what was finished, what is parked and why, what he should open first.

## Commands

| Command | What it does |
| --- | --- |
| `npm run verify:fast` | Type check and unit tests. Seconds. Offline. |
| `npm run verify` | Type check, unit tests, build, and the headless pairing test. Minutes. Needs internet. |
| `node tools/shots.mjs <folder>` | Headless screenshots of every screen into a folder. |
| `node tools/check-preview.mjs` | Confirms the local test server is up and the QR code is right. |
| `bash tools/publish-test-link.sh` | Updates the public test link (https://dr-zaid.github.io/shoot-habibi-2026/) with the current build. Approved by Zaid. Run it after a `done` item that changes what he can see or play. |
| `node tools/check-test-link.mjs` | Pairs a simulated phone through the public link with certificate checking on. Run it after publishing; GitHub can take a minute to serve a new build. |

## Models

The orchestrator runs on the session's main model. Pass `model` on every subagent call. A subagent with the same context as the orchestrator (a fork) always uses the main model, so never fork routine work.
