<h1 align="center">
  <img src="resources/build/icon.png" alt="Éter" width="64" valign="middle" /> Éter
</h1>

<p align="center">
  <strong>Governed orchestration for coding agents.</strong><br/>
  A coordinator plans, workers run in isolated worktrees, and the runtime enforces budget, isolation and security, even when the coordinator tries to skip the rules.
</p>

<p align="center">
  <sub>English · <a href="docs/readme/README.pt-BR.md">Português (Brasil)</a></sub>
</p>

---

## What is Éter?

Éter is a fork of [Orca](https://github.com/stablyai/orca), the desktop app for running Claude Code, Codex and other coding agents in parallel, each in its own worktree. Éter keeps everything Orca does and adds a **policy layer** on top: instead of trusting the coordinator agent to follow instructions, the Éter runtime decides which workers may start, where they may write, what they may see and how much they may spend.

## What Éter adds to Orca

- **Runtime guards that the coordinator cannot bypass** _(in progress)_: every worker launch goes through an admission gate, whether it comes from a plan or from a direct `worker-start` call.
- **Security in depth beyond worktrees**:
  - path containment that resolves symlinks and NTFS junctions and protects `.git`, `.husky` and `orca.yaml`;
  - non-destructive verification of read-only workers (file fingerprints, never a global `git checkout` or `git restore`);
  - per-provider environment sanitizing, so a Codex worker never sees `ANTHROPIC_API_KEY` and vice versa;
  - per-CLI containment flags, with honest `untrusted_cli_containment` labels for CLIs that offer no verified sandbox.
- **Budgets and telemetry**: a dedicated `eter-policy.db` (separate from Orca's `orchestration.db`) records dispatch decisions, consumption and reviews, with secrets redacted before anything reaches disk.
- **Quality of life**: the Sinestro dark theme for the app and terminal, quota hints and tier presets in the agent picker, and a leaner sidebar.

## Status

Éter is an MVP under active development. There are no prebuilt downloads yet; build it from source.

| Phase | Scope                                                                                        | Status      |
| ----- | -------------------------------------------------------------------------------------------- | ----------- |
| 0     | Thin-fork foundation, seam guard, brand overlay, `eter-policy.db`                            | Done        |
| 1     | Runtime guards, workspace and read-only security, env sanitizing, budgets and live telemetry | In progress |
| 2     | Adaptive triage, structured plans (`plan-submit`), cooperative routing, natural chat flow    | Planned     |
| 3     | Executable check gate, verified review, self-repair and final worktree integration           | Planned     |
| 4     | Live 2D classroom view and floating mini window                                              | Planned     |
| 5     | End-to-end tests with real workers and a comparative benchmark                               | Planned     |

## Getting started

Requirements: Node.js 24 and pnpm 12, on Windows, macOS or Linux.

```bash
pnpm install
pnpm dev                 # run the desktop app in development mode
pnpm eter:test:policy    # tests for the Éter policy layer
pnpm eter:check-seams    # check the budget of changes to Orca's core
```

## How the fork stays close to Orca

Éter is a _thin fork_. Almost all new code lives in Éter-only folders (`src/packages/eter-orchestrator-policy`, `src/main/eter`, …), the rename is applied by a brand overlay (`pnpm eter:apply-brand`), and changes to Orca's own files are limited to a closed list of at most **20 seam files**, checked by `pnpm eter:check-seams`. That keeps upstream updates cheap:

```bash
git fetch upstream
git merge upstream/main
```

## Credits and license

Éter is built on [Orca](https://github.com/stablyai/orca) by Stably AI. Both are released under the MIT license; Orca's copyright notice is kept in [LICENSE](LICENSE).
