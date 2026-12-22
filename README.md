<p align="center"><img src="docs/icon.svg" width="96" height="96" alt="Notch Island icon: a black notch hanging from the top of a sea-blue tile, with ripples spreading out under it"></p>

# Notch Island for Linux: Dynamic Island and MacBook notch for your PC

**A free Dynamic Island and MacBook-style notch for Linux: a GNOME Shell extension for Ubuntu, Fedora and any GNOME 46 to 51 desktop.**

[![GitHub stars](https://img.shields.io/github/stars/RavanaYogan/notch-island?style=flat)](https://github.com/RavanaYogan/notch-island/stargazers)
[![Latest release](https://img.shields.io/github/v/release/RavanaYogan/notch-island)](https://github.com/RavanaYogan/notch-island/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/RavanaYogan/notch-island/total)](https://github.com/RavanaYogan/notch-island/releases)
[![CI](https://github.com/RavanaYogan/notch-island/actions/workflows/ci.yml/badge.svg)](https://github.com/RavanaYogan/notch-island/actions/workflows/ci.yml)
[![GNOME Shell 46 to 51](https://img.shields.io/badge/GNOME%20Shell-46%20to%2051-4a86cf)](https://www.gnome.org/)
[![Wayland and X11](https://img.shields.io/badge/Wayland%20%26%20X11-supported-2ea44f)](#faq)
[![Written in GJS](https://img.shields.io/badge/written%20in-GJS%20%28JavaScript%29-f7df1e)](https://gjs.guide/)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](#contributing)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**Notch Island** is a free, open-source GNOME Shell extension that brings a MacBook-style notch and
iPhone-style Dynamic Island to the Linux desktop. It draws its own notch, so any Linux PC or laptop gets
one, with or without a hardware notch. It sits at the top centre of your screen as a small
black pill with the time, shows **live activities** (charging, volume, brightness, Bluetooth earbuds,
downloads, a running timer) right in the pill, and grows into a full panel when you hover over it: a
calendar, a CPU, RAM, battery and network monitor, notifications, a media player with lyrics, shuffle and repeat,
a timer with stopwatch and Pomodoro, a drag-and-drop file shelf, searchable clipboard history and a
control centre. It runs on Ubuntu 24.04 and newer, Fedora 40 and newer and any Linux distribution with GNOME Shell 46 to 51, on
Wayland and X11, with no extra packages to install.

Website: **[ravanayogan.github.io/notch-island](https://ravanayogan.github.io/notch-island/)**

> **On Windows?** Get **[Notch Island for Windows](https://github.com/RavanaYogan/notch-island-windows)**, the same
> Dynamic Island-style notch rebuilt in C# and WPF for Windows 10 and 11.

<p align="center">
  <img src="screenshots/demo.webp" width="720"
       alt="Notch Island demo on GNOME: the pill in the top bar, charging and volume pop-ups, earbuds connecting with a battery ring, the home panel, media player, Pomodoro timer, settings and an update alert with a Get it button">
</p>

<p align="center">
  <img src="screenshots/home.png" width="640"
       alt="Notch Island open on the GNOME desktop: clock, date, month calendar, CPU and RAM monitor and a notification">
</p>

| Charging | Volume keys | Earbuds connected | Pomodoro running |
| --- | --- | --- | --- |
| <img src="screenshots/pill-charging.png" width="200" alt="Notch Island live activity on Linux: charging animation with battery level and percentage in the pill"> | <img src="screenshots/pill-volume.png" width="200" alt="Notch Island volume pop-up in the GNOME notch pill with a level bar"> | <img src="screenshots/pill-earbuds.png" width="200" alt="Notch Island earbuds pop-up: white earbuds, Connected above the name and a green battery ring at 82%"> | <img src="screenshots/pill-timer.png" width="200" alt="Notch Island closed pill with a Pomodoro countdown beside the time"> |

Done by Malan Amirtha Yogan

## Quick install

```sh
wget -O notch-island.zip https://github.com/RavanaYogan/notch-island/releases/latest/download/notch-island@ravanayogan.github.io.shell-extension.zip
gnome-extensions install --force notch-island.zip
```

Log out and back in (Wayland) or press Alt+F2, `r`, Enter (X11), then run
`gnome-extensions enable notch-island@ravanayogan.github.io`. More options in [Install](#install).

If Notch Island makes your desktop nicer, please **[star the repo](https://github.com/RavanaYogan/notch-island)**: it
helps other Linux users find it.

## Contents

- [Highlights](#highlights)
- [Features](#features)
- [Screenshots](#screenshots)
- [Requirements](#requirements)
- [Install](#install)
- [Update](#update)
- [Uninstall](#uninstall)
- [For developers](#for-developers)
- [FAQ](#faq)
- [License](#license)
- [More from Ravana Yogan](#more-from-ravana-yogan)

## Highlights

- **Dynamic Island for Linux**: live activities for charging, volume and brightness keys, Bluetooth
  headsets, downloads and timers, right in the closed pill.
- **Everything one hover away**: calendar, system monitor, battery time left, Bluetooth battery
  levels, notifications, media controls with lyrics, shuffle and repeat, timer, file shelf, clipboard and quick
  settings.
- **Light on your machine**: stats are sampled only while the panel is open, animations stop when
  nothing is on screen, and there is no background service, daemon or tracking.
- **Plain GJS, no build step**: native ES modules on St and Clutter, readable in an afternoon, MIT
  licensed. See [For developers](#for-developers).

## Features

- **Compact pill**: shows the time, a status dot and an unread-notification badge. A running timer,
  stopwatch or Pomodoro, or else a download in progress, shows on the left of the time.
- **Thin strip**: turn on **Thin strip** on the Look tab and the notch rests as a slim strip
  along the top edge instead of the pill; GNOME's own clock shows under it, and hovering over the strip
  opens the panel. Live activities and pop-ups still show as usual.
- **Hover panel**: big clock, date, month calendar, CPU, RAM, battery (with time left or time to
  full) and network speed, file transfers in
  progress, plus the latest notifications (click to open the app, x to dismiss, Clear for all).
- **Live activities**: the pill widens for a moment when you plug in or unplug the charger (charging
  icon, level and percentage), when you press the volume or brightness keys (in place of GNOME's
  pop-up, with a level bar), and when Bluetooth earbuds or a headset connect (name and battery). Below
  20%, 10% and 5% on battery the notch warns with the time left, and it tells you when a download
  finishes.
- **Notifications**: the bell in the notch's hover panel opens a dropdown with every notification,
  newest first. Click one to open its app, x to dismiss it, or Clear all.
- **Media player**: the music icon in the hover panel swaps the calendar, stats and notifications
  for a compact card of what is playing: the song cover or video thumbnail with title, artist and
  the equaliser, a progress bar in the cover's colour you can click to seek, previous, play/pause
  and next (they jump 10 seconds on videos without a previous or next one), shuffle and repeat
  (off, all, this song) for players that offer them, a lyrics button that lights up when the song has
  synced lyrics and, when on, shows them one line at a time above the progress bar, and the sound
  slider (click the speaker to mute), over soft particles drifting in the cover's colours. The panel narrows while the card
  shows. Click the time or the music icon to go back. With more than one player open, swipe
  sideways with two fingers on the card, or click the app icons under it, to switch between them.
  While music plays, the closed pill shows the cover at its left edge and the equaliser at its
  right, over a see-through gradient of the cover's colours. Works with any player that supports
  MPRIS (Spotify, Rhythmbox, VLC, browsers playing YouTube and more).
  Lyrics come from [lrclib.net](https://lrclib.net): when the media card opens, the song's title,
  artist and length are sent there. Nothing is sent while the notch stays closed.
- **Timer**: the alarm icon opens a timer (presets from 1 minute to 1 hour, or minus and plus a
  minute), a stopwatch and Pomodoro (25 minute focus rounds with 5 minute breaks and a 15 minute break
  after the fourth, Skip to move on). The time keeps running in the closed pill beside a small dial whose
  ring drains as the countdown runs and whose hand ticks round every second, and a sound and an alert
  mark the end.
- **File shelf**: drag files from Files, the desktop or a browser onto the notch; it opens on the
  shelf and keeps them there. Click a file to open it, or use its buttons to copy it (then paste it
  into a folder, a chat or an upload field), show it in its folder or take it off the shelf. The
  shelf icon appears in the panel while it holds files. Only the file paths are kept; nothing is
  moved or copied.
- **Clipboard**: the clipboard icon lists recent copies in Text, Links and Images tabs, with a search
  box that takes your typing as soon as it opens. Pin items to keep them, and paste any text as plain
  text straight into the app you were in.
- **Island alerts**: the notch pops open by itself for every new desktop notification, with the app
  icon, title, text and sound. Do Not Disturb and per-app notification settings are respected.
- **Control Centre**: one network tile showing the Wi-Fi network name, or Ethernet while a cable is in
  use, and Bluetooth status (click Wi-Fi or Bluetooth to turn it on or off, Ethernet opens network
  settings; Bluetooth without an adapter opens its settings). The arrow on the Wi-Fi and Bluetooth tiles (or
  a right-click on them) drops down a list of nearby Wi-Fi networks to join or leave, with GNOME's own
  password prompt for a new secured network, and of paired Bluetooth devices to connect or disconnect.
  Dark Mode, Night Light and Airplane Mode toggles, power modes (Power Saver, Balanced,
  Performance, with a pop-up in the notch whenever the mode changes), brightness and sound sliders with decrease and increase buttons (click the speaker to
  mute), Settings and Screenshot on the left, and Lock plus a Power dropdown (Power Off, Switch User,
  Restart, Log Out) on the right. Brightness shows only on screens with a backlight (laptops).
- **Customise**: the gear next to the clipboard swaps the open panel for a settings screen, the way
  the music icon swaps in the media card, with five tabs. **Look**: the accent colour (blue,
  purple, pink, orange, green, red, graphite, with a tick on the chosen one), the theme from three
  icons (system, moon for dark, sun for light), the shape (with the Thin strip switch), the closed pill size and open panel width.
  **Media**: progress bar look, music card background and the pill visualizer design. **Motion**: particles off or fine, medium or large in the cover's colours, the accent or white, and the visualizer's size and speed
  off or drawn as island bars in the cover's colours, bars, pixels or dots (picked from little pictures), small, medium or large, calm,
  normal or lively, each with a live preview. **Notifications**: how a pop-up arrives (smooth, slide, pop or bounce), what the closed notch shows for unread notifications (the number, the newest app's icon or nothing), and switches for pop-ups (off brings GNOME's own banners back), app icons and dynamic pop-ups that grow to fit the whole message. **General**: a 24-hour or 12-hour clock (GNOME's own
  clock format, so the lock screen follows), volume and brightness in the pill (off brings GNOME's pop-up back),
  AI status, a check for updates, and the version that is running at the bottom. The small undo icon beside the General tab resets
  everything except the clock format; it turns red and needs a second click within 3 seconds. Click
  the time to go back. Settings are saved in `~/.config/notch-island/settings.json`.
- **Light and dark**: the open panel follows the system style: black with grey buttons and white text
  in dark mode, white with grey buttons and black text in light mode. The closed pill and the media
  card stay black.
- **AI panel (optional, off by default)**: turn on **AI status** in settings to use it. It appears only on
  machines that run a supported AI coding agent. Sessions
  show when a local tool writes `$XDG_RUNTIME_DIR/telegram-approve-status.json`, and usage shows
  when that file or the agent's command-line tool is present. Everyone else gets the notch without
  it, and nothing extra runs in the background.

## Screenshots

| Media player | Settings |
| --- | --- |
| <img src="screenshots/media.png" width="420" alt="Notch Island media player on Linux: song cover, title, artist, equaliser, a lyric line, progress bar, shuffle, repeat and volume over a blurred backdrop"> | <img src="screenshots/settings.png" width="420" alt="Notch Island settings screen: particles and pill equaliser options with live previews"> |

| Timer and Pomodoro | File shelf |
| --- | --- |
| <img src="screenshots/timer.png" width="420" alt="Notch Island Pomodoro timer for GNOME: focus round countdown with breaks, pause, reset and skip"> | <img src="screenshots/shelf.png" width="420" alt="Notch Island file shelf: files dragged onto the notch, ready to copy, open or show in their folder"> |

The closed pill while music plays, with the cover on the left and the equaliser on the right:

<img src="screenshots/pill.png" alt="Notch Island closed pill on the GNOME top bar showing the song cover, the time and a music equaliser">

## Requirements

Any Linux distribution running **GNOME Shell 46, 47, 48, 49, 50 or 51** (for example Ubuntu 24.04 or newer, Fedora 40 or newer), on X11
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

With **Check for updates** on (General tab), Notch Island asks GitHub about once a day whether a newer release is
out and shows a short pill when there is one; the General tab also has a **Check now** button.

Press **Update** on the pill (or in the General tab) and it downloads the new release's zip, checks it against the
SHA-256 that GitHub lists for that file, and installs it with `gnome-extensions install --force`, without opening
the browser. GNOME Shell runs the new version once it starts again: on Wayland log out and back in, on X11 press
Alt+F2, type `r` and press Enter. Your settings are kept. Nothing is downloaded until you press Update, and a
download that does not match the checksum is thrown away.

Where it cannot update itself (no `gnome-extensions` command, or a release without a checksum) the button is
**Get it** and opens the release page. To update by hand, run the same commands for the way you installed it, then
restart GNOME Shell as above.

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

After restarting, check that the new version is running (for example `Version: 2.9.1 (24)`):

```sh
gnome-extensions info notch-island@ravanayogan.github.io
```

To hear about new versions, click **Watch → Custom → Releases** on the
[GitHub page](https://github.com/RavanaYogan/notch-island).

## Uninstall

```sh
gnome-extensions uninstall notch-island@ravanayogan.github.io
```

## For developers

Notch Island is a compact, readable example of a modern GNOME Shell extension: GJS ES modules, St and
Clutter widgets, D-Bus proxies and Mutter APIs, with no build step, no bundler and no GSettings schema
to compile. Clone it into your extensions folder and you are running the source.

### Built on

| Area | API |
| --- | --- |
| UI and animation | St, Clutter, `ease()` transitions, Cairo drawing for covers and the progress bar |
| Media | MPRIS over D-Bus, Gvc (PulseAudio and PipeWire) for volume, lrclib.net over libsoup 3 for lyrics |
| Battery | UPower `DisplayDevice` over the system bus |
| Bluetooth | GnomeBluetooth 3.0 (BlueZ) devices and battery levels |
| Network and power | NetworkManager (libnm), power-profiles-daemon, gsd-rfkill, gsd-power brightness |
| Transfers | `com.canonical.Unity.LauncherEntry` progress signals and a `Gio.FileMonitor` on Downloads |
| Drag and drop | Mutter's DnD signals and the `SELECTION_DND` selection, read as `text/uri-list` |
| Volume and brightness pop-ups | `InjectionManager` override of `Main.osdWindowManager.show`, restored on disable |
| Clipboard | `Meta.Selection` owner changes, St.Clipboard, a Clutter virtual keyboard for paste |
| Settings | A small JSON file in `~/.config/notch-island`, so zip and git installs need no schema |

### Project layout

| File | What it does |
| --- | --- |
| `extension.js` | The notch itself: pill, alert and activity modes, the open panel, and wiring of every source |
| `mediaPlayer.js` | MPRIS players, the media card, player switching and swipe |
| `mediaVisuals.js` | Synced lyrics lookup, drifting particles and the pill equaliser |
| `timer.js` | Timer, stopwatch and Pomodoro clock and its screen |
| `shelf.js` | File shelf screen and reading dragged files |
| `devices.js` | Battery (UPower) and Bluetooth connection watchers |
| `updates.js` | Daily check of the latest GitHub release |
| `transfers.js` | App progress signals and partial downloads |
| `clipboard.js` | Clipboard history with tabs, search, pins and plain-text paste |
| `controlCentre.js` | Network, Bluetooth, power modes, brightness, sound and session controls |
| `notifications.js`, `notificationCentre.js` | Notification feed, island alerts and the bell dropdown |
| `customise.js`, `settings.js` | Settings screen, accent colour stylesheet and the JSON settings store |
| `sources.js` | System stats from `/proc` and the optional AI status |
| `files.js` | Reading files without blocking the shell |
| `stylesheet.css` | All styling, dark and light |

### Run it from source

```sh
git clone https://github.com/RavanaYogan/notch-island.git \
    ~/.local/share/gnome-shell/extensions/notch-island@ravanayogan.github.io
gnome-extensions enable notch-island@ravanayogan.github.io
```

Try changes in a nested GNOME Shell window, without logging out of your session:

```sh
dbus-run-session -- gnome-shell --nested --wayland
```

Follow the shell log for errors from the extension:

```sh
journalctl -f -o cat /usr/bin/gnome-shell | grep -i "notch island"
```

Build a release zip the same way the releases are made:

```sh
gnome-extensions pack --force \
    --extra-source=clipboard.js --extra-source=compat.js --extra-source=progressLooks.js --extra-source=controlCentre.js --extra-source=customise.js \
    --extra-source=devices.js --extra-source=drawing.js --extra-source=files.js --extra-source=mediaPlayer.js \
    --extra-source=mediaVisuals.js --extra-source=notificationCentre.js \
    --extra-source=notifications.js --extra-source=settings.js --extra-source=shelf.js \
    --extra-source=sources.js --extra-source=timer.js --extra-source=transfers.js \
    --extra-source=icons --extra-source=LICENSE .
```

### Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Branch off `develop` and open
your pull request into `develop`; `main` only receives releases. Please test on GNOME Shell 46 and a newer version, keep the code style of the
file you touch, and describe how you checked your change. Good first areas:

- A listing on extensions.gnome.org.
- Upcoming calendar events from GNOME Online Accounts.
- Translations.

## FAQ

**Does Notch Island work on Wayland?**
Yes. It works on both Wayland and X11.

**Which Linux distributions are supported?**
Any distribution running GNOME Shell 46 to 51, such as Ubuntu 24.04 LTS and newer, and Fedora 40 to 45.

**How can I contribute or build it myself?**
See [For developers](#for-developers): the extension is plain GJS with no build step, and pull
requests go into the `develop` branch.

**Is it on extensions.gnome.org?**
No. Notch Island is installed from the GitHub releases, as shown in [Install](#install). A listing there would
need the in-place **Update** taken out, since extensions.gnome.org does not accept extensions that download and
install code; updates would then come through its own update mechanism.

**Does it work on Windows or macOS?**
This extension needs a Linux desktop running GNOME. For Windows 10 and 11 there is
[Notch Island for Windows](https://github.com/RavanaYogan/notch-island-windows), a separate app with the same idea.
There is no macOS version.

**Which music players work with the media player?**
Any player that supports MPRIS, such as Spotify, Rhythmbox, VLC, and Firefox or Chrome playing
YouTube.

**Does it send any data?**
There is no tracking. The network requests are the synced lyrics lookup on
[lrclib.net](https://lrclib.net), made when the media card is open (the song's title, artist and length
are sent there), and once a day a read of the public latest-release information on GitHub, which sends nothing
about you. Turn **Check for updates** off in the General tab to stop it. A release is downloaded only when you press
**Update**, and only from this project's own GitHub releases.

**Can I drag files back out of the shelf?**
Not yet: GNOME Shell does not let an extension start a drag into an app. Click the copy button on a
file instead and paste it where you need it.

**Where do the download progress bars come from?**
From apps that report progress to the desktop (Files when copying, Chrome and other Chromium browsers
when downloading), and from partial downloads growing in your Downloads folder (Firefox and others),
which show their size and speed.

**Is Notch Island a Dynamic Island for Linux?**
Yes. The closed pill shows live activities the way the iPhone's Dynamic Island does: charging,
volume and brightness, Bluetooth headsets, downloads and a running timer or Pomodoro.

**Does it replace GNOME's volume and brightness pop-up?**
Yes, while the notch is visible. A fullscreen app or the open panel brings GNOME's own pop-up back,
and the Volume & brightness switch in Settings, General turns the replacement off.

**How do I change the colour, theme or clock format?**
Hover over the notch and click the gear. The Look tab has the accent colour and the light and dark
theme, and the General tab has the 24-hour clock switch.

## License

Free and open to everyone under the [MIT License](LICENSE). Use it, change it, share it; just keep
the credit to **RavanaYogan**.

Like it? **[Star Notch Island](https://github.com/RavanaYogan/notch-island)** and
[follow @RavanaYogan](https://github.com/RavanaYogan) for new releases.

## No scraping or AI training

Please don't scrape this repository, mirror it onto directory or aggregator sites, or use its code, text or images to train AI models. The MIT license still applies to the code; this is a request, not a change to the license.

## More from Ravana Yogan

- [Notch Island for Windows](https://github.com/RavanaYogan/notch-island-windows) - the same notch for Windows 10 and 11
- [YOGAN-Toolz](https://github.com/RavanaYogan/yogan-toolz) - free, self-hosted PDF, image, video and audio toolkit
- [yogan-toolz-mcp](https://github.com/RavanaYogan/yogan-toolz-mcp) - 50 local file tools for any MCP client
- [AI Email Assistant](https://github.com/RavanaYogan/email-assistant-summarizer) - CrewAI agents that triage Gmail and draft replies
- [Kumbha](https://github.com/RavanaYogan/kumbha) - offline voice assistant for Windows
- [Nyabagam](https://github.com/RavanaYogan/nyabagam) - local-first diary that answers questions about your past
- Portfolio: [ravanayogan.github.io](https://ravanayogan.github.io/)
