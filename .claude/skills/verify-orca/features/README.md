# Orca verification map

The maintained source for verifying Orca's user-facing behavior. Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- `verify-orca start` finished with `ready`, and `verify-orca doctor` shows no `FAIL`. Setup is in [`SKILL.md`](../SKILL.md).
- The project `verify-project` exists with branch `main`, `README.md`, `src/index.ts` and one commit, `seed`.
- The seeded workspace is selected: `verify-orca click --role option --name '/^main/'`.
- Never drive an instance that this worktree's `start` did not launch.

## Driving conventions

- Every recipe starts from the baseline. Recipes change the seeded project, so `stop` and `start` before a recipe that needs it clean.
- Commands are literal. `$P` is `out/verify-orca/verify-project`.
- Prefer roles and accessible names. Names carry live text, such as a file's Git status or a workspace's age, so match the start: `--name '/^main/'`.
- Pass `--untracked-files=normal` to `git status`. A user's global Git settings can hide new files.

## Proof and skip reporting

- Capture the action and the resulting state, and look at each screenshot.
- For anything that writes, add a second view: the file on disk, `git log`, or the value read back.
- Record the feature ID and entry point with each artifact.
- Report an unreachable entry point with the command you tried. Do not count it as verified through another path.

## Feature entry contract

Each file starts with an H1 title and one paragraph on the user-visible behavior, then exactly four H2 sections:

1. `Sub-features`: short IDs, one line each.
2. `How to get to it (user POV)`: every known entry point.
3. `Driving it with verify-orca`: `Preconditions:`, then labeled steps that pair an action with a command and an observable result.
4. `Gotchas`: traps that waste or invalidate a run.

Mark a sub-feature or entry point `not yet driven` until someone has run it.

## Features

- [Edit a file](./edit-file.md): open from the explorer, edit, save.
- [Commit changes](./source-control.md): review, stage and commit.
- [Terminal](./terminal.md): open a tab and run a command.
- [Worktrees](./worktrees.md): create one and switch between them.
- [Search everything](./search.md): jump to a workspace, and the no-match state.
- [Theme](./theme.md): change the app theme in Settings.
