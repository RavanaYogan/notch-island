# Notch Island: a MacBook-style notch for GNOME on Linux

[![Latest release](https://img.shields.io/github/v/release/RavanaYogan/notch-island)](https://github.com/RavanaYogan/notch-island/releases/latest)
[![GNOME Shell 46](https://img.shields.io/badge/GNOME%20Shell-46-4a86cf)](https://www.gnome.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Notch Island** is a free, open-source GNOME Shell extension that puts a MacBook-style notch, in
the spirit of the iPhone's Dynamic Island, at the top centre of your Linux desktop. It stays a small
black pill with the time, and grows into a full panel when you hover over it or when something needs
your attention: a calendar, a CPU, RAM and network monitor, notifications, a media player with synced
lyrics, clipboard history and a control centre. It runs on Ubuntu 24.04, Fedora 40 and any Linux
distribution with GNOME Shell 46, on Wayland and X11.

<p align="center">
  <img src="screenshots/home.png" width="640"
       alt="Notch Island open on the GNOME desktop: clock, date, month calendar, CPU and RAM monitor and a notification">
</p>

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

## Screenshots

| Media player | Settings |
| --- | --- |
| <img src="screenshots/media.png" width="420" alt="Notch Island media player on Linux: song cover, title, artist, playback controls and progress over a blurred backdrop"> | <img src="screenshots/settings.png" width="420" alt="Notch Island settings screen: particles and pill equaliser options with live previews"> |

The closed pill with the music equaliser beside the time:

<img src="screenshots/pill.png" alt="Notch Island closed pill on the GNOME top bar showing the time and a music equaliser">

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

## FAQ

**Does Notch Island work on Wayland?**
Yes. It works on both Wayland and X11.

**Which Linux distributions are supported?**
Any distribution running GNOME Shell 46, such as Ubuntu 24.04 LTS and Fedora 40. Other GNOME Shell
versions are not supported yet.

**Is it on extensions.gnome.org?**
No. Notch Island is installed from the GitHub releases, as shown in [Install](#install).

**Does it work on Windows or macOS?**
No. It is a GNOME Shell extension, so it needs a Linux desktop running GNOME.

**Which music players work with the media player?**
Any player that supports MPRIS, such as Spotify, Rhythmbox, VLC, and Firefox or Chrome playing
YouTube.

**Does it send any data?**
There is no tracking. The only network request is the synced lyrics lookup on
[lrclib.net](https://lrclib.net), made when the media card is open. Switch Lyrics off in the settings
to stop it.

**How do I change the colour, theme or clock format?**
Hover over the notch and click the gear. The Look tab has the accent colour and the light and dark
theme, and the General tab has the 24-hour clock switch.

## License

Free and open to everyone under the [MIT License](LICENSE). Use it, change it, share it; just keep
the credit to **RavanaYogan**.
