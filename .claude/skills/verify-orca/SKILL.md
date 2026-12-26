---
name: verify-orca
description: Launch, drive and screenshot the Orca desktop app (Electron) from this checkout in a sandbox, without touching the user's running Orca. Use to prove a change to Orca's UI or behavior in the real app - terminals, editor, source control, worktrees, search, settings - or when asked to verify, reproduce or screenshot something in Orca.
---

# Verify Orca

Orca is an Electron desktop app. This skill starts a hidden dev build of the current worktree on a throwaway profile and drives its window over CDP with Playwright. Run everything from the worktree root.

Use something lighter when it covers the change: `pnpm fixtures:shot <id>` for one presentational component, `pnpm test <file>` for pure logic. This skill does not cover the `orca` CLI, the mobile app, the web client or SSH hosts.

## Setup

```bash
export ORCA_VERIFY_LAUNCHER=<sandbox launcher>
verify-orca() { node .claude/skills/verify-orca/scripts/verify-orca.mjs "$@"; }
```

- The launcher is a program that runs the command given to it in a sandbox. `CLAUDE.local.md` names the one for this computer. `start` refuses to run without it, because a bare dev build installs agent hooks in `~/.claude` and other agents' settings. Never point it at `env` or a shell to get past that.
- If `CLAUDE.local.md` gives a toolchain wrapper, put it in front of `node`.
- Shell functions do not survive between separate tool calls. Define both lines again in each call, or put the steps in a script.
- Run steps with `sh` and `set -e`, or join them with `&&`, so that a failed step stops the run.

## Launch

```bash
verify-orca start
```

It creates a seeded Git project, starts `pnpm dev` hidden with an empty home, waits until the workspace session has loaded, and adds the project. It prints `ready in N s` and the evidence folder. It took 33 to 71 s here with packages installed, so run it in the background if your tool limits command time.

One instance runs per worktree. Separate worktrees can run side by side, each with its own ports and profile. If `start` says one exists, use `doctor` to reuse it or `stop` to end it.

The window starts on the `Home` project. Select the seeded one first:

```bash
verify-orca click --role option --name '/^main/'
```

## Doctor

```bash
verify-orca doctor
```

Read-only. Run it after `start` and whenever something looks off. It checks that the process is the one we started, the window belongs to this run, the project is loaded, and the build matches the checkout. Any `FAIL` means: `stop`, then `start`.

Renderer edits reload by themselves. Edits to `src/main`, `src/preload` or `src/shared` need a restart, and `doctor` fails until you do it.

## Drive

| Command                      | Does                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- |
| `snapshot [name]`            | Prints the accessibility tree, or saves it as evidence when named. Start here to find handles.        |
| `click`, `hover`, `wait`     | Act on a target. `wait --gone` waits until it disappears. `click --button right` opens context menus. |
| `fill <target> <text>`       | Replaces the text of a field.                                                                         |
| `press <key>`, `type <text>` | Real key events to whatever has focus, such as `press ControlOrMeta+s`.                               |
| `shot <name>`                | Saves a 1440x900 screenshot as evidence.                                                              |
| `eval <js>`                  | Reads state. Use it to check a result, never to cause one.                                            |

Name a target with `--role` and `--name` first, then `--placeholder`, `--text` or `--css`. `--name '/^main/'` is a regular expression (`--text` takes one too), `--exact` needs the whole name, `--within <css>` narrows the search, and `--nth 0` picks one of several. Steps give up after 5 s; `--timeout <ms>` changes that.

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

- Tested on Linux only. The helper needs `ps`, `sh` and a real `/tmp`, so it does not run on Windows. macOS is untested.
- The app runs under X11. On Wayland a window that is never shown gets no frames, and clicks and screenshots hang.
- The hidden window never has system focus, so shortcuts handled by the main process, such as `Ctrl+K`, do nothing. Use the button, and report the shortcut as not verified.
- The sandbox has no agent logins and no GitHub sign-in.
