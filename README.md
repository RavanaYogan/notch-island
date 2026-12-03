# Notch Island

Minimal notch made for Linux.

A black MacBook-style notch that sits at the top centre of your screen. It stays small and out of
the way, and grows into a full panel when you hover over it or when something needs your attention.

Done by Malan Amirtha Yogan

## Features

- **Compact pill**: shows the time, a status dot and an unread-notification badge.
- **Hover panel**: big clock, date, month calendar, CPU, RAM and network speed, plus the latest
  notifications (click to open the app, x to dismiss, Clear for all).
- **Notifications**: the bell in the notch's hover panel opens a dropdown with every notification,
  newest first. Click one to open its app, x to dismiss it, or Clear all.
- **Media player**: the music icon in the hover panel swaps the calendar, stats and notifications
  for what is playing: the song cover or full video thumbnail, title, artist, previous, play/pause
  and next (they jump 10 seconds on videos without a previous or next one), a progress bar you can
  click to seek, and the sound slider (click the speaker to mute), over soft particles drifting in
  the cover's colours. When synced lyrics exist, three lines run along with the song between the
  cover and the controls, with the title and artist below the cover. Click the time or the music
  icon to go back. While music plays, the closed pill shows a small equaliser beside the time. Works
  with any player that supports MPRIS (Spotify, Rhythmbox, VLC, browsers playing YouTube and more).
  Lyrics come from [lrclib.net](https://lrclib.net): when the media card opens, the song's title,
  artist and length are sent there. Nothing is sent while the notch stays closed.
- **Island alerts**: the notch pops open by itself for every new desktop notification, with the app
  icon, title, text and sound. Do Not Disturb and per-app notification settings are respected.
- **Control Centre**: Wi-Fi, Ethernet and Bluetooth status (click Wi-Fi or Bluetooth to turn it on or
  off; tiles for hardware the machine lacks are hidden, and Bluetooth without an adapter opens its
  settings), Dark Mode, Night Light and Airplane Mode toggles, power modes (Power Saver, Balanced,
  Performance), brightness and sound sliders with decrease and increase buttons (click the speaker to
  mute), Settings and Screenshot on the left, and Lock plus a Power dropdown (Power Off, Switch User,
  Restart, Log Out) on the right. Brightness shows only on screens with a backlight (laptops).
- **Customise**: the gear next to the clipboard swaps the open panel for a settings screen, the way
  the music icon swaps in the media card, with three tabs. **Look**: the accent colour (blue,
  purple, pink, orange, green, red, graphite, with a tick on the chosen one), the theme from three
  icons (system, moon for dark, sun for light), the closed pill size and open panel width.
  **Media**: particles off or few, normal or many and calm, normal or lively, and the pill equaliser
  off or drawn as bars, pixels or dots (picked from little pictures), small, medium or large, calm,
  normal or lively, each with a live preview. **General**: a 24-hour or 12-hour clock (GNOME's own
  clock format, so the lock screen follows) and switches for notification pop-ups (off brings
  GNOME's own banners back), lyrics and AI status. The small undo icon beside the gear resets
  everything except the clock format; it turns red and needs a second click within 3 seconds. Click
  the time to go back. Settings are saved in `~/.config/notch-island/settings.json`.
- **Light and dark**: the open panel follows the system style: black with grey buttons and white text
  in dark mode, white with grey buttons and black text in light mode. The closed pill and the media
  card stay black.
- **AI panel (optional)**: appears only on machines that run a supported AI coding agent. Sessions
  show when a local tool writes `$XDG_RUNTIME_DIR/telegram-approve-status.json`, and usage shows
  when that file or the agent's command-line tool is present. Everyone else gets the notch without
  it, and nothing extra runs in the background.

## Requirements

Any Linux distribution running **GNOME Shell 46** (for example Ubuntu 24.04 or Fedora 40), on X11
or Wayland.

## Install

### Download

```sh
wget -O notch-island.zip https://github.com/RavanaYogan/notch-island/releases/latest/download/notch-island@ravanayogan.github.io.shell-extension.zip
gnome-extensions install --force notch-island.zip
```

You can also download the zip by hand from the
[Releases page](https://github.com/RavanaYogan/notch-island/releases).

Restart GNOME Shell (X11: Alt+F2, type `r`, Enter; Wayland: log out and back in), then enable it:

```sh
gnome-extensions enable notch-island@ravanayogan.github.io
```

### From source

```sh
git clone https://github.com/RavanaYogan/notch-island.git \
    ~/.local/share/gnome-shell/extensions/notch-island@ravanayogan.github.io
```

Then restart GNOME Shell and enable it as above.

## Update

Notch Island does not update itself. To get the newest version, run the same commands for the way you
installed it, then restart GNOME Shell (X11: Alt+F2, type `r`, Enter; Wayland: log out and back in).
Your settings are kept.

### Downloaded zip

The `latest` link always points to the newest release. Keep the `-O`: without it, `wget` saves the
new download as `.zip.1` next to an older zip, and the old version gets installed again.

```sh
wget -O notch-island.zip https://github.com/RavanaYogan/notch-island/releases/latest/download/notch-island@ravanayogan.github.io.shell-extension.zip
gnome-extensions install --force notch-island.zip
```

### From source

```sh
git -C ~/.local/share/gnome-shell/extensions/notch-island@ravanayogan.github.io pull
```

After restarting, check that the new version is running (for example `Version: 1.5 (10)`):

```sh
gnome-extensions info notch-island@ravanayogan.github.io
```

To hear about new versions, click **Watch → Custom → Releases** on the
[GitHub page](https://github.com/RavanaYogan/notch-island).

## Uninstall

```sh
gnome-extensions uninstall notch-island@ravanayogan.github.io
```

## License

Free and open to everyone under the [MIT License](LICENSE). Use it, change it, share it; just keep
the credit to **RavanaYogan**.
