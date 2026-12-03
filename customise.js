import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {ACCENT_COLORS} from './settings.js';

const DEFAULT_ACCENT = ACCENT_COLORS.blue;
// Every notch actor and popup lives under the shell's uiGroup; anchoring to its id outranks the extension's own rules.
const ACCENT_SCOPE = '#uiGroup';
const PANEL_STYLE_CHOICES = [['system', 'System'], ['dark', 'Dark'], ['light', 'Light']];
const PILL_SIZE_CHOICES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];
const PANEL_WIDTH_CHOICES = [['compact', 'Compact'], ['standard', 'Standard'], ['wide', 'Wide']];
const FEATURE_SWITCHES = [
    ['lyrics', 'Lyrics', 'Looks songs up on lrclib.net'],
    ['particles', 'Particles', 'Drifting dots behind the media card'],
    ['equalizer', 'Pill equaliser', 'Bars beside the time while music plays'],
    ['alerts', 'Notification pop-ups', "Off: GNOME's own banners come back"],
    ['aiStatus', 'AI status', 'AI sessions, usage and alerts'],
];

function titleOf(name) {
    return name.charAt(0).toUpperCase() + name.slice(1);
}

// A small on/off switch drawn with CSS, so it follows the accent colour instead of the theme's images.
function switchOf() {
    const knob = new St.Widget({style_class: 'notch-custom-switch-knob', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    const track = new St.Widget({style_class: 'notch-custom-switch', layout_manager: new Clutter.BinLayout(), y_align: Clutter.ActorAlign.CENTER});
    track.add_child(knob);
    const setState = isOn => {
        if (isOn)
            track.add_style_pseudo_class('checked');
        else
            track.remove_style_pseudo_class('checked');
        knob.x_align = isOn ? Clutter.ActorAlign.END : Clutter.ActorAlign.START;
    };
    return {track, setState};
}

function sectionOf(title) {
    const section = new St.BoxLayout({style_class: 'notch-cc-section', vertical: true});
    section.add_child(new St.Label({style_class: 'notch-cc-section-title', text: title}));
    return section;
}

// The gear in the notch header: a dropdown to customise colour, style, size and which features run.
export const NotchCustomise = GObject.registerClass(
class NotchCustomise extends PanelMenu.Button {
    _init(settings, iconPath) {
        super._init(1.0, 'Customise');
        this._settings = settings;
        this._syncers = [];
        this.add_child(new St.Icon({style_class: 'notch-cc-button-icon', gicon: Gio.icon_new_for_string(iconPath), icon_size: 16}));
        this.menu.actor.add_style_class_name('notch-cc-menu');
        this.menu.setSourceAlignment(1.0);

        const content = new St.BoxLayout({style_class: 'notch-cc', vertical: true});
        content.add_child(this._buildAccent());
        const styleSection = sectionOf('Panel style');
        styleSection.add_child(this._choiceRowOf('panelStyle', PANEL_STYLE_CHOICES));
        content.add_child(styleSection);
        const sizeSection = sectionOf('Size');
        sizeSection.add_child(new St.Label({style_class: 'notch-custom-caption', text: 'Closed pill'}));
        sizeSection.add_child(this._choiceRowOf('pillSize', PILL_SIZE_CHOICES));
        sizeSection.add_child(new St.Label({style_class: 'notch-custom-caption', text: 'Open panel'}));
        sizeSection.add_child(this._choiceRowOf('panelWidth', PANEL_WIDTH_CHOICES));
        content.add_child(sizeSection);
        content.add_child(this._buildFeatures());
        this.menu.box.add_child(content);

        this._settings.connectObject('changed', () => this._syncAll(), this);
        this._syncAll();
    }

    _buildAccent() {
        const section = sectionOf('Accent colour');
        const row = new St.BoxLayout({style_class: 'notch-custom-swatches'});
        for (const [name, color] of Object.entries(ACCENT_COLORS)) {
            const swatch = new St.Button({
                style_class: 'notch-custom-swatch',
                style: `background-color: ${color};`,
                accessible_name: titleOf(name),
                can_focus: true,
            });
            swatch.connect('clicked', () => this._settings.set('accent', name));
            this._syncers.push(() => {
                swatch.checked = this._settings.get('accent') === name;
            });
            row.add_child(swatch);
        }
        section.add_child(row);
        return section;
    }

    _choiceRowOf(key, choices) {
        const row = new St.BoxLayout({style_class: 'notch-cc-modes'});
        row.layout_manager.homogeneous = true;
        for (const [value, label] of choices) {
            const button = new St.Button({style_class: 'notch-cc-mode notch-custom-choice', label, can_focus: true, x_expand: true});
            button.connect('clicked', () => this._settings.set(key, value));
            this._syncers.push(() => {
                button.checked = this._settings.get(key) === value;
            });
            row.add_child(button);
        }
        return row;
    }

    _buildFeatures() {
        const section = sectionOf('Features');
        for (const [key, title, hint] of FEATURE_SWITCHES) {
            const texts = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            texts.add_child(new St.Label({style_class: 'notch-cc-tile-title', text: title}));
            texts.add_child(new St.Label({style_class: 'notch-cc-tile-subtitle', text: hint}));
            const toggle = switchOf();
            const content = new St.BoxLayout({style_class: 'notch-custom-switch-content', x_expand: true});
            content.add_child(texts);
            content.add_child(toggle.track);
            const row = new St.Button({style_class: 'notch-custom-switch-row', accessible_name: title, can_focus: true, x_expand: true, child: content});
            row.connect('clicked', () => this._settings.set(key, !this._settings.get(key)));
            this._syncers.push(() => toggle.setState(this._settings.get(key)));
            section.add_child(row);
        }
        return section;
    }

    _syncAll() {
        for (const sync of this._syncers)
            sync();
    }

    _onDestroy() {
        this._settings.disconnectObject(this);
        this._syncers = [];
        super._onDestroy();
    }
});

// Recolours every accent-coloured rule of the extension's stylesheet with an extra stylesheet of the chosen colour.
export class AccentStyle {
    constructor(settings, stylesheetPath) {
        this._settings = settings;
        this._accentRules = this._accentRulesOf(stylesheetPath);
        this._file = null;
        // GNOME carries extra stylesheets over when it reloads its theme, so loading once per colour is enough.
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._settings.connectObject('changed', (_settings, key) => {
            if (key === 'accent')
                this._apply();
        }, this);
        this._apply();
    }

    // Keeps only the declarations that use the default accent, so the override changes nothing else.
    _accentRulesOf(stylesheetPath) {
        const [, contents] = GLib.file_get_contents(stylesheetPath);
        const stylesheet = new TextDecoder().decode(contents).replace(/\/\*[\s\S]*?\*\//g, '');
        const rules = [];
        for (const block of stylesheet.split('}')) {
            const [selector, body] = block.split('{');
            const declarations = (body ?? '').split(';').filter(declaration => declaration.includes(DEFAULT_ACCENT));
            if (declarations.length > 0) {
                const scopedSelector = selector.split(',').map(part => `${ACCENT_SCOPE} ${part.trim()}`).join(',\n');
                rules.push({selector: scopedSelector, declarations: declarations.map(declaration => declaration.trim())});
            }
        }
        return rules;
    }

    _apply() {
        this._unload();
        const accent = ACCENT_COLORS[this._settings.get('accent')];
        if (accent === DEFAULT_ACCENT)
            return;
        const css = this._accentRules.map(({selector, declarations}) =>
            `${selector} {\n${declarations.map(declaration => `    ${declaration.replaceAll(DEFAULT_ACCENT, accent)};`).join('\n')}\n}`).join('\n\n');
        const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), `notch-island-accent-${this._settings.get('accent')}.css`]);
        try {
            GLib.file_set_contents(path, `${css}\n`);
            this._file = Gio.File.new_for_path(path);
            this._themeContext.get_theme().load_stylesheet(this._file);
        } catch (accentError) {
            console.warn(`Notch Island: applying the accent colour failed: ${accentError.message}`);
            this._file = null;
        }
    }

    _unload() {
        if (!this._file)
            return;
        this._themeContext.get_theme().unload_stylesheet(this._file);
        try {
            this._file.delete(null);
        } catch (deleteError) {
            if (!deleteError.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                console.warn(`Notch Island: removing ${this._file.get_path()} failed: ${deleteError.message}`);
        }
        this._file = null;
    }

    destroy() {
        this._settings.disconnectObject(this);
        this._unload();
    }
}
