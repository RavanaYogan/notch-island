import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {PillEqualizer} from './mediaVisuals.js';
import {ACCENT_COLORS} from './settings.js';

const DEFAULT_ACCENT = ACCENT_COLORS.blue;
// Every notch actor and popup lives under the shell's uiGroup; anchoring to its id outranks the extension's own rules.
const ACCENT_SCOPE = '#uiGroup';
const THEME_CHOICES = [
    ['system', 'System', 'computer-symbolic'],
    ['dark', 'Dark', 'weather-clear-night-symbolic'],
    ['light', 'Light', 'weather-clear-symbolic'],
];
const SIZE_CHOICES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];
const PANEL_WIDTH_CHOICES = [['compact', 'Compact'], ['standard', 'Standard'], ['wide', 'Wide']];
const SPEED_CHOICES = [['calm', 'Calm'], ['normal', 'Normal'], ['lively', 'Lively']];
const PARTICLE_AMOUNT_CHOICES = [['few', 'Few'], ['normal', 'Normal'], ['many', 'Many']];
const EQUALIZER_STYLE_CHOICES = [['bars', 'Bars'], ['pixels', 'Pixels'], ['dots', 'Dots']];
const FEATURE_SWITCHES = [
    ['lyrics', 'Lyrics', 'Looks songs up on lrclib.net'],
    ['alerts', 'Notification pop-ups', 'Off: GNOME banners return'],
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
    const titleRow = new St.BoxLayout({style_class: 'notch-custom-section-header'});
    titleRow.add_child(new St.Label({style_class: 'notch-cc-section-title', text: title, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
    section.add_child(titleRow);
    return {section, titleRow};
}

function captionOf(text) {
    return new St.Label({style_class: 'notch-custom-caption', text});
}

// The settings screen: opened by the gear, it fills the open notch the way the media card does.
export const CustomiseView = GObject.registerClass(
class CustomiseView extends St.BoxLayout {
    _init(settings) {
        super._init({style_class: 'notch-custom', x_expand: true});
        this._settings = settings;
        this._syncers = [];

        const lookColumn = new St.BoxLayout({style_class: 'notch-custom-column', vertical: true, x_expand: true});
        lookColumn.add_child(this._buildAppearance());
        lookColumn.add_child(this._buildFeatures());
        const motionColumn = new St.BoxLayout({style_class: 'notch-custom-column', vertical: true, x_expand: true});
        motionColumn.add_child(this._buildParticles());
        motionColumn.add_child(this._buildEqualizer());
        const resetButton = new St.Button({style_class: 'notch-text-button notch-custom-reset', label: 'Reset to defaults', x_align: Clutter.ActorAlign.END, can_focus: true});
        resetButton.connect('clicked', () => this._settings.reset());
        motionColumn.add_child(resetButton);
        this.add_child(lookColumn);
        this.add_child(motionColumn);
        // Both columns share the width evenly, whatever their contents ask for.
        this.layout_manager.homogeneous = true;

        this._settings.connectObject('changed', () => this._syncAll(), this);
        this._syncAll();
        this.connect('destroy', () => this._settings.disconnectObject(this));
    }

    _buildAppearance() {
        const {section} = sectionOf('APPEARANCE');
        section.add_child(captionOf('Accent colour'));
        const swatches = new St.BoxLayout({style_class: 'notch-custom-swatches'});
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
            swatches.add_child(swatch);
        }
        section.add_child(swatches);
        section.add_child(captionOf('Theme'));
        section.add_child(this._choiceRowOf('panelStyle', THEME_CHOICES));
        section.add_child(captionOf('Closed pill'));
        section.add_child(this._choiceRowOf('pillSize', SIZE_CHOICES));
        section.add_child(captionOf('Open panel'));
        section.add_child(this._choiceRowOf('panelWidth', PANEL_WIDTH_CHOICES));
        return section;
    }

    _buildFeatures() {
        const {section} = sectionOf('FEATURES');
        for (const [key, title, hint] of FEATURE_SWITCHES) {
            const texts = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            texts.add_child(new St.Label({style_class: 'notch-cc-tile-title', text: title}));
            texts.add_child(new St.Label({style_class: 'notch-cc-tile-subtitle', text: hint}));
            const content = new St.BoxLayout({style_class: 'notch-custom-switch-content', x_expand: true});
            content.add_child(texts);
            content.add_child(this._switchOf(key));
            const row = new St.Button({style_class: 'notch-custom-switch-row', accessible_name: title, can_focus: true, x_expand: true, child: content});
            row.connect('clicked', () => this._settings.set(key, !this._settings.get(key)));
            section.add_child(row);
        }
        return section;
    }

    _buildParticles() {
        const {section, titleRow} = sectionOf('PARTICLES');
        titleRow.add_child(this._headerSwitchOf('particles', 'Particles'));
        section.add_child(captionOf('Amount'));
        section.add_child(this._choiceRowOf('particleAmount', PARTICLE_AMOUNT_CHOICES));
        section.add_child(captionOf('Speed'));
        section.add_child(this._choiceRowOf('particleSpeed', SPEED_CHOICES));
        return section;
    }

    // A live equaliser beside the title shows the chosen design, size and speed.
    _buildEqualizer() {
        const {section, titleRow} = sectionOf('PILL EQUALISER');
        const preview = new PillEqualizer();
        preview.add_style_class_name('notch-custom-preview');
        preview.setPlaying(true);
        titleRow.add_child(preview);
        this._syncers.push(() => preview.setLook(this._equalizerLook()));
        titleRow.add_child(this._headerSwitchOf('equalizer', 'Pill equaliser'));
        section.add_child(captionOf('Design'));
        section.add_child(this._choiceRowOf('equalizerStyle', EQUALIZER_STYLE_CHOICES));
        section.add_child(captionOf('Size'));
        section.add_child(this._choiceRowOf('equalizerSize', SIZE_CHOICES));
        section.add_child(captionOf('Speed'));
        section.add_child(this._choiceRowOf('equalizerSpeed', SPEED_CHOICES));
        return section;
    }

    _equalizerLook() {
        return {
            style: this._settings.get('equalizerStyle'),
            size: this._settings.get('equalizerSize'),
            speed: this._settings.get('equalizerSpeed'),
        };
    }

    _switchOf(key) {
        const toggle = switchOf();
        this._syncers.push(() => toggle.setState(this._settings.get(key)));
        return toggle.track;
    }

    _headerSwitchOf(key, title) {
        const button = new St.Button({style_class: 'notch-custom-header-switch', accessible_name: title, can_focus: true, child: this._switchOf(key)});
        button.connect('clicked', () => this._settings.set(key, !this._settings.get(key)));
        return button;
    }

    // Choices may carry an icon, such as the sun and moon of the theme row.
    _choiceRowOf(key, choices) {
        const row = new St.BoxLayout({style_class: 'notch-cc-modes'});
        row.layout_manager.homogeneous = true;
        for (const [value, label, iconName] of choices) {
            const button = new St.Button({style_class: 'notch-cc-mode notch-custom-choice', accessible_name: label, can_focus: true, x_expand: true});
            if (iconName) {
                const content = new St.BoxLayout({style_class: 'notch-custom-choice-content', x_align: Clutter.ActorAlign.CENTER});
                content.add_child(new St.Icon({icon_name: iconName, icon_size: 14, y_align: Clutter.ActorAlign.CENTER}));
                content.add_child(new St.Label({style_class: 'notch-custom-choice-label', text: label, y_align: Clutter.ActorAlign.CENTER}));
                button.child = content;
            } else {
                button.label = label;
            }
            button.connect('clicked', () => this._settings.set(key, value));
            this._syncers.push(() => {
                button.checked = this._settings.get(key) === value;
            });
            row.add_child(button);
        }
        return row;
    }

    _syncAll() {
        for (const sync of this._syncers)
            sync();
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
