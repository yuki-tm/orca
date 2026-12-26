# Theme

A user picks System, Dark or Light in Settings, and the whole app changes at once and keeps the choice.

## Sub-features

- `theme-set` applies the theme to the window.
- `theme-persist` saves the choice in settings.
- `theme-restart` keeps the choice after a restart. Not yet driven: `stop` deletes the profile.

## How to get to it (user POV)

- Choose `Settings` in the left rail, `Settings` in its menu, then `Appearance`.
- Search for `theme` from `Search`. Not yet driven.

## Driving it with verify-orca

Preconditions: baseline. The theme is `System`.

- **Open Settings.** `verify-orca click --role button --name Settings --exact`, then `verify-orca click --within '[role=menu]' --role menuitem --name Settings --exact`. The settings page replaces the workspace.
- **Open Appearance.** `verify-orca click --role button --name Appearance --exact`. The heading reads `Appearance`.
- **Choose Dark.** `verify-orca click --within '[role=radiogroup][aria-label=Theme]' --role radio --name Dark --exact`. The window turns dark.
- **Read it back.** `verify-orca eval '(async () => [(await window.api.settings.get()).theme, document.documentElement.classList.contains("dark")])()'` prints `"dark"` and `true`.
- **Proof.** `verify-orca shot theme-dark` and the values read back.
- **Close.** `verify-orca click --role button --name 'Close settings'`. The workspace returns in the dark theme.

## Gotchas

- `Settings` in the rail opens a menu, not the page.
- There are two `Dark` radios. The other one, in `Terminal theme mode`, changes only the terminal.
- `System` follows the desktop, so a "before" screenshot can already be dark. Read the setting instead of judging by color.
