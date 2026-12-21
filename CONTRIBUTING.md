# Contributing to Notch Island

Thanks for helping. Notch Island is a plain GJS GNOME Shell extension with no build step, so you can edit a file,
restart the shell and see the result.

## Before you start

- Search the [open issues](https://github.com/RavanaYogan/notch-island/issues) first.
- For anything bigger than a small fix, open an issue or a
  [Discussion](https://github.com/RavanaYogan/notch-island/discussions) before writing code, so we agree on the idea.
- Issues labelled [good first issue](https://github.com/RavanaYogan/notch-island/labels/good%20first%20issue) are a
  good place to start.

## Set up

```sh
git clone https://github.com/RavanaYogan/notch-island.git
cd notch-island
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/notch-island@ravanayogan.github.io
```

Restart GNOME Shell (X11: Alt+F2, type `r`, Enter; Wayland: log out and back in) and enable the extension:

```sh
gnome-extensions enable notch-island@ravanayogan.github.io
```

To test without logging out, you can run a nested shell. The flag depends on your GNOME version: `--nested` up to
GNOME 48, `--devkit` from GNOME 49 (needs `mutter-devkit`).

```sh
dbus-run-session -- gnome-shell --nested --wayland
```

Read the shell log while you work:

```sh
journalctl -f -o cat /usr/bin/gnome-shell
```

## Branches and pull requests

- Branch off `develop` and open your pull request into `develop`. `main` only receives releases.
- Use a short prefix: `feature/`, `fix/`, `docs/` or `chore/`.
- Keep one change per pull request.
- Fill in the pull request template: what changed, why, and how you checked it.

## Code style

- Match the style of the file you touch: 4-space indent, single quotes, semicolons.
- Keep the extension free of build tooling and runtime dependencies.
- Clean up everything you create in `disable()`: signals, timeouts, actors and file monitors. The shell must be
  left as it was found.
- Do not add network calls without discussing it first. Today only the lyrics lookup leaves the PC.
- Keep GNOME Shell 46 working while supporting newer versions: go through `compat.js` for API differences.

## Checks

CI runs on every pull request and must pass. You can run the same checks locally:

```sh
jq -e . metadata.json
for file in $(git ls-files '*.js'); do cp "$file" /tmp/check.mjs && node --check /tmp/check.mjs; done
```

CI also checks that local imports exist, that icons are valid SVG, and that the extension zip builds.

Please test on GNOME Shell 46 and on a newer version when you can, on both Wayland and X11 if your change touches
input, focus or window handling, and say what you tested in the pull request.

## Reporting bugs

Use the bug report form. Include your distribution, GNOME Shell version, session type (Wayland or X11), the
Notch Island version (from `gnome-extensions info notch-island@ravanayogan.github.io`) and any lines from the shell log.

## Licence

By contributing you agree that your work is released under the [MIT License](LICENSE).
