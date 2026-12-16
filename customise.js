import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {VERTICAL} from './compat.js';
import {ParticleField, PillEqualizer} from './mediaVisuals.js';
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
const EQUALIZER_STYLE_CHOICES = [['island', 'Island'], ['bars', 'Bars'], ['pixels', 'Pixels'], ['dots', 'Dots']];
const CLOCK_FORMAT_KEY = 'clock-format';
const TABS = [['look', 'Look'], ['media', 'Media'], ['general', 'General']];
const CHECK_ICON = 'object-select-symbolic';
const RESET_ICON = 'edit-undo-symbolic';
const RESET_CONFIRM_ICON = 'object-select-symbolic';
const RESET_CONFIRM_SECONDS = 3;
const PARTICLE_PREVIEW_WIDTH = 90;
const PARTICLE_PREVIEW_HEIGHT = 22;
const GLYPH_LEVELS = [0.55, 1, 0.75, 0.4];
const ISLAND_GLYPH_LEVELS = [0.4, 0.8, 1, 0.6, 0.85, 0.45];
const ISLAND_GLYPH_MARK_SIZE = 2;
const GLYPH_HEIGHT = 14;
const GLYPH_MARK_SIZE = 3;
const GLYPH_DOT_SIZE = 4;
const GLYPH_PIXEL_ROWS = 4;
const GLYPH_DIM_OPACITY = 70;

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
    const section = new St.BoxLayout({style_class: 'notch-cc-section', ...VERTICAL, x_expand: true});
    const titleRow = new St.BoxLayout({style_class: 'notch-custom-section-header'});
    titleRow.add_child(new St.Label({style_class: 'notch-cc-section-title', text: title, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
    section.add_child(titleRow);
    return {section, titleRow};
}

function captionOf(text) {
    return new St.Label({style_class: 'notch-custom-caption', text});
}

// Two cards side by side, sharing the width evenly whatever their contents ask for.
function pageOf(...cards) {
    const page = new St.BoxLayout({style_class: 'notch-custom-page', x_expand: true});
    page.layout_manager.homogeneous = true;
    for (const card of cards)
        page.add_child(card);
    return page;
}

// A still picture of an equaliser design for its choice button: island bars, bars, lit pixels or dots at set levels.
function equalizerGlyphOf(style) {
    const glyph = new St.BoxLayout({style_class: 'notch-custom-glyph', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
    if (style === 'island') {
        for (const level of ISLAND_GLYPH_LEVELS) {
            glyph.add_child(new St.Widget({
                style_class: 'notch-custom-glyph-mark notch-custom-glyph-dot',
                width: ISLAND_GLYPH_MARK_SIZE,
                height: Math.round(GLYPH_HEIGHT * level),
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        return glyph;
    }
    for (const level of GLYPH_LEVELS) {
        if (style === 'bars') {
            glyph.add_child(new St.Widget({
                style_class: 'notch-custom-glyph-mark',
                width: GLYPH_MARK_SIZE,
                height: Math.round(GLYPH_HEIGHT * level),
                y_align: Clutter.ActorAlign.END,
            }));
        } else if (style === 'pixels') {
            const column = new St.BoxLayout({...VERTICAL, style_class: 'notch-custom-glyph-pixels', y_align: Clutter.ActorAlign.END});
            const litRows = Math.round(level * GLYPH_PIXEL_ROWS);
            for (let row = GLYPH_PIXEL_ROWS - 1; row >= 0; row--) {
                column.add_child(new St.Widget({
                    style_class: 'notch-custom-glyph-mark',
                    width: GLYPH_MARK_SIZE,
                    height: GLYPH_MARK_SIZE,
                    opacity: row < litRows ? 255 : GLYPH_DIM_OPACITY,
                }));
            }
            glyph.add_child(column);
        } else {
            const column = new St.Widget({width: GLYPH_DOT_SIZE, height: GLYPH_HEIGHT});
            column.add_child(new St.Widget({
                style_class: 'notch-custom-glyph-mark notch-custom-glyph-dot',
                width: GLYPH_DOT_SIZE,
                height: GLYPH_DOT_SIZE,
                translation_y: Math.round((GLYPH_HEIGHT - GLYPH_DOT_SIZE) * (1 - level)),
            }));
            glyph.add_child(column);
        }
    }
    return glyph;
}

// The settings screen: opened by the gear, it fills the open notch the way the media card does. Tabs split it
// into Look, Media and General, so only one short page shows at a time.
export const CustomiseView = GObject.registerClass({
    Signals: {'layout-changed': {}},
}, class CustomiseView extends St.BoxLayout {
    _init(settings) {
        super._init({style_class: 'notch-custom', ...VERTICAL, x_expand: true});
        this._settings = settings;
        this._syncers = [];
        this._resetArmTimeoutId = 0;
        // The clock format is GNOME's own setting, so the notch, the lock screen and the reset times agree.
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        const pages = {
            look: pageOf(this._buildColour(), this._buildSize()),
            media: pageOf(this._buildParticles(), this._buildEqualizer()),
            general: pageOf(this._buildClockAndAlerts(), this._buildAi()),
        };
        const tabs = new St.BoxLayout({style_class: 'notch-custom-tabs'});
        this._tabButtons = {};
        for (const [name, label] of TABS) {
            const tab = new St.Button({style_class: 'notch-custom-tab', label, can_focus: true});
            tab.connect('clicked', () => this._showTab(name));
            tabs.add_child(tab);
            this._tabButtons[name] = tab;
        }
        // Reset sits right after the tabs, so it reads as part of the settings rather than the notch's header.
        tabs.add_child(this._buildResetButton());
        this.add_child(tabs);
        this._pages = pages;
        for (const page of Object.values(pages))
            this.add_child(page);
        this._showTab(TABS[0][0]);
        this.connect('notify::mapped', () => {
            if (!this.mapped)
                this._disarmReset();
        });

        this._settings.connectObject('changed', () => this._syncAll(), this);
        this._interfaceSettings.connectObject(`changed::${CLOCK_FORMAT_KEY}`, () => this._syncAll(), this);
        this._syncAll();
        this.connect('destroy', () => {
            this._disarmReset();
            this._settings.disconnectObject(this);
            this._interfaceSettings.disconnectObject(this);
        });
    }

    _showTab(name) {
        for (const [pageName, page] of Object.entries(this._pages)) {
            page.visible = pageName === name;
            this._tabButtons[pageName].checked = pageName === name;
        }
        this.emit('layout-changed');
    }

    // A small icon beside the General tab. It asks for a second click within a few seconds, so one stray click
    // cannot wipe the settings.
    _buildResetButton() {
        this._resetIcon = new St.Icon({style_class: 'notch-cc-button-icon', icon_name: RESET_ICON, icon_size: 16});
        this._resetButton = new St.Button({
            style_class: 'notch-cc-button notch-custom-reset',
            accessible_name: 'Reset to defaults',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._resetIcon,
        });
        this._resetButton.connect('clicked', () => {
            if (this._resetArmTimeoutId) {
                this._disarmReset();
                this._settings.reset();
                return;
            }
            this._resetButton.add_style_pseudo_class('armed');
            this._resetButton.accessible_name = 'Click again to reset to defaults';
            this._resetIcon.icon_name = RESET_CONFIRM_ICON;
            this._resetArmTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RESET_CONFIRM_SECONDS, () => {
                this._resetArmTimeoutId = 0;
                this._disarmReset();
                return GLib.SOURCE_REMOVE;
            });
        });
        return this._resetButton;
    }

    _disarmReset() {
        if (this._resetArmTimeoutId) {
            GLib.source_remove(this._resetArmTimeoutId);
            this._resetArmTimeoutId = 0;
        }
        this._resetButton.remove_style_pseudo_class('armed');
        this._resetButton.accessible_name = 'Reset to defaults';
        if (this._resetIcon)
            this._resetIcon.icon_name = RESET_ICON;
    }

    _buildColour() {
        const {section, titleRow} = sectionOf('COLOUR');
        titleRow.add_child(this._themeToggleOf());
        section.add_child(captionOf('Accent colour'));
        const swatches = new St.BoxLayout({style_class: 'notch-custom-swatches'});
        for (const [name, color] of Object.entries(ACCENT_COLORS)) {
            const check = new St.Icon({
                icon_name: CHECK_ICON,
                icon_size: 12,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const swatch = new St.Button({
                style_class: 'notch-custom-swatch',
                style: `background-color: ${color};`,
                accessible_name: titleOf(name),
                can_focus: true,
                child: check,
            });
            swatch.connect('clicked', () => this._settings.set('accent', name));
            this._syncers.push(() => {
                swatch.checked = this._settings.get('accent') === name;
                check.visible = swatch.checked;
            });
            swatches.add_child(swatch);
        }
        section.add_child(swatches);
        return section;
    }

    _buildSize() {
        const {section} = sectionOf('SIZE');
        section.add_child(captionOf('Closed pill'));
        section.add_child(this._choiceRowOf('pillSize', SIZE_CHOICES));
        section.add_child(captionOf('Open panel'));
        section.add_child(this._choiceRowOf('panelWidth', PANEL_WIDTH_CHOICES));
        return section;
    }

    // System, dark and light as three icons in one pill; the chosen one is filled with the accent.
    _themeToggleOf() {
        const toggle = new St.BoxLayout({style_class: 'notch-custom-theme-toggle', y_align: Clutter.ActorAlign.CENTER});
        for (const [value, label, iconName] of THEME_CHOICES) {
            const option = new St.Button({
                style_class: 'notch-custom-theme-option',
                accessible_name: `${label} theme`,
                can_focus: true,
                child: new St.Icon({icon_name: iconName, icon_size: 14}),
            });
            option.connect('clicked', () => this._settings.set('panelStyle', value));
            this._syncers.push(() => {
                option.checked = this._settings.get('panelStyle') === value;
            });
            toggle.add_child(option);
        }
        return toggle;
    }

    _buildClockAndAlerts() {
        const {section} = sectionOf('CLOCK & ALERTS');
        section.add_child(this._switchRowOf('24-hour clock', 'Off: 12-hour time with AM and PM',
            () => this._interfaceSettings.get_string(CLOCK_FORMAT_KEY) === '24h',
            isOn => this._interfaceSettings.set_string(CLOCK_FORMAT_KEY, isOn ? '24h' : '12h')));
        section.add_child(this._settingSwitchRowOf('alerts', 'Notification pop-ups', 'Off: GNOME banners return'));
        section.add_child(this._settingSwitchRowOf('osd', 'Volume & brightness', 'Off: GNOME pop-ups return'));
        return section;
    }

    _buildAi() {
        const {section} = sectionOf('AI');
        section.add_child(this._settingSwitchRowOf('aiStatus', 'AI status', 'AI sessions, usage and alerts'));
        return section;
    }

    _settingSwitchRowOf(key, title, hint) {
        return this._switchRowOf(title, hint, () => this._settings.get(key), isOn => this._settings.set(key, isOn));
    }

    _switchRowOf(title, hint, isOn, setOn) {
        const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        texts.add_child(new St.Label({style_class: 'notch-cc-tile-title', text: title}));
        texts.add_child(new St.Label({style_class: 'notch-cc-tile-subtitle', text: hint}));
        const content = new St.BoxLayout({style_class: 'notch-custom-switch-content', x_expand: true});
        content.add_child(texts);
        content.add_child(this._switchOf(isOn));
        const row = new St.Button({style_class: 'notch-custom-switch-row', accessible_name: title, can_focus: true, x_expand: true, child: content});
        row.connect('clicked', () => setOn(!isOn()));
        return row;
    }

    // Drifting dots beside the title show the chosen amount and speed; they move only while the page is shown.
    _buildParticles() {
        const {section, titleRow} = sectionOf('PARTICLES');
        const preview = new ParticleField();
        preview.set({x_expand: false, y_expand: false, y_align: Clutter.ActorAlign.CENTER, width: PARTICLE_PREVIEW_WIDTH, height: PARTICLE_PREVIEW_HEIGHT, visible: true});
        preview.start();
        titleRow.add_child(preview);
        this._syncers.push(this._lookSyncerOf(preview, () => ({
            amount: this._settings.get('particleAmount'),
            speed: this._settings.get('particleSpeed'),
        })));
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
        this._syncers.push(this._lookSyncerOf(preview, () => ({
            style: this._settings.get('equalizerStyle'),
            size: this._settings.get('equalizerSize'),
            speed: this._settings.get('equalizerSpeed'),
        })));
        titleRow.add_child(this._headerSwitchOf('equalizer', 'Pill equaliser'));
        section.add_child(captionOf('Design'));
        section.add_child(this._choiceRowOf('equalizerStyle', EQUALIZER_STYLE_CHOICES, equalizerGlyphOf));
        section.add_child(captionOf('Size'));
        section.add_child(this._choiceRowOf('equalizerSize', SIZE_CHOICES));
        section.add_child(captionOf('Speed'));
        section.add_child(this._choiceRowOf('equalizerSpeed', SPEED_CHOICES));
        return section;
    }

    // Previews are rebuilt only when their own look changes, so other settings do not restart them.
    _lookSyncerOf(preview, lookOf) {
        let shownLook = null;
        return () => {
            const look = lookOf();
            const lookText = JSON.stringify(look);
            if (lookText !== shownLook) {
                shownLook = lookText;
                preview.setLook(look);
            }
        };
    }

    _switchOf(isOn) {
        const toggle = switchOf();
        this._syncers.push(() => toggle.setState(isOn()));
        return toggle.track;
    }

    _headerSwitchOf(key, title) {
        const button = new St.Button({style_class: 'notch-custom-header-switch', accessible_name: title, can_focus: true, child: this._switchOf(() => this._settings.get(key))});
        button.connect('clicked', () => this._settings.set(key, !this._settings.get(key)));
        return button;
    }

    // With a glyph maker, each choice shows a small picture instead of its name.
    _choiceRowOf(key, choices, glyphOf = null) {
        const row = new St.BoxLayout({style_class: 'notch-cc-modes'});
        row.layout_manager.homogeneous = true;
        for (const [value, label] of choices) {
            const button = new St.Button({style_class: 'notch-cc-mode notch-custom-choice', accessible_name: label, can_focus: true, x_expand: true});
            if (glyphOf)
                button.child = glyphOf(value);
            else
                button.label = label;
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
