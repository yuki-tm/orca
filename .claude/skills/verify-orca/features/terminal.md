# Terminal

A user opens terminal tabs in a workspace and runs shell commands in that workspace's folder.

## Sub-features

- `term-new` opens another terminal tab.
- `term-run` runs a typed command and shows its output.
- `term-cwd` starts in the workspace folder.
- `term-split` splits a pane. Not yet driven.

## How to get to it (user POV)

- Selecting a workspace opens its first terminal.
- Choose `New tab`, then `New Terminal`.
- Press `Ctrl+T`. Not yet driven.

## Driving it with verify-orca

Preconditions: baseline.

- **Open.** `verify-orca click --role button --name 'New tab'`, then `verify-orca click --within '[role=menu]' --role button --name '/New Terminal/i'`. A second terminal tab becomes active.
- **Run.** `verify-orca click --css '.xterm:visible'`, `verify-orca type 'pwd > terminal-proof.txt; echo "sum $((40+2))"'`, `verify-orca press Enter`. The terminal prints `sum 42`.
- **Proof.** `verify-orca shot terminal-run` shows `sum 42`, and `cat $P/terminal-proof.txt` prints the project's folder.

## Gotchas

- Terminal text is drawn on a canvas, so `snapshot` and `--text` cannot see it. Read the screenshot, or have the command write a file in the workspace.
- Make the output differ from the typed text, as `sum 42` does. Otherwise the echoed command looks like a result.
- The shell is bash with a bare `$` prompt that the helper sets. It is not the user's shell setup.
- `/tmp` inside the sandbox is not the `/tmp` outside. Write proof files in the workspace.
