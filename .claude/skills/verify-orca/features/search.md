# Search everything

A user opens one search box that finds workspaces, open tabs, settings and actions, and jumps to the chosen result.

## Sub-features

- `search-open` opens the `Jump to...` dialog with recent items.
- `search-jump` opens the selected result.
- `search-empty` reports that nothing matched and offers to create a worktree.
- `search-filter` narrows by type. Not yet driven.

## How to get to it (user POV)

- Choose `Search` at the top of the left sidebar.
- Press `Ctrl+K`. Not reachable with this harness; see Gotchas.

## Driving it with verify-orca

Preconditions: baseline, and a worktree named `verify-switch` exists ([Worktrees](./worktrees.md)) with `main` selected.

- **Open.** `verify-orca click --role button --name '/^Search bots/'`. A dialog named `Jump to...` lists recent chats, terminals and workspaces.
- **Match.** `verify-orca fill --role combobox --name 'Jump to...' verify-switch`, then `verify-orca wait --role option --name '/verify-switch Last active/' --nth 0`. The `Workspaces` group lists it.
- **Jump.** `verify-orca press Enter`, then `verify-orca wait --css '[role=option][aria-current=page]' --text verify-switch`. The dialog closes and that worktree is selected.
- **No match.** Open search again, `verify-orca fill --role combobox --name 'Jump to...' zzqqxx`, then `verify-orca wait --text '/^0 results found/'`. The status line reads `0 results found.`
- **Proof.** `verify-orca shot search-match` before pressing Enter, and `verify-orca snapshot search-empty --role dialog --name 'Jump to...'`.
- **Close.** `verify-orca press Escape`.

## Gotchas

- `Ctrl+K` was tried from the terminal and from the sidebar, and no dialog opened. The main process handles it, and the hidden window has no system focus. Do not report it as broken from this harness.
- Results update shortly after typing. Wait for the option, not a fixed time.
- The worktree list in the sidebar also uses `option` rows. Scope to `--role listbox --name Suggestions` when you read results.
