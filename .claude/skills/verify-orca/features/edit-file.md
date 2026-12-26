# Edit a file

A user opens a file from the explorer in the right sidebar, edits it in a tab, and saves it to the workspace. Markdown opens in a rich editor.

## Sub-features

- `edit-open` opens a file in a tab.
- `edit-save` writes the edit to disk.
- `edit-status` marks the changed file in the tab and in Source Control.
- `edit-code` edits a non-Markdown file, such as `src/index.ts`. Not yet driven.

## How to get to it (user POV)

- Choose the file in the explorer.
- Search for the file name from `Search`. Not yet driven.
- Press `Ctrl+P` (Go to File). Not yet driven.

## Driving it with verify-orca

Preconditions: baseline. The explorer is the sidebar's default view; if another view is open, run `verify-orca click --role button --name '/^Explorer/'`.

- **Open.** `verify-orca click --role button --name README.md --exact`, then `verify-orca wait --css .rich-markdown-editor`. A `README.md` tab shows the heading `Verify project`.
- **Edit.** `verify-orca click --css .rich-markdown-editor`, `verify-orca press ControlOrMeta+End`, `verify-orca press Enter`, `verify-orca type 'Edited through Orca'`. The new line shows in the editor.
- **Save.** `verify-orca press ControlOrMeta+s`. Within a second, `cat $P/README.md` ends with `Edited through Orca`.
- **Proof.** `verify-orca shot edit-saved`, plus the `cat` output and `git -C $P status --short`, which prints ` M README.md`.

## Gotchas

- After an edit, the explorer row's name gains a Git badge, so `--exact` stops matching. Use `--name '/^README.md/'`, which also matches the tab once the file is open; add `--within '[data-orca-explorer-shell]'`.
- The editor shows typed text before it is saved. Only the file on disk proves the save.
