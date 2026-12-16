import Clutter from 'gi://Clutter';

import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import {PopupAnimation} from 'resource:///org/gnome/shell/ui/boxpointer.js';

// The GNOME Shell major version running this, for the few calls whose shape changed between 46 and 51.
export const SHELL_MAJOR = Number.parseInt(Config.PACKAGE_VERSION.split('.')[0], 10);

// St.BoxLayout's `vertical` gave way to `orientation` in 48 and is gone in 51.
export const VERTICAL = SHELL_MAJOR >= 48 ? {orientation: Clutter.Orientation.VERTICAL} : {vertical: true};

// The seat for virtual input devices: the default backend moved onto the stage's context in 51.
export function defaultSeat() {
    const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
    return backend.get_default_seat();
}

// Closes a popup menu at once: the animation flag became an options object in 51.
export function closeMenuAtOnce(menu) {
    if (SHELL_MAJOR >= 51)
        menu.close({animate: false});
    else
        menu.close(PopupAnimation.NONE);
}
