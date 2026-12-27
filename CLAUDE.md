@AGENTS.md

# This fork

A personal copy of [stablyai/orca](https://github.com/stablyai/orca) that carries small edits and keeps pulling upstream. `AGENTS.md` above is upstream's and applies here, except where this file differs.

- **Trunk:** `main`. Start branches from it and merge finished work into it through a pull request. The clean copy of upstream is `upstream/main`, which `git fetch upstream` updates.
- **Commands:** in `AGENTS.md` (Checks) and [`docs/development.md`](docs/development.md) (install, build, scripts). A fresh worktree needs `pnpm install` and `pnpm -C mobile install --frozen-lockfile`.
- **CI:** do not count on it here. Where `AGENTS.md` leaves the full suite to CI, say what you ran and what stayed untested.
- **Proof:** for a component, `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)). For app behavior, a dev build with `ORCA_BACKGROUND_LAUNCH=1` and a CDP screenshot of the hidden window. Tests and typechecks decide right or wrong; the owner judges looks.
- **Dev builds write outside their profile:** they install agent hooks in `~/.claude` and other agents' settings. Run them with a throwaway `HOME`.
- **Small diffs:** put our notes and scripts in new files, and edit upstream's files only when there is no other way, so merges stay easy.
- **Limits:** nothing goes to stablyai: no push, issue, pull request or comment. This repo is public: no local paths, names or secrets in a commit. The code is MIT; keep `LICENSE`.

## Pull upstream into `main`

`upstream` is `https://github.com/stablyai/orca.git`, fetch only.

```bash
git fetch origin
git fetch upstream
git switch --no-track -c sync/upstream origin/main
git merge upstream/main             # fix conflicts here, keeping our edits small
pnpm install && pnpm -C mobile install --frozen-lockfile
pnpm tc && pnpm check:changed
```

Then open a pull request from `sync/upstream` into `main` and land it with a merge commit. Do not squash or rebase it: Git would lose track of what came from upstream, and the next pull would conflict again. Never use GitHub's **Sync fork** button to discard commits: `main` holds our work.
