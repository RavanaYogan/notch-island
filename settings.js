import GLib from 'gi://GLib';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

import {isMissingFile, readText} from './files.js';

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
export const PARTICLE_COUNT = 18;
// Dot sizes in pixels: the smallest and the range added on top, by the dot's place in the field.
export const PARTICLE_SIZES = Object.freeze({small: {base: 2, spread: 2}, medium: {base: 3, spread: 3}, large: {base: 5, spread: 4}});
// A speed scales animation durations: calm motion takes longer, lively motion less.
export const MOTION_SPEEDS = Object.freeze({calm: 1.6, normal: 1, lively: 0.6});
// Bar width and height, gap between columns, and pixel size for the pixel design, all in pixels.
export const EQUALIZER_SIZES = Object.freeze({
    small: {width: 2, height: 10, gap: 2, pixel: 2},
    medium: {width: 3, height: 13, gap: 2, pixel: 3},
    large: {width: 4, height: 17, gap: 3, pixel: 4},
});
const PANEL_STYLES = ['system', 'dark', 'light'];
const SHAPES = ['island', 'notch'];
const PROGRESS_STYLES = ['wave', 'pixels', 'comet', 'shape', 'simple', 'hearts'];
const MEDIA_BACKDROPS = ['cover', 'plain'];
const EQUALIZER_STYLES = ['island', 'bars', 'pixels', 'dots'];
const PARTICLE_COLORS = ['cover', 'accent', 'white'];
const ALERT_ANIMATIONS = ['smooth', 'slide', 'pop', 'bounce'];
const CLOSED_BADGES = ['number', 'icon', 'off'];
const SETTING_DEFAULTS = Object.freeze({
    accent: 'blue',
    panelStyle: 'system',
    shape: 'notch',
    progressStyle: 'wave',
    mediaBackdrop: 'cover',
    pillSize: 'medium',
    panelWidth: 'standard',
    lyrics: false,
    particles: true,
    particleSize: 'medium',
    particleColor: 'cover',
    equalizer: true,
    equalizerStyle: 'island',
    equalizerSize: 'medium',
    equalizerSpeed: 'normal',
    alerts: true,
    alertAnimation: 'smooth',
    alertIcons: true,
    alertDynamic: false,
    closedBadge: 'number',
    // The resting notch is a thin strip along the top edge that opens on hover, as on the Windows version.
    slimStrip: false,
    osd: true,
    // Off until the user turns it on: reading usage runs the AI agent's command-line tool.
    aiStatus: false,
    checkUpdates: true,
    updateCheckedAt: 0,
});
const ALLOWED_VALUES = Object.freeze({
    accent: Object.keys(ACCENT_COLORS),
    panelStyle: PANEL_STYLES,
    shape: SHAPES,
    progressStyle: PROGRESS_STYLES,
    mediaBackdrop: MEDIA_BACKDROPS,
    pillSize: Object.keys(PILL_WIDTHS),
    panelWidth: Object.keys(PANEL_WIDTHS),
    particleSize: Object.keys(PARTICLE_SIZES),
    particleColor: PARTICLE_COLORS,
    alertAnimation: ALERT_ANIMATIONS,
    closedBadge: CLOSED_BADGES,
    equalizerStyle: EQUALIZER_STYLES,
    equalizerSize: Object.keys(EQUALIZER_SIZES),
    equalizerSpeed: Object.keys(MOTION_SPEEDS),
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
        this._values = {...SETTING_DEFAULTS};
    }

    // Has to finish before anything reads or changes a setting.
    async load() {
        this._values = {...SETTING_DEFAULTS, ...await this._read()};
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

    reset() {
        const changedKeys = Object.keys(SETTING_DEFAULTS).filter(key => this._values[key] !== SETTING_DEFAULTS[key]);
        if (changedKeys.length === 0)
            return;
        this._values = {...SETTING_DEFAULTS};
        this._write();
        for (const key of changedKeys)
            this.emit('changed', key);
    }

    // Unknown keys and invalid values in the file are ignored, so a hand-edited file cannot break the notch.
    async _read() {
        try {
            const stored = JSON.parse(await readText(this._path));
            return Object.fromEntries(Object.entries(stored).filter(([key, value]) => isValid(key, value)));
        } catch (readError) {
            if (!isMissingFile(readError))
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
