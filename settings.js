import GLib from 'gi://GLib';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

export const ACCENT_COLORS = Object.freeze({
    blue: '#0a84ff',
    purple: '#bf5af2',
    pink: '#ff375f',
    orange: '#ff9f0a',
    green: '#30d158',
    red: '#ff453a',
    graphite: '#8e8e93',
});
export const PILL_WIDTHS = Object.freeze({small: 170, medium: 190, large: 230});
export const PANEL_WIDTHS = Object.freeze({compact: 600, standard: 640, wide: 720});
const PANEL_STYLES = ['system', 'dark', 'light'];
const SETTING_DEFAULTS = Object.freeze({
    accent: 'blue',
    panelStyle: 'system',
    pillSize: 'medium',
    panelWidth: 'standard',
    lyrics: true,
    particles: true,
    equalizer: true,
    alerts: true,
    aiStatus: true,
});
const ALLOWED_VALUES = Object.freeze({
    accent: Object.keys(ACCENT_COLORS),
    panelStyle: PANEL_STYLES,
    pillSize: Object.keys(PILL_WIDTHS),
    panelWidth: Object.keys(PANEL_WIDTHS),
});

function isValid(key, value) {
    if (!(key in SETTING_DEFAULTS) || typeof value !== typeof SETTING_DEFAULTS[key])
        return false;
    return !ALLOWED_VALUES[key] || ALLOWED_VALUES[key].includes(value);
}

// The notch's own settings in a small JSON file, so zip and git installs work without a schema to compile.
export class NotchSettings extends Signals.EventEmitter {
    constructor() {
        super();
        this._directory = GLib.build_filenamev([GLib.get_user_config_dir(), 'notch-island']);
        this._path = GLib.build_filenamev([this._directory, 'settings.json']);
        this._values = {...SETTING_DEFAULTS, ...this._read()};
    }

    get(key) {
        return this._values[key];
    }

    set(key, value) {
        if (!isValid(key, value) || this._values[key] === value)
            return;
        this._values[key] = value;
        this._write();
        this.emit('changed', key);
    }

    // Unknown keys and invalid values in the file are ignored, so a hand-edited file cannot break the notch.
    _read() {
        try {
            const [, contents] = GLib.file_get_contents(this._path);
            const stored = JSON.parse(new TextDecoder().decode(contents));
            return Object.fromEntries(Object.entries(stored).filter(([key, value]) => isValid(key, value)));
        } catch (readError) {
            if (!readError.matches?.(GLib.FileError, GLib.FileError.NOENT))
                console.warn(`Notch Island: reading ${this._path} failed: ${readError.message}`);
            return {};
        }
    }

    _write() {
        try {
            GLib.mkdir_with_parents(this._directory, 0o755);
            GLib.file_set_contents(this._path, `${JSON.stringify(this._values, null, 2)}\n`);
        } catch (writeError) {
            console.warn(`Notch Island: saving ${this._path} failed: ${writeError.message}`);
        }
    }
}
