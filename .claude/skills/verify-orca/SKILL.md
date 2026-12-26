---
name: verify-orca
description: Launch, drive and screenshot the Orca desktop app (Electron) from this checkout in a sandbox, without touching the user's running Orca. Use to prove a change to Orca's UI or behavior in the real app - terminals, editor, source control, worktrees, search, settings - or when asked to verify, reproduce or screenshot something in Orca.
---

# Verify Orca

Orca is an Electron desktop app. This skill starts a hidden dev build of the current worktree on a throwaway profile and drives its window over CDP with Playwright. Run everything from the worktree root.

Use something lighter when it covers the change: `pnpm fixtures:shot <id>` for one presentational component, `pnpm test <file>` for pure logic. This skill does not cover the `orca` CLI, the mobile app, the web client or SSH hosts.

## Setup

```bash
verify-orca() { node .claude/skills/verify-orca/scripts/verify-orca.mjs "$@"; }
P=out/verify-orca/verify-project
```

- The worktree needs its packages (`pnpm install`), and the app needs an X display (`DISPLAY`).
- `start` runs the app in a sandbox made with bubblewrap (`bwrap`): the disk is read-only outside this worktree, the home is empty, and every process ends with the sandbox. It refuses to run without one, because a bare dev build installs agent hooks in `~/.claude` and other agents' settings.
- If your local instructions name another sandbox launcher, export its path as `ORCA_VERIFY_LAUNCHER`. It must run the command given to it with a clean environment, a read-only disk outside the worktree and a private `/tmp`, and end every process when it ends. Never point it at `env` or a shell.
- If your local instructions give a toolchain wrapper, put it in front of `node`.
- Shell functions and variables do not survive between separate tool calls. Define them again in each call, or put the steps in a script.
- Run steps with `bash` and `set -e`, or join them with `&&`, so that a failed step stops the run.

## Launch

```bash
verify-orca start
```

It creates a seeded Git project, starts `pnpm dev` hidden with an empty home, waits until the workspace session has loaded, and adds the project. It prints `ready in N s` and the evidence folder. Expect 30 to 75 s, or about two minutes on a busy machine. Run it in the background if your tool limits command time.

One instance runs per worktree. Separate worktrees can run side by side, each with its own ports and profile. If `start` says one exists, use `doctor` to reuse it or `stop` to end it.

The window starts on the `Home` project. Select the seeded one first:

```bash
verify-orca click --role option --name '/^main/'
```

## Doctor

```bash
verify-orca doctor
```

Read-only. Run it after `start` and whenever something looks off. It checks that the process is the one we started, the window belongs to this run, the project is loaded, and the main process code is the code that was launched. Any `FAIL` means: `stop`, then `start`.

Renderer edits reload by themselves. Any other change under `src` or `config` needs a restart, and so does reverting one. `doctor` fails until you do it.

## Drive

| Command                      | Does                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `snapshot [name]`            | Prints the accessibility tree, or saves it as evidence when named. Start here to find handles.        |
| `click`, `wait`              | Act on a target. `wait --gone` waits until it disappears. `click --button right` opens context menus. |
| `fill <target> <text>`       | Replaces the text of a field.                                                                         |
| `press <key>`, `type <text>` | Real key events to whatever has focus, such as `press ControlOrMeta+s`.                               |
| `shot <name>`                | Saves a 1440x900 screenshot as evidence.                                                              |
| `eval <js>`                  | Reads state. Use it to check a result, never to cause one.                                            |

Name a target with `--role` and `--name` first, then `--placeholder`, `--text` or `--css`. `--name '/^main/'` is a regular expression (`--text` takes one too), `--exact` needs the whole name, `--within <css>` narrows the search, and `--nth 0` picks one of several. `--hover <css>` first moves the pointer over an element, for buttons that show only on hover. The pointer does not stay there for the next command. Steps give up after 5 s; `--timeout <ms>` changes that.

`features/README.md` lists tested recipes. Read the file for your feature before you drive it.

## Evidence

Files go to `validation-screenshots/verify-orca/<run id>/`. Git ignores that folder. Copy anything you need to keep before you remove the worktree.

- Go through the path a user takes. `window.__store` and `window.api` are for reading results, not for causing them.
- Capture the action and the result: a `shot` before and after, not only the last screen.
- Check the side effect too. The seeded project is `out/verify-orca/verify-project`, so read its files and `git log` from outside the app.
- Look at every screenshot before you cite it.
- The prompt and tab titles hide the user and host name, but the editor header, Settings and tooltips show local paths. Check before you share an image.
- If a path cannot be reached, report the command you tried and why. Do not claim it through another path.

## Cleanup

```bash
verify-orca stop
```

Run it after every run, including failed ones. It ends only the process group that `start` created, waits until every process in it is gone and both ports are closed, copies the dev log into the evidence folder, and deletes `out/verify-orca`. Evidence stays. Then confirm it:

```bash
ls validation-screenshots/verify-orca/*/
```

Never kill Electron or Orca by name: the user's own Orca may be running.

## Limits

- Tested on Linux only. The built-in sandbox needs Linux. macOS needs its own `ORCA_VERIFY_LAUNCHER` and is untested. Windows does not work.
- The app runs under X11. On Wayland a window that is never shown gets no frames, and clicks and screenshots hang.
- The hidden window never has system focus, so shortcuts handled by the main process, such as `Ctrl+K`, do nothing. Use the button, and report the shortcut as not verified.
- The sandbox has no agent logins and no GitHub sign-in.
