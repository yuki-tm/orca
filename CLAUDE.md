@AGENTS.md

# This fork

A personal copy of [stablyai/orca](https://github.com/stablyai/orca) that carries small edits and keeps pulling upstream. `AGENTS.md` above is upstream's and applies here, except where this file differs.

- **Trunk:** `main`. Start branches from `origin/main` and merge finished work into it through a pull request. The clean copy of upstream is `upstream/main`, which `git fetch upstream` updates.
- **Commands:** in `AGENTS.md` (Checks) and [`docs/development.md`](docs/development.md) (install, build, scripts). A fresh worktree needs `pnpm install` and `pnpm -C mobile install --frozen-lockfile`.
- **CI:** GitHub checks are off on this fork, so nothing checks a pull request by itself. Where `AGENTS.md` leaves work to CI, run `pnpm check:changed` and the affected tests locally, put the results in the pull request, and say what stayed untested. If a change touches an xterm patch in `config/patches`, also run `node config/scripts/terminal-dependencies/xterm-patches/regenerate-xterm-patches.mjs --check --work-dir=<temp dir>`. Upstream has removed the patches and that script, so delete these last two sentences in the pull that brings that in.
- **Proof:** for a component, `pnpm fixtures:shot <id>` ([fixtures](docs/agents-md-refs/component-fixtures.md)). For app behavior, the [`verify-orca`](.claude/skills/verify-orca/SKILL.md) skill. Tests and typechecks decide right or wrong; the owner judges looks.
- **Dev builds write outside their profile:** they install agent hooks in `~/.claude` and other agents' settings. A throwaway `HOME` is not enough: start them with `verify-orca`, which sandboxes the build.
- **Small diffs:** put our notes and scripts in new files, and edit upstream's files only when there is no other way, so merges stay easy.
- **Limits:** nothing goes to stablyai: no push, issue, pull request or comment. This repo is public: no local paths, names or secrets in a commit. The code is MIT; keep `LICENSE`.

## Pull upstream into `main`

`upstream` is `https://github.com/stablyai/orca.git`, fetch only. If a clone lacks it, add it and block pushes to it:

```bash
git remote add -t main --no-tags upstream https://github.com/stablyai/orca.git
git remote set-url --push upstream no-pushing-to-upstream
```

Then pull:

```bash
git fetch origin
git fetch upstream
git switch --no-track -c sync/upstream origin/main
git merge upstream/main             # fix conflicts here, keeping our edits small
pnpm install && pnpm -C mobile install --frozen-lockfile
pnpm tc && pnpm check:changed --base=upstream/main   # checks our edits, not all of upstream's
```

A merge without conflicts can still break our edits, so fix what `pnpm tc` reports and run the tests for the files we changed.

Then commit the fixes and open the pull request:

```bash
git push -u origin sync/upstream
gh pr create --repo yuki-tm/orca --base main --head sync/upstream --title '<title>' --body-file <file>
```

Land it with a merge commit, then delete `sync/upstream` locally and on GitHub. Do not squash or rebase it: Git would lose track of what came from upstream, and the next pull would conflict again.
