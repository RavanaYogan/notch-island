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
  for what is playing: song cover or video thumbnail, title, artist, previous, play/pause and next
  (they jump 10 seconds on videos without a previous or next one), a progress bar you can click to
  seek, and the sound slider. Click the time or the music icon to go back. Works
  with any player that supports MPRIS (Spotify, Rhythmbox, VLC, browsers playing YouTube and more).
- **Island alerts**: the notch pops open by itself for every new desktop notification, with the app
  icon, title, text and sound. Do Not Disturb and per-app notification settings are respected.
- **Control Centre**: an icon next to the bell in the notch's hover panel opens a panel
  with Wi-Fi and Ethernet status (click Wi-Fi to turn it on or off, Ethernet opens network
  settings), Dark Mode, Night Light and Do Not Disturb toggles, brightness and sound sliders with
  decrease and increase buttons (click the speaker to mute), and Settings, Screenshot, Lock,
  Suspend, Log Out and Power Off buttons. Brightness shows only on screens with a backlight (laptops).
- **Clipboard**: a clipboard icon in the notch's hover panel keeps your last 20 copies, split into
  Text, Links and Images tabs. Click an item to copy it again, pin it to keep it, or delete it;
  Clear removes everything that is not pinned. History stays in memory only and is gone after
  logout, and copies that password managers mark as secret are never saved.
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
wget https://github.com/RavanaYogan/notch-island/releases/latest/download/notch-island@ravanayogan.github.io.shell-extension.zip
gnome-extensions install --force notch-island@ravanayogan.github.io.shell-extension.zip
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

## Uninstall

```sh
gnome-extensions uninstall notch-island@ravanayogan.github.io
```

## License

Free and open to everyone under the [MIT License](LICENSE). Use it, change it, share it; just keep
the credit to **RavanaYogan**.
