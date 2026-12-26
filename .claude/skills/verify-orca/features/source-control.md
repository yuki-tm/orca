# Commit changes

A user reviews changed files in the Source Control sidebar, stages them, writes a message and commits.

## Sub-features

- `sc-list` lists changed files with their line counts.
- `sc-stage` moves a file from `Changes` to the staged group.
- `sc-commit` creates a commit and clears the staged group.
- `sc-stage-all` stages everything with one button. Not yet driven.
- `sc-diff` opens a file's diff. Not yet driven.

## How to get to it (user POV)

- Choose `Source Control` in the right sidebar.
- Press `Ctrl+Shift+G`. Not yet driven.

## Driving it with verify-orca

Preconditions: baseline, and `README.md` has a saved edit ([Edit a file](./edit-file.md)).

```sh
U='[data-testid="source-control-entry"][data-source-control-area="unstaged"]'
S='[data-testid="source-control-entry"][data-source-control-area="staged"]'
```

- **List.** `verify-orca click --role button --name '/^Source Control/'`, then `verify-orca wait --css "$U" --text README.md`. The file is listed under `Changes`.
- **Stage.** `verify-orca hover --css "$U" --text README.md`, then `verify-orca click --within "$U" --role button --name Stage --exact`, then `verify-orca wait --css "$S" --text README.md`. The file moves to the staged group and the message field unlocks.
- **Message.** `verify-orca fill --role textbox --name 'Commit message' 'docs: edit from Orca'`.
- **Commit.** `verify-orca shot commit-before`, `verify-orca click --role button --name Commit --exact`, then `verify-orca wait --css "$S" --gone`.
- **Proof.** `verify-orca shot commit-after`, plus `git -C $P log --format='%an|%s'`, whose first line is `Verify Orca|docs: edit from Orca`.

## Gotchas

- A row's buttons show only while the pointer is over it. Without `hover` first, the click fails with `intercepts pointer events`.
- The message field is disabled and there is no `Commit` button until something is staged.
- With several changed files, `--within "$U"` matches every row. Add `--nth 0` or stage one file at a time.
