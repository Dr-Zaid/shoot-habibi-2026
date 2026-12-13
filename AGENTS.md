# Instructions for agents

This project's rules are in [CLAUDE.md](CLAUDE.md). Read it in full before changing anything; they apply to every agent, whatever the tool. The most important parts:

- **This is an original game.** Never use or imitate an existing football game's name, look, menus, camera presets, music, animations, data, crests, kits or players, and never real clubs or players under any name. See "The line this project does not cross" in CLAUDE.md.
- **Work in your own git worktree and branch.** Another agent builds in the main folder. Never push, never merge into `main`, never publish the test link: the orchestrator does that after running the full check.
- **`npm run verify` must pass** before you report anything done, and every visible change is checked with headless screenshots (`node tools/shots.mjs <folder>`). Never open a visible browser window.
- **No secrets, no `.env` files, nothing bought, no accounts.**

**Since 2026-12-13 only Claude builds (Codex stopped); the board below keeps the file split and the history.** Who owns which files, what each is doing and the requests between them are on the board: [docs/plans/SYNC.md](docs/plans/SYNC.md). Read the main folder's copy of it at the start of every task.

Codex's current list: [docs/plans/codex-m7.md](docs/plans/codex-m7.md) (the earlier one, merged: [docs/plans/codex-graphics.md](docs/plans/codex-graphics.md)). Claude's current list: [docs/plans/m7-gameplay.md](docs/plans/m7-gameplay.md).
