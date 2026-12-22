import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {VERTICAL} from './compat.js';
import {PillEqualizer} from './mediaVisuals.js';
import {PROGRESS_LOOKS, paintProgressLook} from './progressLooks.js';
import {ACCENT_COLORS} from './settings.js';
import {finishUpdateText} from './updates.js';

const DEFAULT_ACCENT = ACCENT_COLORS.blue;
// Every notch actor and popup lives under the shell's uiGroup; anchoring to its id outranks the extension's own rules.
const ACCENT_SCOPE = '#uiGroup';
const THEME_CHOICES = [
    ['system', 'System', 'computer-symbolic'],
    ['dark', 'Dark', 'weather-clear-night-symbolic'],
    ['light', 'Light', 'weather-clear-symbolic'],
];
const SIZE_CHOICES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];
const EQUALIZER_SIZE_GLYPHS = {small: [2, 8, 1], medium: [3, 11, 2], large: [4, 14, 2]};
const PANEL_WIDTH_CHOICES = [['compact', 'Compact'], ['standard', 'Standard'], ['wide', 'Wide']];
const SPEED_CHOICES = [['calm', 'Calm'], ['normal', 'Normal'], ['lively', 'Lively']];
const PARTICLE_SIZE_CHOICES = [['small', 'Fine'], ['medium', 'Medium'], ['large', 'Large']];
const PARTICLE_COLOR_CHOICES = [['cover', 'Cover'], ['accent', 'Accent'], ['white', 'White']];
const ALERT_ANIMATION_CHOICES = [['smooth', 'Smooth'], ['slide', 'Slide'], ['pop', 'Pop'], ['bounce', 'Bounce']];
const CLOSED_BADGE_CHOICES = [['number', 'Number'], ['icon', 'App icon'], ['off', 'Off']];
const EQUALIZER_STYLE_CHOICES = [['island', 'Island'], ['bars', 'Bars'], ['pixels', 'Pixels'], ['dots', 'Dots']];
const CLOCK_FORMAT_KEY = 'clock-format';
const TABS = [['look', 'Look'], ['media', 'Media'], ['motion', 'Motion'], ['notifications', 'Notifications'], ['general', 'General']];
const SHAPE_CHOICES = [['island', 'Island'], ['notch', 'Notch']];
const BACKDROP_CHOICES = [['cover', 'Album colours'], ['plain', 'Plain']];
const PROGRESS_PREVIEW_FRAME_MS = 40;
const SAMPLE_TINT = [1, 0.478, 0.349];
const SAMPLE_SEED = 'Notch Island';
const CHECK_ICON = 'object-select-symbolic';
const RESET_ICON = 'edit-undo-symbolic';
const RESET_CONFIRM_ICON = 'object-select-symbolic';
const RESET_CONFIRM_SECONDS = 3;
// Picture sizes inside the choice frames, scaled down from the real notch.
const PILL_PREVIEW_WIDTHS = {small: 36, medium: 42, large: 52};
const PANEL_PREVIEW_WIDTHS = {compact: 44, standard: 50, wide: 60};
const PARTICLE_PREVIEW_DOT_SIZES = {small: 2, medium: 3, large: 5};
const PARTICLE_PREVIEW_COUNT = 9;
const SAMPLE_PARTICLE_COLOR = '#ff7a59';
const WHITE_PARTICLE_COLOR = '#ffffff';
// How each pop-up animation's preview starts, and how it eases into place, like the notch's own alert entrance.
const ALERT_PREVIEW_STARTS = {smooth: {}, slide: {translation_y: -10}, pop: {scale_x: 0.6, scale_y: 0.6}, bounce: {translation_y: -10}};
const ALERT_PREVIEW_MODES = {
    smooth: Clutter.AnimationMode.EASE_OUT_QUAD,
    slide: Clutter.AnimationMode.EASE_OUT_CUBIC,
    pop: Clutter.AnimationMode.EASE_OUT_BACK,
    bounce: Clutter.AnimationMode.EASE_OUT_BOUNCE,
};
const ALERT_PREVIEW_MS = 520;
const ALERT_PREVIEW_LOOP_MS = 1800;
const UPDATE_STATUS_TEXT = {
    idle: 'Not checked yet',
    checking: 'Checking...',
    current: 'You have the latest version',
    failed: 'Could not reach GitHub',
    installing: 'Installing the update...',
    'install-failed': 'The update could not be installed',
};
// Fixed spots for the still particle pictures, as fractions of the picture's width and height.
const PARTICLE_SPOTS = [
    [0.12, 0.3], [0.52, 0.7], [0.82, 0.25], [0.32, 0.55], [0.7, 0.5], [0.22, 0.8], [0.6, 0.2],
    [0.42, 0.35], [0.9, 0.72], [0.08, 0.6], [0.48, 0.9], [0.76, 0.85],
];
const PARTICLE_CANVAS_WIDTH = 64;
const PARTICLE_CANVAS_HEIGHT = 28;
const SPEED_CHEVRONS = {calm: 1, normal: 2, lively: 3};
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

function wrappedLabelOf(styleClass, text) {
    const label = new St.Label({style_class: styleClass, text});
    label.clutter_text.line_wrap = true;
    label.clutter_text.ellipsize = 0;
    return label;
}

// A rounded group, as on the Windows version: the setting's name and a line on what it does, then its options.
// The title row has room at its right for a live preview or a switch.
function groupOf(title, description) {
    const group = new St.BoxLayout({style_class: 'notch-pref-group', ...VERTICAL, x_expand: true});
    const titleRow = new St.BoxLayout({style_class: 'notch-pref-header', y_align: Clutter.ActorAlign.START});
    const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    texts.add_child(new St.Label({style_class: 'notch-pref-title', text: title}));
    texts.add_child(wrappedLabelOf('notch-pref-about', description));
    titleRow.add_child(texts);
    group.add_child(titleRow);
    return {group, titleRow};
}

function captionOf(text) {
    return new St.Label({style_class: 'notch-custom-caption', text});
}

// Rows of cards; the cards of a row share its width evenly whatever their contents ask for.
function pageOf(...rows) {
    const page = new St.BoxLayout({style_class: 'notch-custom-page', ...VERTICAL, x_expand: true});
    for (const cards of rows) {
        const row = new St.BoxLayout({style_class: 'notch-custom-page-row', x_expand: true});
        row.layout_manager.homogeneous = true;
        for (const card of cards)
            row.add_child(card);
        page.add_child(row);
    }
    return page;
}

// The top of a screen: a wallpaper for the notch pictures to hang from.
function wallpaperOf(child) {
    return new St.Bin({style_class: 'notch-pref-wallpaper', x_expand: true, y_expand: true, y_align: Clutter.ActorAlign.FILL, child});
}

function pillPreviewOf(size) {
    const pill = new St.Bin({
        style_class: 'notch-pref-pill',
        width: PILL_PREVIEW_WIDTHS[size],
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.START,
        child: new St.Label({style_class: 'notch-pref-pill-time', text: '9:41', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}),
    });
    return wallpaperOf(pill);
}

function panelPreviewOf(width) {
    const panel = new St.BoxLayout({
        style_class: 'notch-pref-panel',
        ...VERTICAL,
        width: PANEL_PREVIEW_WIDTHS[width],
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.START,
    });
    for (const lineWidth of [0.7, 0.45])
        panel.add_child(new St.Widget({style_class: 'notch-pref-panel-line', width: Math.round(PANEL_PREVIEW_WIDTHS[width] * lineWidth)}));
    return wallpaperOf(panel);
}

function particlesPreviewOf(size, colorOf = () => null) {
    const canvas = new St.Widget({width: PARTICLE_CANVAS_WIDTH, height: PARTICLE_CANVAS_HEIGHT, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
    const dots = [];
    for (const [left, top] of PARTICLE_SPOTS.slice(0, PARTICLE_PREVIEW_COUNT)) {
        const dotSize = PARTICLE_PREVIEW_DOT_SIZES[size];
        const dot = new St.Widget({style_class: 'notch-pref-particle', width: dotSize, height: dotSize});
        dot.set_position(Math.round(left * PARTICLE_CANVAS_WIDTH), Math.round(top * PARTICLE_CANVAS_HEIGHT));
        canvas.add_child(dot);
        dots.push(dot);
    }
    const color = colorOf();
    if (color) {
        for (const dot of dots)
            dot.style = `background-color: ${color};`;
    }
    return canvas;
}

function speedPreviewOf(speed) {
    return new St.Label({
        style_class: 'notch-pref-speed',
        text: '\u203a'.repeat(SPEED_CHEVRONS[speed]),
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

// The top of a screen with a wallpaper, and the notch hanging from its edge or the island floating under it.
function shapePreviewOf(shape) {
    const wallpaper = new St.DrawingArea({x_expand: true, y_expand: true});
    wallpaper.connect('repaint', area => {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        cr.newSubPath();
        cr.arc(width - 7, 7, 7, -Math.PI / 2, 0);
        cr.arc(width - 7, height - 7, 7, 0, Math.PI / 2);
        cr.arc(7, height - 7, 7, Math.PI / 2, Math.PI);
        cr.arc(7, 7, 7, Math.PI, 1.5 * Math.PI);
        cr.closePath();
        cr.clip();
        const gradient = new Cairo.LinearGradient(0, 0, width, height * 0.4);
        gradient.addColorStopRGB(0, 0.184, 0.29, 0.47);
        gradient.addColorStopRGB(1, 0.478, 0.282, 0.541);
        cr.setSource(gradient);
        cr.paint();
        cr.translate(Math.round((width - 56) / 2), 0);
        cr.setSourceRGBA(0, 0, 0, 1);
        if (shape === 'island') {
            cr.translate(0, 5);
            cr.newSubPath();
            cr.arc(49, 7, 7, -Math.PI / 2, Math.PI / 2);
            cr.arc(7, 7, 7, Math.PI / 2, 1.5 * Math.PI);
            cr.closePath();
        } else {
            cr.newPath();
            cr.arc(0, 4, 4, -Math.PI / 2, 0);
            cr.lineTo(4, 8);
            cr.arcNegative(10, 8, 6, Math.PI, Math.PI / 2);
            cr.lineTo(46, 14);
            cr.arcNegative(46, 8, 6, Math.PI / 2, 0);
            cr.lineTo(52, 4);
            cr.arc(56, 4, 4, Math.PI, 1.5 * Math.PI);
            cr.closePath();
        }
        cr.fill();
        cr.$dispose();
    });
    const time = new St.Label({
        style_class: 'notch-pref-pill-time',
        text: '9:41',
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.START,
        style: `margin-top: ${shape === 'island' ? 7 : 3}px;`,
    });
    const stack = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
    stack.add_child(wallpaper);
    stack.add_child(time);
    return stack;
}

// A tiny music card: cover, title and artist lines, over the cover's colours or the plain surface.
function backdropPreviewOf(backdrop) {
    const card = new St.BoxLayout({
        style_class: `notch-pref-card notch-pref-card-${backdrop}`,
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.FILL,
    });
    const content = new St.BoxLayout({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, x_expand: true});
    content.add_child(new St.Widget({style_class: 'notch-pref-card-art', y_align: Clutter.ActorAlign.CENTER}));
    const lines = new St.BoxLayout({...VERTICAL, style_class: 'notch-pref-card-lines', y_align: Clutter.ActorAlign.CENTER});
    lines.add_child(new St.Widget({style_class: 'notch-pref-card-title'}));
    lines.add_child(new St.Widget({style_class: 'notch-pref-card-artist'}));
    content.add_child(lines);
    card.add_child(content);
    return card;
}

// The closed music pill on a wallpaper, so it reads as a pill and fills whatever width its frame has: the
// artwork at one end and the equaliser design at the other.
function equalizerPreviewOf(style) {
    const pill = new St.BoxLayout({style_class: 'notch-pref-music-pill', x_expand: true, y_expand: false, x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.CENTER});
    pill.add_child(new St.Widget({style_class: 'notch-pref-music-art', y_align: Clutter.ActorAlign.CENTER}));
    pill.add_child(new St.Widget({x_expand: true}));
    pill.add_child(equalizerGlyphOf(style));
    return wallpaperOf(pill);
}

// The notch pill playing its pop-up animation on a loop while the preview is on screen.
function alertAnimationPreviewOf(animation) {
    const stack = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
    const pill = new St.Widget({style_class: 'notch-pref-alert-pill', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
    pill.add_child(new St.Widget({style_class: 'notch-pref-music-art', x_align: Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.CENTER}));
    pill.set_pivot_point(0.5, 0.5);
    stack.add_child(pill);

    const play = () => {
        pill.remove_all_transitions();
        pill.set({opacity: 0, translation_y: 0, scale_x: 1, scale_y: 1, ...ALERT_PREVIEW_STARTS[animation]});
        pill.ease({
            opacity: 255,
            translation_y: 0,
            scale_x: 1,
            scale_y: 1,
            duration: ALERT_PREVIEW_MS,
            mode: ALERT_PREVIEW_MODES[animation],
        });
    };
    let loopId = 0;
    const stopLoop = () => {
        if (loopId)
            GLib.source_remove(loopId);
        loopId = 0;
    };
    stack.connect('notify::mapped', () => {
        stopLoop();
        if (!stack.mapped)
            return;
        play();
        loopId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ALERT_PREVIEW_LOOP_MS, () => {
            play();
            return GLib.SOURCE_CONTINUE;
        });
    });
    stack.connect('destroy', stopLoop);
    return wallpaperOf(stack);
}

// The resting pill with its time and, beside it, the unread number or the app's icon.
function closedBadgePreviewOf(badge) {
    const pill = new St.BoxLayout({style_class: 'notch-pref-music-pill notch-pref-badge-pill', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, y_expand: true});
    pill.add_child(new St.Label({style_class: 'notch-pref-pill-time', text: '9:41', y_align: Clutter.ActorAlign.CENTER}));
    if (badge === 'number')
        pill.add_child(new St.Label({style_class: 'notch-badge notch-pref-badge', text: '3', y_align: Clutter.ActorAlign.CENTER}));
    else if (badge === 'icon')
        pill.add_child(new St.Widget({style_class: 'notch-pref-music-art', y_align: Clutter.ActorAlign.CENTER}));
    return wallpaperOf(pill);
}

function equalizerSizePreviewOf(size) {
    const [barWidth, barHeight, gap] = EQUALIZER_SIZE_GLYPHS[size];
    const glyph = new St.BoxLayout({style: `spacing: ${gap}px;`, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
    for (const level of GLYPH_LEVELS) {
        glyph.add_child(new St.Widget({
            style_class: 'notch-custom-glyph-mark',
            width: barWidth,
            height: Math.max(2, Math.round(barHeight * level)),
            y_align: Clutter.ActorAlign.END,
        }));
    }
    return glyph;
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
    _init(settings, updates, versionText) {
        super._init({style_class: 'notch-custom', ...VERTICAL, x_expand: true});
        this._settings = settings;
        this._updates = updates;
        this._versionText = versionText;
        this._syncers = [];
        this._resetArmTimeoutId = 0;
        this._previewPhase = 0;
        this._previewTickId = 0;
        this._shownTab = TABS[0][0];
        // The clock format is GNOME's own setting, so the notch, the lock screen and the reset times agree.
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        const pages = {
            look: pageOf(
                [this._buildShape(), this._buildColour()],
                [this._buildPillSize(), this._buildPanelWidth()],
                [this._settingSwitchRowOf('slimStrip', 'Thin strip', 'Rests as a thin strip at the top; opens on hover.')]),
            media: pageOf([this._buildProgress()], [this._buildBackdrop(), this._buildVisualizer()]),
            motion: pageOf([this._buildParticles(), this._buildEqualizerMotion()]),
            notifications: pageOf(...this._buildNotifications()),
            general: pageOf(...this._buildGeneral()),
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
            this._syncPreviewTicking();
        });

        this._settings.connectObject('changed', () => this._syncAll(), this);
        this._interfaceSettings.connectObject(`changed::${CLOCK_FORMAT_KEY}`, () => this._syncAll(), this);
        this._updates.connectObject('changed', () => this._syncAll(), this);
        this._syncAll();
        this.connect('destroy', () => {
            this._shownTab = null;
            this._syncPreviewTicking();
            this._disarmReset();
            this._settings.disconnectObject(this);
            this._interfaceSettings.disconnectObject(this);
            this._updates.disconnectObject(this);
        });
    }

    _showTab(name) {
        for (const [pageName, page] of Object.entries(this._pages)) {
            page.visible = pageName === name;
            this._tabButtons[pageName].checked = pageName === name;
        }
        this._shownTab = name;
        this._syncPreviewTicking();
        this.emit('layout-changed');
    }

    // The progress pictures move only while the Media tab is on screen, about 25 frames a second.
    _syncPreviewTicking() {
        const shouldTick = this.mapped && this._shownTab === 'media';
        if (shouldTick && !this._previewTickId) {
            this._previewTickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PROGRESS_PREVIEW_FRAME_MS, () => {
                this._previewPhase += PROGRESS_PREVIEW_FRAME_MS / 1000;
                for (const area of this._progressAreas)
                    area.queue_repaint();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldTick && this._previewTickId) {
            GLib.source_remove(this._previewTickId);
            this._previewTickId = 0;
        }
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
        const {group, titleRow} = groupOf('Accent colour', 'Buttons, bars and highlights.');
        titleRow.add_child(this._themeToggleOf());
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
        group.add_child(swatches);
        return group;
    }

    _buildShape() {
        const {group} = groupOf('Shape', 'A floating island, or a notch hanging from the edge.');
        group.add_child(this._choiceRowOf('shape', SHAPE_CHOICES, shapePreviewOf));
        return group;
    }

    _buildProgress() {
        const {group} = groupOf('Progress bar', 'How the card shows how far the song has played.');
        this._progressAreas = [];
        group.add_child(this._choiceRowOf('progressStyle', PROGRESS_LOOKS, look => this._progressPreviewOf(look)));
        return group;
    }

    // A live picture of a progress look, at 62% in a sample colour; it moves while the Media tab is shown.
    _progressPreviewOf(look) {
        const area = new St.DrawingArea({style_class: 'notch-pref-progress', x_expand: true, y_expand: true});
        area.connect('repaint', canvas => {
            const cr = canvas.get_context();
            const [width, height] = canvas.get_surface_size();
            paintProgressLook(cr, width, height, {
                look,
                fraction: 0.62,
                tint: SAMPLE_TINT,
                phase: this._previewPhase,
                isPlaying: true,
                hasPlayer: true,
                seed: SAMPLE_SEED,
            });
            cr.$dispose();
        });
        this._progressAreas.push(area);
        return area;
    }

    _buildBackdrop() {
        const {group} = groupOf('Background', 'Behind the music card: cover colours or plain.');
        group.add_child(this._choiceRowOf('mediaBackdrop', BACKDROP_CHOICES, backdropPreviewOf));
        return group;
    }

    // System, dark and light as three icons in one pill; the chosen one is filled with the accent.
    _themeToggleOf() {
        const toggle = new St.BoxLayout({style_class: 'notch-custom-theme-toggle', y_align: Clutter.ActorAlign.START});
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

    _buildPillSize() {
        const {group} = groupOf('Closed pill', 'How wide the notch is when it rests.');
        group.add_child(this._choiceRowOf('pillSize', SIZE_CHOICES, pillPreviewOf));
        return group;
    }

    _buildPanelWidth() {
        const {group} = groupOf('Open panel', 'How wide the notch opens.');
        group.add_child(this._choiceRowOf('panelWidth', PANEL_WIDTH_CHOICES, panelPreviewOf));
        return group;
    }

    _buildGeneral() {
        return [
            [
                this._switchRowOf('24-hour clock', 'Off: 12-hour time with AM and PM.',
                    () => this._interfaceSettings.get_string(CLOCK_FORMAT_KEY) === '24h',
                    isOn => this._interfaceSettings.set_string(CLOCK_FORMAT_KEY, isOn ? '24h' : '12h')),
                this._settingSwitchRowOf('osd', 'Volume & brightness', 'Off: GNOME pop-ups return.'),
            ],
            [
                this._settingSwitchRowOf('aiStatus', 'AI status', 'Off by default. Runs your AI CLI to read usage.'),
                ...(this._updates.enabled
                    ? [this._settingSwitchRowOf('checkUpdates', 'Check for updates', 'Asks GitHub about once a day.')]
                    : []),
            ],
            [this._buildVersion()],
        ];
    }

    // The bottom of General: which version runs, what the last check found, and a button to check, to install the new
    // version in place (Update), or to open its page where that cannot be done (Get it).
    _buildVersion() {
        const group = new St.BoxLayout({style_class: 'notch-pref-group notch-pref-version', x_expand: true});
        const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        texts.add_child(new St.Label({style_class: 'notch-pref-title', text: `Notch Island ${this._versionText}`}));
        group.add_child(texts);
        if (!this._updates.enabled)
            return group;
        const status = wrappedLabelOf('notch-pref-about', '');
        texts.add_child(status);
        const button = new St.Button({style_class: 'notch-pref-button', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        button.connect('clicked', () => {
            const {state, canInstall} = this._updates;
            if (state === 'available' && canInstall)
                this._updates.install();
            else if (state === 'available' || state === 'install-failed')
                this._updates.openReleasePage();
            else
                this._updates.check();
        });
        group.add_child(button);
        this._syncers.push(() => {
            const {state, latest, canInstall} = this._updates;
            if (state === 'available')
                status.text = `Version ${latest} is available`;
            else if (state === 'installed')
                status.text = `Version ${latest} installed. ${finishUpdateText()}`;
            else
                status.text = UPDATE_STATUS_TEXT[state];
            button.label = {available: canInstall ? 'Update' : 'Get it', 'install-failed': 'Get it'}[state] ?? 'Check now';
            button.visible = state !== 'installed';
            button.reactive = state !== 'checking' && state !== 'installing';
            if (state === 'available')
                button.add_style_pseudo_class('available');
            else
                button.remove_style_pseudo_class('available');
        });
        return group;
    }

    _buildNotifications() {
        const {group: animation} = groupOf('Pop-up animation', 'How a notification arrives in the notch.');
        animation.add_child(this._choiceRowOf('alertAnimation', ALERT_ANIMATION_CHOICES, alertAnimationPreviewOf));
        const {group: badge} = groupOf('Closed notch', 'What the resting notch shows for unread notifications.');
        badge.add_child(this._choiceRowOf('closedBadge', CLOSED_BADGE_CHOICES, closedBadgePreviewOf));
        return [
            [animation, badge],
            [
                this._settingSwitchRowOf('alerts', 'Notification pop-ups', 'Off: GNOME banners return.'),
                this._settingSwitchRowOf('alertIcons', 'App icons', 'On pop-ups and in the lists.'),
            ],
            [
                this._settingSwitchRowOf('alertDynamic', 'Dynamic pop-ups', 'Pop-ups grow to fit the whole message.'),
            ],
        ];
    }

    _settingSwitchRowOf(key, title, hint) {
        return this._switchRowOf(title, hint, () => this._settings.get(key), isOn => this._settings.set(key, isOn));
    }

    // A group with an on/off switch at its right instead of pictures to pick from.
    _switchRowOf(title, hint, isOn, setOn) {
        const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        texts.add_child(new St.Label({style_class: 'notch-pref-title', text: title}));
        texts.add_child(wrappedLabelOf('notch-pref-about', hint));
        const content = new St.BoxLayout({style_class: 'notch-custom-switch-content', x_expand: true});
        content.add_child(texts);
        content.add_child(this._switchOf(isOn));
        const row = new St.Button({style_class: 'notch-pref-group notch-pref-switch-row', accessible_name: title, can_focus: true, x_expand: true, child: content});
        row.connect('clicked', () => setOn(!isOn()));
        return row;
    }

    // Dots of the chosen size and colour show how the particles look; they drift behind the music card.
    _buildParticles() {
        const {group: section, titleRow} = groupOf('Particles', 'Behind the music card.');
        titleRow.add_child(this._headerSwitchOf('particles', 'Particles'));
        section.add_child(captionOf('Size'));
        section.add_child(this._choiceRowOf('particleSize', PARTICLE_SIZE_CHOICES, size => particlesPreviewOf(size)));
        section.add_child(captionOf('Colour'));
        section.add_child(this._choiceRowOf('particleColor', PARTICLE_COLOR_CHOICES, color => this._particleColorPreviewOf(color)));
        return section;
    }

    _particleColorPreviewOf(color) {
        const colorOf = () => ({cover: SAMPLE_PARTICLE_COLOR, accent: ACCENT_COLORS[this._settings.get('accent')], white: WHITE_PARTICLE_COLOR})[color];
        const canvas = particlesPreviewOf('medium', colorOf);
        this._syncers.push(() => {
            for (const dot of canvas.get_children())
                dot.style = `background-color: ${colorOf()};`;
        });
        return canvas;
    }

    // A live equaliser beside the title shows the chosen design, size and speed.
    _buildVisualizer() {
        const {group: section, titleRow} = groupOf('Visualizer', 'Beside the artwork on the pill.');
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
        section.add_child(this._choiceRowOf('equalizerStyle', EQUALIZER_STYLE_CHOICES, equalizerPreviewOf));
        return section;
    }

    _buildEqualizerMotion() {
        const {group: section} = groupOf('Visualizer motion', 'Size and speed of the bars.');
        section.add_child(captionOf('Size'));
        section.add_child(this._choiceRowOf('equalizerSize', SIZE_CHOICES, equalizerSizePreviewOf));
        section.add_child(captionOf('Speed'));
        section.add_child(this._choiceRowOf('equalizerSpeed', SPEED_CHOICES, speedPreviewOf));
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

    // Each choice is a picture in a rounded frame with its name under it; the picked one wears an accent ring.
    _choiceRowOf(key, choices, pictureOf) {
        const row = new St.BoxLayout({style_class: 'notch-pref-choices'});
        row.layout_manager.homogeneous = true;
        for (const [value, label] of choices) {
            const content = new St.BoxLayout({...VERTICAL, x_expand: true});
            content.add_child(new St.Bin({style_class: 'notch-pref-frame', x_expand: true, x_align: Clutter.ActorAlign.FILL, child: pictureOf(value)}));
            content.add_child(new St.Label({style_class: 'notch-pref-label', text: label, x_align: Clutter.ActorAlign.CENTER}));
            const button = new St.Button({style_class: 'notch-pref-choice', accessible_name: label, can_focus: true, x_expand: true, child: content});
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
