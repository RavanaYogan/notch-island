import GLib from 'gi://GLib';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

// The extensions.gnome.org build ships this file in place of the root updates.js. That site updates extensions
// itself and does not accept code that downloads or installs code, so nothing here touches the network or the disk.
// The interface matches the real UpdateChecker, so extension.js and customise.js load it unchanged.

// GNOME Shell loads an updated extension when it starts again: on X11 it can restart in place, on Wayland only a new
// login starts it.
export function finishUpdateText() {
    return GLib.getenv('XDG_SESSION_TYPE') === 'x11'
        ? 'Press Alt+F2, type r and press Enter to finish'
        : 'Log out and back in to finish';
}

export class UpdateChecker extends Signals.EventEmitter {
    constructor(settings, currentVersion) {
        super();
        this.currentVersion = currentVersion;
        this.state = 'current';
        this.latest = null;
        this.canInstall = false;
        this.enabled = false;
    }

    openReleasePage() {}

    async install() {
        return false;
    }

    async check() {}

    destroy() {}
}
