# Worktrees

A user creates a named worktree from the sidebar, which makes a Git branch and a separate folder, and switches between worktrees by choosing them in the list.

## Sub-features

- `wt-create` creates a worktree and selects it.
- `wt-switch` selects another worktree and restores its tabs.
- `wt-agent` starts an agent in the new worktree. Needs an agent login, which the sandbox does not have.
- `wt-delete` removes a worktree. Not yet driven.

## How to get to it (user POV)

- Choose `New workspace` in the sidebar's Projects header.
- Choose `Create new worktree for verify-project` on the project row. Not yet driven.
- Choose `Create worktree "<name>"` in Search. Not yet driven.
- Press `Ctrl+N`. Not yet driven.

## Driving it with verify-orca

Preconditions: baseline. No worktree is named `verify-switch`.

- **Open.** `verify-orca click --within '[data-sidebar-header-actions]' --role button --name 'New workspace' --exact`. A dialog named `Create worktree` opens with the project already chosen.
- **No agent.** `verify-orca click --role button --name '/^Select agent/'`, then `verify-orca click --role tab --name 'Blank Terminal'`. The agent button reads `Blank Terminal`.
- **Name.** `verify-orca fill --placeholder 'Type a name' verify-switch`.
- **Create.** `verify-orca click --within '[role=dialog]' --role button --name 'Create worktree' --exact`, then `verify-orca wait --css '[role=option][aria-current=page]' --text verify-switch --timeout 15000`. The dialog closes and the new worktree is selected.
- **Switch back.** `verify-orca click --role option --name '/^main/'`, then `verify-orca wait --css '[role=option][aria-current=page]' --text main`.
- **Proof.** `verify-orca shot worktree-created` before switching back, plus `git -C $P worktree list`, which has a line ending in `[verify-switch]`.

## Gotchas

- The dialog can preselect an agent that is not really installed. Choose `Blank Terminal`, or the new worktree tries to start it.
- New worktrees live in the sandbox's home, so `git worktree list` run outside marks them `prunable`. Do not prune: the app is using them.
- An `Add a setup script` card appears at the bottom of the sidebar afterward. `verify-orca click --role button --name 'Dismiss setup scripts'` closes it.
