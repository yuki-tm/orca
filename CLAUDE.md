@AGENTS.md

# This fork

A personal copy of [stablyai/orca](https://github.com/stablyai/orca) that carries small edits and keeps pulling upstream. `AGENTS.md` above is upstream's and applies here, except where this file differs.

- **Trunk:** `mine`. Start branches from it and merge finished work into it. `main` mirrors upstream and gets no edits of ours.
- **Commands:** in `AGENTS.md` (Checks) and [`docs/development.md`](docs/development.md) (install, build, scripts). A fresh worktree needs `pnpm install` and `pnpm -C mobile install --frozen-lockfile`.
- **CI:** GitHub checks are off on this fork, so nothing checks a pull request by itself. Where `AGENTS.md` leaves work to CI, run `pnpm check:changed` and the affected tests locally, put the results in the pull request, and say what stayed untested. If the xterm patch changed, also run `node config/scripts/terminal-dependencies/xterm-patches/regenerate-xterm-patches.mjs --check --work-dir=<temp dir>`.
- **Proof:** for a component, `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)). For app behavior, the [`verify-orca`](.claude/skills/verify-orca/SKILL.md) skill. Tests and typechecks decide right or wrong; the owner judges looks.
- **Dev builds write outside their profile:** they install agent hooks in `~/.claude` and other agents' settings. A throwaway `HOME` is not enough: start them with `verify-orca`, which sandboxes the build.
- **Small diffs:** put our notes and scripts in new files, and edit upstream's files only when there is no other way, so merges stay easy.
- **Limits:** nothing goes to stablyai: no push, issue, pull request or comment. This repo is public: no local paths, names or secrets in a commit. The code is MIT; keep `LICENSE`.

## Pull upstream into `mine`

`upstream` is `https://github.com/stablyai/orca.git`, fetch only.

```bash
git fetch upstream
git fetch . upstream/main:main      # fast-forwards main; if main is checked out, use: git merge --ff-only upstream/main
git switch -c sync/upstream mine
git merge main                      # fix conflicts here, keeping our edits small
pnpm install && pnpm -C mobile install --frozen-lockfile
pnpm tc && pnpm check:changed
```

Then merge `sync/upstream` into `mine`. Merge, do not rebase: `mine` is published.
