import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GnomeDesktop from 'gi://GnomeDesktop';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SHELL_MAJOR, VERTICAL} from './compat.js';
import {ClipboardHistory} from './clipboard.js';
import {NotificationCentre} from './notificationCentre.js';
import {ControlCentre, POWER_PROFILES} from './controlCentre.js';
import {AccentStyle, CustomiseView} from './customise.js';
import {BatteryWatch, BluetoothWatch} from './devices.js';
import {ART_HEIGHT, ART_WIDTH, audioKindOf, paintDevice} from './deviceArt.js';
import {readText} from './files.js';
import {MediaView} from './mediaPlayer.js';
import {NotificationFeed} from './notifications.js';
import {NotchSettings, PANEL_WIDTHS, PILL_WIDTHS} from './settings.js';
import {FileShelf, readDraggedUris} from './shelf.js';
import {ClaudeStatus, SystemStats, fetchCliUsage, findCliPath} from './sources.js';
import {TimerClock, TimerDial, TimerView, clockTextOf} from './timer.js';
import {TransferWatch} from './transfers.js';
import {UpdateChecker, finishUpdateText} from './updates.js';

const EQUALIZER_GAP = 10;
const PILL_PADDING = 16;
const PILL_EDGE_INSET = 10;
// The music card is one compact row beside its cover, so the panel narrows while it shows.
const MEDIA_PANEL_WIDTH = 500;
const ALERT_WIDTH = 420;
const ALERT_HEIGHT = 60;
const ALERT_DYNAMIC_WIDTH = 460;
const ALERT_DYNAMIC_TEXT_WIDTH = 380;
const ALERT_DYNAMIC_MAX_CHARACTERS = 220;
const ALERT_ENTRANCE_MS = 420;
const ALERT_ENTRANCE_OFFSET = 16;
const ALERT_POP_START_SCALE = 0.82;
const RESIZE_MS = 260;
// The flared top corners' radius, as on the Windows version: small on the resting pill, larger when it opens.
const COMPACT_EAR = 8;
// The island shape floats this far under the screen's top edge.
const ISLAND_GAP = 8;
const OPEN_EAR = 14;
// The thin strip the notch rests as when Thin strip is on: this tall, and this share of the pill's width.
const SLIM_HEIGHT = 6;
const SLIM_WIDTH_SHARE = 0.62;
const SLIM_EAR = 4;
const FADE_MS = 160;
const EXPAND_DELAY_MS = 150;
const COLLAPSE_DELAY_MS = 350;
const WAITING_ALERT_SECONDS = 8;
const DONE_ALERT_SECONDS = 4;
const STATS_INTERVAL_SECONDS = 2;
const BUSY_BLINK_MS = 900;
// Usage bars (AI usage, CPU, memory) read green, then yellow from WARNING_PERCENT, orange from HIGH_PERCENT and red
// from CRITICAL_PERCENT.
const WARNING_PERCENT = 50;
const HIGH_PERCENT = 65;
const CRITICAL_PERCENT = 80;
const HEALTHY_COLOR = '#30d158';
const WARNING_COLOR = '#ffcc00';
const HIGH_COLOR = '#ff9f0a';
const CRITICAL_COLOR = '#ff453a';
const MAX_LISTED_SESSIONS = 6;
const STATE_COLORS = {waiting: '#ff9f0a', busy: '#0a84ff', idle: '#30d158', unknown: '#8e8e93'};
const USAGE_LABELS = {five_hour: 'Session', seven_day: 'Weekly'};
const USAGE_MAX_AGE_SECONDS = 120;
const USAGE_ORDER = Object.values(USAGE_LABELS);
const ALERT_ICONS = {waiting: 'dialog-warning-symbolic', idle: 'object-select-symbolic'};
const NOTIFICATION_ALERT_SECONDS = 5;
const CRITICAL_ALERT_SECONDS = 10;
const MAX_LISTED_NOTIFICATIONS = 3;
const FALLBACK_NOTIFICATION_ICON = 'dialog-information-symbolic';
const ACTIVITY_WIDTH = 340;
const ACTIVITY_BAR_WIDTH = 110;
const ACTIVITY_POP_MS = 420;
const LEVEL_EASE_MS = 120;
const OSD_SECONDS = 1.5;
const POWER_ACTIVITY_SECONDS = 3;
const DEVICE_ACTIVITY_SECONDS = 3;
// The pop-up when headphones, earbuds or a speaker connect: the device's picture, "Connected" over its name, and its
// battery as a ring that sweeps up to the level.
const DEVICE_WIDTH = 400;
const DEVICE_HEIGHT = 80;
const DEVICE_POPUP_SECONDS = 4;
const DEVICE_RING_SIZE = 46;
const DEVICE_RING_LINE = 4.5;
const DEVICE_SWEEP_MS = 1000;
const DEVICE_LOW_PERCENT = 20;
const DEVICE_UNKNOWN_COLOR = '#0a84ff';
const SHELF_ACTIVITY_SECONDS = 2.5;
const LOW_BATTERY_LEVELS = [20, 10, 5];
const BLUETOOTH_QUIET_SECONDS = 5;
const TRANSFER_BAR_WIDTH = 80;
const DROP_MARGIN = 40;
const PAUSED_CHIP_OPACITY = 140;
const TIMER_ICON = 'alarm-symbolic';
const MINUTE_MS = 60000;
const UPDATE_ICON = 'software-update-available-symbolic';
const UPDATE_ALERT_SECONDS = 8;
const TRANSFER_ICON = 'folder-download-symbolic';
const BATTERY_ICON = 'battery-symbolic';
const TIMER_SOUND = 'alarm-clock-elapsed';
const TIMER_COLORS = {timer: '#ff9f0a', stopwatch: '#64d2ff', focus: '#ff453a', break: '#30d158'};
const MEDIA_SETTINGS = ['progressStyle', 'mediaBackdrop', 'lyrics', 'particles', 'particleSize', 'particleColor', 'accent', 'equalizer', 'equalizerStyle', 'equalizerSize', 'equalizerSpeed'];
const MARKUP_ENTITIES = {'&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&'};

function stateOf(status) {
    return ['waiting', 'busy', 'idle'].find(state => status?.startsWith(state)) ?? 'unknown';
}

function statusLabelOf(status) {
    const state = stateOf(status);
    if (state === 'waiting')
        return `needs you: ${status.split(': ')[1] ?? 'input'}`;
    if (state === 'busy')
        return 'working';
    return state === 'idle' ? 'idle' : 'running';
}

function nameOf(session) {
    return session.project || session.id.slice(0, 6);
}

function rateText(bytesPerSecond) {
    if (bytesPerSecond >= 1048576)
        return `${(bytesPerSecond / 1048576).toFixed(1)} MB/s`;
    if (bytesPerSecond >= 1024)
        return `${Math.round(bytesPerSecond / 1024)} KB/s`;
    return `${Math.round(bytesPerSecond)} B/s`;
}

function percentColorOf(percent) {
    if (percent >= CRITICAL_PERCENT)
        return CRITICAL_COLOR;
    if (percent >= HIGH_PERCENT)
        return HIGH_COLOR;
    return percent >= WARNING_PERCENT ? WARNING_COLOR : HEALTHY_COLOR;
}

function usageLabelOf(limit) {
    return limit.label ?? USAGE_LABELS[limit.kind] ?? limit.kind.replace(/_/g, ' ');
}

const GAUGE_SIZE = 64;
const GAUGE_LINE_WIDTH = 6;

// A usage ring: the arc fills clockwise from the top in the level's colour over a faint track, with the percentage in
// the middle, the limit's name under it and, under that, when it renews.
function usageGaugeOf(label, percent, resetText) {
    const [red, green, blue] = [1, 3, 5].map(offset => Number.parseInt(percentColorOf(percent).slice(offset, offset + 2), 16) / 255);
    const ring = new St.DrawingArea({width: GAUGE_SIZE, height: GAUGE_SIZE});
    ring.connect('repaint', area => {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const radius = (Math.min(width, height) - GAUGE_LINE_WIDTH) / 2;
        cr.setLineWidth(GAUGE_LINE_WIDTH);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setSourceRGBA(0.557, 0.557, 0.576, 0.3);
        cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
        cr.stroke();
        if (percent > 0) {
            cr.setSourceRGBA(red, green, blue, 1);
            cr.arc(width / 2, height / 2, radius, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.min(percent, 100) / 100);
            cr.stroke();
        }
        cr.$dispose();
    });
    const face = new St.Widget({layout_manager: new Clutter.BinLayout(), x_align: Clutter.ActorAlign.CENTER});
    face.add_child(ring);
    face.add_child(new St.Label({
        style_class: 'notch-gauge-value',
        text: `${percent}%`,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    }));
    const gauge = new St.BoxLayout({style_class: 'notch-gauge', ...VERTICAL, x_expand: true});
    gauge.add_child(face);
    gauge.add_child(new St.Label({style_class: 'notch-stat-name notch-gauge-name', text: label, x_align: Clutter.ActorAlign.CENTER}));
    if (resetText)
        gauge.add_child(new St.Label({style_class: 'notch-reset', text: resetText, x_align: Clutter.ActorAlign.CENTER}));
    return gauge;
}

function resetTimeOf(limit) {
    return limit.resets_at ? GLib.DateTime.new_from_iso8601(limit.resets_at, null)?.to_local() ?? null : null;
}

// A window whose reset time has passed is empty again, whatever the last reading said.
function currentPercentOf(limit) {
    const resetTime = resetTimeOf(limit);
    if (resetTime && resetTime.compare(GLib.DateTime.new_now_local()) <= 0)
        return 0;
    return Math.round(limit.percent_used);
}

// Notification bodies may carry Pango markup; the notch shows them as one plain line.
function plainTextOf(text) {
    return (text ?? '')
        .replace(/<[^>]*>/g, '')
        .replace(/&(lt|gt|quot|apos|amp);/g, entity => MARKUP_ENTITIES[entity])
        .replace(/\s+/g, ' ')
        .trim();
}

function ageTextOf(datetime) {
    const ageSeconds = GLib.DateTime.new_now_local().difference(datetime) / 1e6;
    if (ageSeconds < 60)
        return 'now';
    if (ageSeconds < 3600)
        return `${Math.floor(ageSeconds / 60)}m`;
    if (ageSeconds < 86400)
        return `${Math.floor(ageSeconds / 3600)}h`;
    return datetime.to_local().format('%-d %b');
}

function durationTextOf(seconds) {
    const totalMinutes = Math.max(Math.round(seconds / 60), 1);
    const hours = Math.floor(totalMinutes / 60);
    return hours > 0 ? `${hours}h ${totalMinutes % 60}m` : `${totalMinutes}m`;
}

function batteryTimeTextOf(reading) {
    if (reading.isFull)
        return 'charged';
    if (reading.isCharging)
        return reading.secondsToFull > 0 ? `full in ${durationTextOf(reading.secondsToFull)}` : 'charging';
    if (reading.isPluggedIn)
        return 'plugged in';
    return reading.secondsToEmpty > 0 ? `${durationTextOf(reading.secondsToEmpty)} left` : '';
}

// GNOME's pop-ups carry no title for volume and brightness keys, so the icon tells which one it is.
function levelTitleOf(gicon, label) {
    if (label)
        return label;
    const iconName = gicon?.to_string() ?? '';
    if (iconName.includes('keyboard-brightness'))
        return 'Keyboard';
    if (iconName.includes('brightness'))
        return 'Brightness';
    if (iconName.includes('microphone'))
        return 'Microphone';
    return iconName.includes('audio-volume') ? 'Volume' : '';
}

function iconOf(notification) {
    return notification.gicon ?? notification.source?.icon ?? Gio.ThemedIcon.new(FALLBACK_NOTIFICATION_ICON);
}

function viewButtonOf(accessibleName, icon = null) {
    return new St.Button({
        style_class: 'notch-cc-button',
        accessible_name: accessibleName,
        can_focus: true,
        toggle_mode: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: icon,
    });
}

function dotOf(state) {
    return new St.Widget({
        style_class: 'notch-dot',
        style: `background-color: ${STATE_COLORS[state]};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

const NotchIsland = GObject.registerClass({
    Signals: {'expanded': {}, 'clear-notifications': {}, 'mode-changed': {}},
}, class NotchIsland extends St.Widget {
    _init(settings, updates, versionText) {
        super._init({
            style_class: 'notch-island',
            reactive: true,
            track_hover: true,
            clip_to_allocation: true,
            layout_manager: new Clutter.BinLayout(),
        });
        this._settings = settings;
        this._updates = updates;
        this._versionText = versionText;
        this._unreadCount = 0;
        this._newestUnread = null;
        this._isAlertDynamic = false;
        this._sessions = [];
        this._mode = 'compact';
        this._hasAlert = false;
        this._hasDevice = false;
        this._deviceTimeoutId = 0;
        this._deviceKind = 'headphones';
        this._deviceLevel = null;
        this._deviceSweep = 1;
        this._deviceSweepTimeline = null;
        this._headerMenus = [];
        this._alertTimeoutId = 0;
        this._hoverTimeoutId = 0;
        this._statsTimeoutId = 0;
        this._blinkTimeoutId = 0;
        this._stats = new SystemStats();
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._usage = null;
        this._isFetchingUsage = false;
        this._lastCliUsageAt = 0;
        this._usageCancellable = new Gio.Cancellable();
        this._hasStatusFile = false;
        this._cliPath = findCliPath();
        this._hasActivity = false;
        this._activityTimeoutId = 0;
        this._transfers = [];
        this._timerClock = new TimerClock();
        this._dragCancellable = null;
        this._dragUris = null;
        this._isDragOver = false;
        this._isDropOpen = false;
        this._viewButtonBeforeDrop = null;
        // Set by the extension once the notch is on the stage: the flared corners beside it.
        this.ears = null;

        this._buildCompact();
        this._buildAlert();
        this._buildActivity();
        this._buildDevice();
        this._buildSlim();
        this._buildExpanded();
        this._timerClock.connectObject(
            'changed', () => this._syncLiveChip(),
            'finished', (_clock, {title, detail}) => this._onTimerFinished(title, detail),
            this);
        this._watchDrags();
        this._interfaceSettings.connectObject('changed::color-scheme', () => this._syncPanelStyle(), this);
        this._settings.connectObject('changed', (_settings, key) => this._onSettingChanged(key), this);
        this._syncPanelStyle();
        this._applyMediaFeatures();
        if (this.isIsland)
            this.add_style_class_name('notch-shape-island');

        this._wallClock = new GnomeDesktop.WallClock({time_only: true});
        this._clockChangedId = this._wallClock.connect('notify::clock', () => this._updateClock());
        this._updateClock();

        this.connect('notify::hover', () => this._onHoverChanged());
        this.connect('destroy', () => this._onDestroy());
        if (this._restingMode() === 'slim')
            this._setMode('slim');
    }

    placeNow() {
        const [width, height] = this._sizeOf(this._mode);
        const monitor = Main.layoutManager.primaryMonitor;
        this.remove_all_transitions();
        this.set_position(monitor.x + Math.round((monitor.width - width) / 2), monitor.y + this._topGap());
        this.set_size(width, height);
        this._boxOf(this._mode).opacity = 255;
        this.ears?.setRadius(this._earRadius(this._mode));
    }

    // Whether the notch is resting as the thin strip; the extension shows GNOME's own clock while it does.
    get isSlim() {
        return this._mode === 'slim';
    }

    setSessions(sessions) {
        this._sessions = sessions;
        this._sessionsBox.destroy_all_children();
        if (sessions.length === 0)
            this._sessionsBox.add_child(new St.Label({style_class: 'notch-empty', text: 'No AI sessions'}));
        for (const session of sessions.slice(0, MAX_LISTED_SESSIONS)) {
            const row = new St.BoxLayout({style_class: 'notch-row'});
            row.add_child(dotOf(stateOf(session.status)));
            row.add_child(new St.Label({
                style_class: 'notch-session-name',
                text: nameOf(session),
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            row.add_child(new St.Label({
                style_class: 'notch-session-status',
                text: statusLabelOf(session.status) + (session.enabled ? '  ·  remote' : ''),
                y_align: Clutter.ActorAlign.CENTER,
            }));
            this._sessionsBox.add_child(row);
        }
        const states = this._settings.get('aiStatus') ? sessions.map(session => stateOf(session.status)) : [];
        this._setSummaryDot(['waiting', 'busy'].find(state => states.includes(state)));
        if (this._mode === 'expanded')
            this._resize();
    }

    get isOpen() {
        return this._mode === 'expanded';
    }

    // An action adds a button at the right, like "Get it" on the update alert. While the pointer is over such an
    // alert it stays as it is, so the button can be clicked, instead of the notch opening.
    showAlert({gicon, color, title, detail, seconds, isNotification = false, action = null}) {
        this._hasActivity = false;
        this._alertAction = action;
        this._alertActionButton.label = action?.label ?? '';
        this._alertActionButton.visible = action !== null;
        this._alertDetail.visible = Boolean(detail);
        this._clearTimeout('_activityTimeoutId');
        this._isAlertDynamic = isNotification && this._settings.get('alertDynamic');
        this._alertIcon.gicon = gicon;
        this._alertIcon.style = color ? `color: ${color};` : null;
        this._alertIcon.visible = !isNotification || this._settings.get('alertIcons');
        this._alertTitle.text = title;
        this._alertDetail.text = this._isAlertDynamic ? detail.slice(0, ALERT_DYNAMIC_MAX_CHARACTERS) : detail;
        this._fitAlertToContent();
        this._hasAlert = true;
        this._clearTimeout('_alertTimeoutId');
        this._alertTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            if (this._alertAction && this.hover && this._mode === 'alert')
                return GLib.SOURCE_CONTINUE;
            this._alertTimeoutId = 0;
            this._hasAlert = false;
            if (this._mode === 'alert')
                this._setMode(this._restingMode());
            return GLib.SOURCE_REMOVE;
        });
        const wasAlert = this._mode === 'alert';
        if (this._mode !== 'expanded')
            this._setMode('alert');
        if (wasAlert)
            this._resize();
        if (this._mode === 'alert')
            this._playAlertEntrance();
    }

    // A dynamic alert wraps its message over a few lines in a wider box; a plain one keeps a single short line.
    _fitAlertToContent() {
        const detailText = this._alertDetail.clutter_text;
        detailText.line_wrap = this._isAlertDynamic;
        detailText.ellipsize = this._isAlertDynamic ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
        this._alertBox.width = this._isAlertDynamic ? ALERT_DYNAMIC_WIDTH : this._alertAction ? ALERT_WIDTH : -1;
        this._alertTexts.x_expand = this._alertAction !== null;
        const textStyle = this._isAlertDynamic ? `max-width: ${ALERT_DYNAMIC_TEXT_WIDTH}px;` : null;
        this._alertTitle.style = textStyle;
        this._alertDetail.style = textStyle;
    }

    // How a pop-up arrives: it settles into place from above, from a smaller size, or with a bounce.
    _playAlertEntrance() {
        const animation = this._settings.get('alertAnimation');
        const box = this._alertBox;
        box.remove_all_transitions();
        box.set_pivot_point(0.5, 0.5);
        box.set({translation_y: 0, scale_x: 1, scale_y: 1});
        if (animation === 'smooth')
            return;
        if (animation === 'pop')
            box.set({scale_x: ALERT_POP_START_SCALE, scale_y: ALERT_POP_START_SCALE});
        else
            box.translation_y = -ALERT_ENTRANCE_OFFSET;
        box.ease({
            translation_y: 0,
            scale_x: 1,
            scale_y: 1,
            delay: RESIZE_MS / 2,
            duration: ALERT_ENTRANCE_MS,
            mode: {slide: Clutter.AnimationMode.EASE_OUT_CUBIC, pop: Clutter.AnimationMode.EASE_OUT_BACK, bounce: Clutter.AnimationMode.EASE_OUT_BOUNCE}[animation],
        });
    }

    // A short live activity in the closed pill: it widens a little, the icon pops in, and it goes back after a
    // moment. A new reading while it shows only updates the text and the level.
    showActivity({gicon, color = null, title = '', value = '', level = null, levelColor = null, seconds}) {
        const isShowing = this._mode === 'activity';
        this._activityIcon.gicon = gicon;
        this._activityIcon.style = color ? `color: ${color};` : null;
        this._activityTitle.text = title;
        this._activityValue.text = value;
        this._activityTrack.visible = level !== null;
        if (level !== null) {
            const fillWidth = Math.round(ACTIVITY_BAR_WIDTH * Math.min(Math.max(level, 0), 1));
            this._activityFill.style = levelColor ? `background-color: ${levelColor};` : null;
            this._activityFill.remove_all_transitions();
            if (isShowing)
                this._activityFill.ease({width: fillWidth, duration: LEVEL_EASE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            else
                this._activityFill.width = fillWidth;
        }
        this._hasActivity = true;
        this._clearTimeout('_activityTimeoutId');
        this._activityTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.round(seconds * 1000), () => {
            this._activityTimeoutId = 0;
            this._hasActivity = false;
            if (this._mode === 'activity')
                this._setMode(this._restingMode());
            return GLib.SOURCE_REMOVE;
        });
        if (this._mode !== 'expanded' && !isShowing) {
            this._setMode('activity');
            this._popActivityIcon();
        }
    }

    showLevel({gicon, label, level, maxLevel}) {
        this.showActivity({
            gicon: gicon ?? Gio.ThemedIcon.new('audio-volume-high-symbolic'),
            title: levelTitleOf(gicon, label),
            value: `${Math.round(level * 100)}%`,
            level: maxLevel > 0 ? level / maxLevel : level,
            seconds: OSD_SECONDS,
        });
    }

    // A Bluetooth audio device just connected: kind is 'earbuds', 'headphones' or 'speaker', battery a percentage or null.
    showDevice({name, kind, battery, seconds = DEVICE_POPUP_SECONDS}) {
        this._deviceKind = kind;
        this._deviceLevel = battery;
        this._deviceArt.queue_repaint();
        this._deviceName.text = name;
        const color = battery === null ? DEVICE_UNKNOWN_COLOR : battery <= DEVICE_LOW_PERCENT ? CRITICAL_COLOR : HEALTHY_COLOR;
        this._deviceColor = color;
        this._deviceValue.text = battery === null ? '\u2713' : String(battery);
        this._deviceValue.style = `color: ${color};`;
        this._hasDevice = true;
        this._clearTimeout('_deviceTimeoutId');
        this._deviceTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.round(seconds * 1000), () => {
            this._deviceTimeoutId = 0;
            this._hasDevice = false;
            if (this._mode === 'device')
                this._setMode(this._restingMode());
            return GLib.SOURCE_REMOVE;
        });
        if (this._mode !== 'expanded' && this._mode !== 'activity')
            this._setMode('device');
        if (this._mode === 'device')
            this._playDeviceEntrance();
    }

    // The picture pops in with a small turn, the words slide in, and the ring sweeps up to the battery level.
    _playDeviceEntrance() {
        const art = this._deviceArt;
        art.remove_all_transitions();
        art.set_pivot_point(0.5, 0.5);
        art.set({scale_x: 0.3, scale_y: 0.3, rotation_angle_z: -18});
        art.ease({scale_x: 1, scale_y: 1, rotation_angle_z: 0, delay: RESIZE_MS, duration: 620, mode: Clutter.AnimationMode.EASE_OUT_BACK});
        const texts = this._deviceTexts;
        texts.remove_all_transitions();
        texts.set({translation_x: -12, opacity: 0});
        texts.ease({translation_x: 0, opacity: 255, delay: RESIZE_MS + 100, duration: 360, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
        this._deviceValue.remove_all_transitions();
        this._deviceValue.opacity = 0;
        this._deviceValue.ease({opacity: 255, delay: RESIZE_MS + 500, duration: 300, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._deviceSweepTimeline?.stop();
        this._deviceSweep = 0;
        this._deviceRing.queue_repaint();
        const timeline = new Clutter.Timeline({actor: this._deviceRing, duration: DEVICE_SWEEP_MS, delay: RESIZE_MS + 120});
        timeline.set_progress_mode(Clutter.AnimationMode.EASE_OUT_CUBIC);
        timeline.connect('new-frame', () => {
            this._deviceSweep = timeline.get_progress();
            this._deviceRing.queue_repaint();
        });
        timeline.connect('completed', () => {
            this._deviceSweep = 1;
            this._deviceRing.queue_repaint();
        });
        this._deviceSweepTimeline = timeline;
        timeline.start();
    }

    _popActivityIcon() {
        const icon = this._activityIcon;
        icon.remove_all_transitions();
        icon.set_pivot_point(0.5, 0.5);
        icon.set_scale(0.3, 0.3);
        icon.ease({scale_x: 1, scale_y: 1, delay: RESIZE_MS, duration: ACTIVITY_POP_MS, mode: Clutter.AnimationMode.EASE_OUT_BACK});
    }

    _restingMode() {
        if (this._hasActivity)
            return 'activity';
        if (this._hasDevice)
            return 'device';
        if (this._hasAlert)
            return 'alert';
        // Chosen in Appearance: rest as the thin strip, the playing-music pill included; hovering opens the panel.
        return this._settings.get('slimStrip') ? 'slim' : 'compact';
    }

    setBattery(reading) {
        this._batteryBar.row.visible = reading !== null;
        if (!reading)
            return;
        const isLow = !reading.isPluggedIn && reading.percent <= LOW_BATTERY_LEVELS[0];
        const color = reading.isPluggedIn ? STATE_COLORS.idle : isLow ? CRITICAL_COLOR : null;
        this._setBarLevel(this._batteryBar, reading.percent, color);
        this._batteryTime.text = batteryTimeTextOf(reading);
    }

    setTransfers(transfers) {
        const countChanged = transfers.length !== this._transfers.length;
        this._transfers = transfers;
        this._transfersBox.destroy_all_children();
        for (const transfer of transfers) {
            const row = new St.BoxLayout({style_class: 'notch-row'});
            row.add_child(new St.Icon({
                style_class: 'notch-device-icon',
                gicon: transfer.gicon ?? Gio.ThemedIcon.new(TRANSFER_ICON),
                y_align: Clutter.ActorAlign.CENTER,
            }));
            row.add_child(new St.Label({style_class: 'notch-device-name', text: transfer.name, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
            if (transfer.progress !== null) {
                const track = new St.Widget({style_class: 'notch-bar-track', width: TRANSFER_BAR_WIDTH, y_align: Clutter.ActorAlign.CENTER});
                track.add_child(new St.Widget({style_class: 'notch-bar-fill', width: Math.round(TRANSFER_BAR_WIDTH * transfer.progress)}));
                row.add_child(track);
            }
            row.add_child(new St.Label({style_class: 'notch-stat-value', text: transfer.detail, y_align: Clutter.ActorAlign.CENTER}));
            this._transfersBox.add_child(row);
        }
        const hasTransfers = transfers.length > 0;
        this._transfersSeparator.visible = hasTransfers;
        this._transfersTitle.visible = hasTransfers;
        this._transfersBox.visible = hasTransfers;
        this._syncLiveChip();
        if (countChanged && this._mode === 'expanded')
            this._resize();
    }

    // The closed pill's left side shows one live thing: a running timer first, else the first transfer.
    _syncLiveChip() {
        const clock = this._timerClock;
        const transfer = this._transfers[0];
        let chip = null;
        this._liveChipDial.visible = clock.isActive;
        this._liveChipIcon.visible = !clock.isActive;
        if (clock.isActive) {
            const colorKey = clock.mode === 'pomodoro' ? clock.phase === 'focus' ? 'focus' : 'break' : clock.mode;
            chip = {iconName: TIMER_ICON, color: TIMER_COLORS[colorKey], text: clockTextOf(clock.displayMs), isPaused: !clock.isRunning};
            // A countdown's ring drains to its end; the stopwatch's fills once a minute.
            const elapsedMs = clock.elapsedMs;
            this._liveChipDial.update({
                color: chip.color,
                remaining: clock.progress !== null ? 1 - clock.progress : (elapsedMs % MINUTE_MS) / MINUTE_MS,
                elapsedMs,
                isRunning: clock.isRunning,
            });
        } else if (transfer) {
            const text = transfer.progress !== null ? `${Math.round(transfer.progress * 100)}%` : transfer.detail.split(' · ')[0];
            chip = {iconName: TRANSFER_ICON, color: STATE_COLORS.busy, text, isPaused: false};
        }
        this._liveChip.visible = chip !== null;
        this._mediaView.setPillCoverAllowed(chip === null);
        if (!chip)
            return;
        this._liveChipIcon.icon_name = chip.iconName;
        this._liveChipIcon.style = `color: ${chip.color};`;
        this._liveChipLabel.text = chip.text;
        this._liveChip.opacity = chip.isPaused ? PAUSED_CHIP_OPACITY : 255;
    }

    _onTimerFinished(title, detail) {
        this.showAlert({gicon: Gio.ThemedIcon.new(TIMER_ICON), color: TIMER_COLORS.timer, title, detail, seconds: CRITICAL_ALERT_SECONDS});
        global.display.get_sound_player().play_from_theme(TIMER_SOUND, title, null);
    }

    // Files dragged from an app open the notch on the shelf when they reach it, and land there when dropped.
    _watchDrags() {
        global.backend.get_dnd().connectObject(
            'dnd-enter', () => this._onDragBegin(),
            'dnd-position-change', (_dnd, x, y) => this._onDragMotion(x, y),
            'dnd-leave', () => this._onDragEnd(),
            this);
    }

    _onDragBegin() {
        this._dragCancellable?.cancel();
        this._dragCancellable = new Gio.Cancellable();
        this._dragUris = null;
        this._isDragOver = false;
    }

    _isDropPoint(x, y) {
        if (!this.visible)
            return false;
        const margin = this._mode === 'expanded' ? 0 : DROP_MARGIN;
        return x >= this.x - margin && x <= this.x + this.width + margin && y >= this.y && y <= this.y + this.height + margin;
    }

    _onDragMotion(x, y) {
        const isOver = this._isDropPoint(x, y);
        if (isOver === this._isDragOver)
            return;
        this._isDragOver = isOver;
        if (!isOver) {
            this._closeDrop();
            return;
        }
        if (this._dragUris !== null) {
            if (this._dragUris.length > 0)
                this._openDrop();
            return;
        }
        const cancellable = this._dragCancellable;
        if (!cancellable)
            return;
        this._dragUris = [];
        readDraggedUris(cancellable).then(uris => {
            if (cancellable.is_cancelled())
                return;
            this._dragUris = uris;
            if (uris.length > 0 && this._isDragOver)
                this._openDrop();
        }).catch(dragError => {
            if (!dragError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`Notch Island: reading the dragged files failed: ${dragError.message}`);
        });
    }

    _openDrop() {
        if (this._isDropOpen)
            return;
        this._isDropOpen = true;
        this._viewButtonBeforeDrop = this._viewButtons().find(button => button.checked) ?? null;
        this._shelfButton.checked = true;
        this._shelf.setDropActive(true);
        this._setMode('expanded');
    }

    _closeDrop() {
        if (!this._isDropOpen)
            return;
        this._isDropOpen = false;
        this._shelf.setDropActive(false);
        if (this._viewButtonBeforeDrop)
            this._viewButtonBeforeDrop.checked = true;
        else
            this._shelfButton.checked = false;
        this._onHoverChanged();
    }

    _onDragEnd() {
        const droppedUris = this._isDropOpen && this._isDragOver ? this._dragUris : null;
        this._dragCancellable?.cancel();
        this._dragCancellable = null;
        this._dragUris = null;
        this._isDragOver = false;
        if (!droppedUris) {
            this._closeDrop();
            return;
        }
        this._isDropOpen = false;
        this._shelf.setDropActive(false);
        const addedCount = this._shelf.addUris(droppedUris);
        this.showActivity({
            gicon: this._shelfIcon,
            title: addedCount > 0 ? `${addedCount} ${addedCount === 1 ? 'file' : 'files'} on the shelf` : 'Already on the shelf',
            value: `${this._shelf.count}`,
            seconds: SHELF_ACTIVITY_SECONDS,
        });
        this._onHoverChanged();
    }

    // The resting notch shows the unread count, the newest unread app's icon, or nothing, as chosen.
    _syncClosedBadge() {
        const badge = this._settings.get('closedBadge');
        const hasUnread = this._unreadCount > 0;
        this._unreadBadge.visible = hasUnread && badge === 'number';
        this._unreadBadge.text = this._unreadCount > 99 ? '99+' : String(this._unreadCount);
        this._unreadIcon.visible = hasUnread && badge === 'icon' && this._newestUnread !== null;
        if (this._newestUnread)
            this._unreadIcon.gicon = iconOf(this._newestUnread);
        this._resizeIfCompact();
    }

    setNotifications(notifications, unreadCount) {
        this._unreadCount = unreadCount;
        this._newestUnread = notifications.find(notification => !notification.acknowledged) ?? notifications[0] ?? null;
        this._syncClosedBadge();
        this._clearButton.visible = notifications.length > 0;
        this._notificationsBox.destroy_all_children();
        if (notifications.length === 0)
            this._notificationsBox.add_child(new St.Label({style_class: 'notch-empty', text: 'No notifications'}));
        for (const notification of notifications.slice(0, MAX_LISTED_NOTIFICATIONS))
            this._notificationsBox.add_child(this.notificationRowOf(notification));
        const hiddenCount = notifications.length - MAX_LISTED_NOTIFICATIONS;
        if (hiddenCount > 0) {
            this._notificationsBox.add_child(new St.Label({
                style_class: 'notch-empty',
                text: `+${hiddenCount} more, the bell shows them all`,
            }));
        }
        if (this._mode === 'expanded')
            this._resize();
    }

    notificationRowOf(notification) {
        const row = new St.BoxLayout({style_class: 'notch-notification', reactive: true, track_hover: true});
        const content = new St.BoxLayout({style_class: 'notch-notification-content', x_expand: true});
        if (this._settings.get('alertIcons')) {
            content.add_child(new St.Icon({
                style_class: 'notch-notification-icon',
                gicon: iconOf(notification),
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
        const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        const titleLine = new St.BoxLayout({style_class: 'notch-notification-title-line'});
        titleLine.add_child(new St.Label({
            style_class: 'notch-notification-title',
            text: plainTextOf(notification.title) || notification.source?.title || '',
            x_expand: true,
        }));
        titleLine.add_child(new St.Label({
            style_class: 'notch-notification-meta',
            text: [notification.source?.title, ageTextOf(notification.datetime)].filter(Boolean).join('  ·  '),
        }));
        texts.add_child(titleLine);
        const body = plainTextOf(notification.body);
        if (body)
            texts.add_child(new St.Label({style_class: 'notch-notification-body', text: body}));
        content.add_child(texts);

        const openButton = new St.Button({style_class: 'notch-notification-open', x_expand: true, child: content});
        openButton.connect('clicked', () => {
            this._setMode(this._restingMode());
            try {
                notification.activate();
            } catch (activateError) {
                console.warn(`Notch Island: opening a notification failed: ${activateError.message}`);
            }
        });
        const dismissButton = new St.Button({
            style_class: 'notch-dismiss',
            accessible_name: 'Dismiss',
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 12}),
        });
        dismissButton.connect('clicked', () => {
            try {
                notification.destroy(MessageTray.NotificationDestroyedReason.DISMISSED);
            } catch (dismissError) {
                console.warn(`Notch Island: dismissing a notification failed: ${dismissError.message}`);
            }
        });
        row.add_child(openButton);
        row.add_child(dismissButton);
        return row;
    }

    // The thin strip shows nothing; an empty box keeps it in step with the other modes' fades.
    _buildSlim() {
        this._slimBox = new St.Widget({visible: false});
        this.add_child(this._slimBox);
    }

    _buildCompact() {
        this._compactBox = new St.BoxLayout({
            style_class: 'notch-compact',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._summaryDot = dotOf('unknown');
        this._summaryDot.visible = false;
        this._compactTime = new St.Label({style_class: 'notch-time', y_align: Clutter.ActorAlign.CENTER});
        this._unreadBadge = new St.Label({style_class: 'notch-badge', y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._unreadIcon = new St.Icon({style_class: 'notch-unread-icon', icon_size: 14, y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._compactBox.add_child(this._summaryDot);
        this._compactBox.add_child(this._compactTime);
        this._compactBox.add_child(this._unreadBadge);
        this._compactBox.add_child(this._unreadIcon);
        this.add_child(this._compactBox);
    }

    _buildAlert() {
        this._alertBox = new St.BoxLayout({
            style_class: 'notch-alert',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._alertIcon = new St.Icon({style_class: 'notch-alert-icon', y_align: Clutter.ActorAlign.CENTER});
        this._alertTexts = new St.BoxLayout({...VERTICAL, y_align: Clutter.ActorAlign.CENTER});
        this._alertTitle = new St.Label({style_class: 'notch-alert-title'});
        this._alertDetail = new St.Label({style_class: 'notch-alert-detail'});
        this._alertTexts.add_child(this._alertTitle);
        this._alertTexts.add_child(this._alertDetail);
        this._alertAction = null;
        this._alertActionButton = new St.Button({
            style_class: 'notch-alert-action',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._alertActionButton.connect('clicked', () => {
            const action = this._alertAction;
            this._alertAction = null;
            this._clearTimeout('_alertTimeoutId');
            this._hasAlert = false;
            if (this._mode === 'alert')
                this._setMode(this._restingMode());
            action?.onClick();
        });
        this._alertBox.add_child(this._alertIcon);
        this._alertBox.add_child(this._alertTexts);
        this._alertBox.add_child(this._alertActionButton);
        this.add_child(this._alertBox);
    }

    _buildActivity() {
        this._activityBox = new St.BoxLayout({
            style_class: 'notch-activity',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._activityIcon = new St.Icon({style_class: 'notch-activity-icon', y_align: Clutter.ActorAlign.CENTER});
        this._activityTitle = new St.Label({style_class: 'notch-activity-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._activityTrack = new St.Widget({style_class: 'notch-bar-track', width: ACTIVITY_BAR_WIDTH, y_align: Clutter.ActorAlign.CENTER});
        this._activityFill = new St.Widget({style_class: 'notch-bar-fill', width: 0});
        this._activityTrack.add_child(this._activityFill);
        this._activityValue = new St.Label({style_class: 'notch-activity-value', y_align: Clutter.ActorAlign.CENTER});
        this._activityBox.add_child(this._activityIcon);
        this._activityBox.add_child(this._activityTitle);
        this._activityBox.add_child(this._activityTrack);
        this._activityBox.add_child(this._activityValue);
        this.add_child(this._activityBox);
    }

    _buildExpanded() {
        this._expandedBox = new St.BoxLayout({
            style_class: 'notch-expanded',
            ...VERTICAL,
            width: this._panelWidth(),
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            visible: false,
        });

        const header = new St.BoxLayout({style_class: 'notch-header'});
        this._bigTime = new St.Label({style_class: 'notch-big-time', y_align: Clutter.ActorAlign.CENTER});
        // With every header button showing, the date gives up room first; the time is never cut.
        this._bigTime.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._dateLabel = new St.Label({
            style_class: 'notch-date',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        // Clicking the time in the media card or the settings leads back to the notch home.
        this._homeButton = new St.Button({
            style_class: 'notch-home-button',
            accessible_name: 'Home',
            can_focus: true,
            reactive: false,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._bigTime,
        });
        this._homeButton.connect('clicked', () => {
            for (const button of this._viewButtons())
                button.checked = false;
        });
        header.add_child(this._homeButton);
        header.add_child(this._dateLabel);
        this._header = header;

        const body = new St.BoxLayout({style_class: 'notch-body'});
        this._calendar = new Calendar.Calendar();
        this._calendar.setEventSource(new Calendar.EmptyEventSource());
        const side = new St.BoxLayout({style_class: 'notch-side', ...VERTICAL, x_expand: true});
        this._sessionsTitle = new St.Label({style_class: 'notch-section-title', text: 'AI SESSIONS'});
        side.add_child(this._sessionsTitle);
        this._sessionsBox = new St.BoxLayout({style_class: 'notch-sessions', ...VERTICAL});
        side.add_child(this._sessionsBox);
        // Thin lines part the side sections; each shows only when there is a section above it.
        this._usageSeparator = new St.Widget({style_class: 'notch-separator', x_expand: true});
        side.add_child(this._usageSeparator);
        // The title row carries when the numbers were read and a button that reads them again now.
        this._usageTitle = new St.BoxLayout({style_class: 'notch-usage-header'});
        this._usageTitle.add_child(new St.Label({
            style_class: 'notch-section-title',
            text: 'AI USAGE',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._usageUpdatedLabel = new St.Label({style_class: 'notch-reset', y_align: Clutter.ActorAlign.CENTER});
        this._usageTitle.add_child(this._usageUpdatedLabel);
        this._usageReloadButton = new St.Button({
            style_class: 'notch-dismiss notch-usage-reload',
            accessible_name: 'Check AI usage now',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'view-refresh-symbolic', icon_size: 12}),
        });
        this._usageReloadButton.connect('clicked', () => this._refreshUsage());
        this._usageTitle.add_child(this._usageReloadButton);
        side.add_child(this._usageTitle);
        this._usageBox = new St.BoxLayout({style_class: 'notch-usage', ...VERTICAL});
        side.add_child(this._usageBox);
        this._systemSeparator = new St.Widget({style_class: 'notch-separator', x_expand: true});
        side.add_child(this._systemSeparator);
        this._syncAiSections();
        side.add_child(new St.Label({style_class: 'notch-section-title', text: 'SYSTEM'}));
        this._cpuBar = this._buildBarRow(side, 'CPU');
        this._memoryBar = this._buildBarRow(side, 'RAM');
        this._batteryBar = this._buildBarRow(side, 'BAT');
        this._batteryTime = new St.Label({style_class: 'notch-reset', y_align: Clutter.ActorAlign.CENTER});
        this._batteryBar.row.add_child(this._batteryTime);
        this._batteryBar.row.visible = false;
        this._networkLabel = new St.Label({style_class: 'notch-network'});
        side.add_child(this._networkLabel);
        this._transfersSeparator = new St.Widget({style_class: 'notch-separator', x_expand: true, visible: false});
        side.add_child(this._transfersSeparator);
        this._transfersTitle = new St.Label({style_class: 'notch-section-title', text: 'TRANSFERS', visible: false});
        side.add_child(this._transfersTitle);
        this._transfersBox = new St.BoxLayout({style_class: 'notch-devices', ...VERTICAL, visible: false});
        side.add_child(this._transfersBox);
        body.add_child(this._calendar);
        body.add_child(side);

        const notificationsHeader = new St.BoxLayout({style_class: 'notch-notifications-header'});
        notificationsHeader.add_child(new St.Label({
            style_class: 'notch-section-title',
            text: 'NOTIFICATIONS',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._clearButton = new St.Button({
            style_class: 'notch-text-button',
            label: 'Clear',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._clearButton.connect('clicked', () => this.emit('clear-notifications'));
        notificationsHeader.add_child(this._clearButton);
        this._notificationsBox = new St.BoxLayout({style_class: 'notch-notifications', ...VERTICAL});
        this._overviewBox = new St.BoxLayout({style_class: 'notch-overview', ...VERTICAL});
        this._overviewBox.add_child(body);
        this._overviewBox.add_child(notificationsHeader);
        this._overviewBox.add_child(this._notificationsBox);

        this._mediaView = new MediaView();
        this._mediaButton = viewButtonOf('Media', new St.Icon({style_class: 'notch-cc-button-icon', icon_name: 'audio-x-generic-symbolic', icon_size: 16}));
        this._timerView = new TimerView(this._timerClock);
        this._timerButton = viewButtonOf('Timer', new St.Icon({style_class: 'notch-cc-button-icon', icon_name: TIMER_ICON, icon_size: 16}));
        this._shelf = new FileShelf();
        this._shelfButton = viewButtonOf('Shelf');
        this._shelfButton.visible = false;
        this._shelf.connect('items-changed', () => this._syncShelfButton());
        this._shelf.connect('copied', (_shelf, count) => this.showActivity({
            gicon: Gio.ThemedIcon.new('edit-copy-symbolic'),
            title: `${count === 1 ? 'File' : `${count} files`} copied, paste anywhere`,
            seconds: SHELF_ACTIVITY_SECONDS,
        }));
        this._customiseView = new CustomiseView(this._settings, this._updates, this._versionText);
        this._customiseButton = viewButtonOf('Customise');
        // The media card, timer, shelf and settings each fill the panel, so opening one closes the others.
        this._views = new Map([
            [this._mediaButton, this._mediaView],
            [this._timerButton, this._timerView],
            [this._shelfButton, this._shelf],
            [this._customiseButton, this._customiseView],
        ]);

        this._expandedBox.add_child(header);
        this._expandedBox.add_child(this._overviewBox);
        for (const [button, view] of this._views) {
            view.visible = false;
            this._expandedBox.add_child(view);
            view.connect('layout-changed', () => {
                if (this._mode === 'expanded')
                    this._resize();
            });
            button.connect('notify::checked', () => {
                if (button.checked) {
                    for (const otherButton of this._views.keys()) {
                        if (otherButton !== button)
                            otherButton.checked = false;
                    }
                }
                this._syncView();
                this._syncShelfButton();
                if (this._mode === 'expanded')
                    this._resize();
            });
        }
        this.add_child(this._expandedBox);
        // The blurred cover sits under every box and fades in with the expanded panel.
        this.insert_child_at_index(this._mediaView.backdrop, 0);
        this.insert_child_at_index(this._mediaView.particles, 1);
        for (const layer of [this._mediaView.backdrop, this._mediaView.particles])
            this._expandedBox.bind_property('opacity', layer, 'opacity', GObject.BindingFlags.SYNC_CREATE);
        // While music plays, the closed pill shows a small equaliser at its right edge, on its own layer so the
        // time stays put; the pill widens when the time and a badge would reach it.
        this._compactOverlay = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
        const equalizer = this._mediaView.equalizer;
        equalizer.set({x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.END, translation_x: -PILL_EDGE_INSET});
        // The closed pill grows when the time, badge and equaliser need more room than the chosen size.
        for (const sizeSignal of ['notify::width', 'notify::visible'])
            equalizer.connect(sizeSignal, () => this._resizeIfCompact());
        this._compactBox.connect('notify::width', () => this._resizeIfCompact());
        this._compactOverlay.add_child(equalizer);
        // A running timer or a transfer sits on the other side of the time, mirroring the equaliser.
        this._liveChip = new St.BoxLayout({
            style_class: 'notch-live-chip',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._liveChipIcon = new St.Icon({style_class: 'notch-live-chip-icon', icon_size: 12, y_align: Clutter.ActorAlign.CENTER});
        this._liveChipLabel = new St.Label({style_class: 'notch-live-chip-label', y_align: Clutter.ActorAlign.CENTER});
        this._liveChipDial = new TimerDial();
        this._liveChip.add_child(this._liveChipDial);
        this._liveChip.add_child(this._liveChipIcon);
        this._liveChip.add_child(this._liveChipLabel);
        const placeLiveChip = () => {
            this._liveChip.translation_x = -Math.round(this._compactBox.width / 2 + EQUALIZER_GAP + this._liveChip.width / 2);
        };
        this._compactBox.connect('notify::width', placeLiveChip);
        this._liveChip.connect('notify::width', placeLiveChip);
        for (const sizeSignal of ['notify::width', 'notify::visible'])
            this._liveChip.connect(sizeSignal, () => this._resizeIfCompact());
        this._compactOverlay.add_child(this._liveChip);
        // While music plays and the left side is free, the track's small cover sits at the pill's left edge.
        const pillCover = this._mediaView.pillCover;
        pillCover.set({x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.START, translation_x: PILL_EDGE_INSET});
        for (const sizeSignal of ['notify::width', 'notify::visible'])
            pillCover.connect(sizeSignal, () => this._resizeIfCompact());
        this._compactOverlay.add_child(pillCover);
        this._mediaView.connect('look-changed', () => this._syncNotchColor());
        this._mediaView.connect('lyrics-toggled', (_view, isShown) => this._settings.set('lyrics', isShown));
        this.add_child(this._compactOverlay);
        this._compactBox.bind_property('opacity', this._compactOverlay, 'opacity', GObject.BindingFlags.SYNC_CREATE);
    }

    addViewButtons(shelfIconPath) {
        this._shelfIcon = Gio.icon_new_for_string(shelfIconPath);
        this._shelfButton.child = new St.Icon({style_class: 'notch-cc-button-icon', gicon: this._shelfIcon, icon_size: 16});
        this._header.add_child(this._mediaButton);
        this._header.add_child(this._timerButton);
        this._header.add_child(this._shelfButton);
    }

    addCustomiseButton(iconPath) {
        this._customiseButton.child = new St.Icon({style_class: 'notch-cc-button-icon', gicon: Gio.icon_new_for_string(iconPath), icon_size: 16});
        this._header.add_child(this._customiseButton);
    }

    _viewButtons() {
        return [...this._views.keys()];
    }

    // The shelf button shows only while the shelf holds files or is open.
    _syncShelfButton() {
        this._shelfButton.visible = this._shelf.count > 0 || this._shelfButton.checked;
    }

    // The music, timer, shelf and gear buttons swap the calendar, stats and notifications for their own screen
    // until they are clicked again.
    _syncView() {
        const showsMedia = this._mediaButton.checked;
        const showsView = this._viewButtons().some(button => button.checked);
        const isMediaOnScreen = showsMedia && this._mode === 'expanded';
        this._overviewBox.visible = !showsView;
        for (const [button, view] of this._views)
            view.visible = button.checked;
        this._expandedBox.width = this._panelWidth();
        this._syncDate();
        this._homeButton.reactive = showsView;
        this._mediaView.backdrop.visible = isMediaOnScreen;
        this._mediaView.particles.visible = isMediaOnScreen;
        this._mediaView.setActive(isMediaOnScreen);
        this._syncPanelStyle();
    }

    // Header icons with a dropdown share one menu manager, and every popup lines up with the header's right edge.
    addHeaderMenu(button) {
        button.add_style_class_name('notch-cc-button');
        button.container.y_align = Clutter.ActorAlign.CENTER;
        this._header.add_child(button.container);
        this._menuManager ??= new PopupMenu.PopupMenuManager(this._header);
        this._menuManager.addMenu(button.menu);
        this._headerMenus.push(button.menu);
        button.menu.connectObject('open-state-changed', (menu, isOpen) => {
            if (isOpen)
                menu._boxPointer.setPosition(this._header, 1.0);
            else
                this._onHoverChanged();
        }, this);
    }

    // The bar stretches over the room the column has, so names, bars and values line up at any panel width.
    _buildBarRow(parent, name) {
        const row = new St.BoxLayout({style_class: 'notch-row'});
        const track = new St.Widget({style_class: 'notch-bar-track', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        const fill = new St.Widget({style_class: 'notch-bar-fill', width: 0});
        const valueLabel = new St.Label({style_class: 'notch-stat-value', y_align: Clutter.ActorAlign.CENTER});
        track.add_child(fill);
        row.add_child(new St.Label({style_class: 'notch-stat-name', text: name, y_align: Clutter.ActorAlign.CENTER}));
        row.add_child(track);
        row.add_child(valueLabel);
        parent.add_child(row);
        const bar = {row, track, fill, valueLabel, fraction: 0};
        track.connect('notify::width', () => this._paintBarFill(bar));
        return bar;
    }

    _paintBarFill(bar) {
        bar.fill.width = Math.round(bar.track.width * bar.fraction);
    }

    _setBarLevel(bar, percent, color) {
        bar.fraction = Math.min(Math.max(percent, 0), 100) / 100;
        this._paintBarFill(bar);
        bar.fill.style = color ? `background-color: ${color};` : null;
        bar.valueLabel.text = `${percent}%`;
    }

    _setBar(bar, percent) {
        this._setBarLevel(bar, percent, percentColorOf(percent));
    }

    offerUsage(usage) {
        if (usage?.limits?.length)
            this.setUsage(this._mergedUsage(usage));
    }

    // Readings merge window by window, each keeping its own time (its read_at, else the report's): a report
    // that leaves a window out never hides it, and an older reading never overwrites a newer one.
    _mergedUsage(usage) {
        const reportedAt = usage.updated_at ?? 0;
        const limitsByLabel = new Map((this._usage?.limits ?? []).map(limit => [usageLabelOf(limit), limit]));
        for (const limit of usage.limits) {
            const label = usageLabelOf(limit);
            const readAt = limit.read_at ?? reportedAt;
            if (readAt >= (limitsByLabel.get(label)?.read_at ?? 0))
                limitsByLabel.set(label, {...limit, read_at: readAt});
        }
        return {limits: [...limitsByLabel.values()], updated_at: Math.max(reportedAt, this._usage?.updated_at ?? 0)};
    }

    setUsage(usage) {
        this._usage = usage;
        this._usageBox.destroy_all_children();
        // Only the session and the all-models weekly limit show, session first; per-model weekly limits are left out.
        const limits = (usage?.limits ?? [])
            .filter(limit => USAGE_ORDER.includes(usageLabelOf(limit)))
            .sort((first, second) => USAGE_ORDER.indexOf(usageLabelOf(first)) - USAGE_ORDER.indexOf(usageLabelOf(second)));
        this._syncUsageHeader();
        if (limits.length === 0) {
            this._usageBox.add_child(new St.Label({
                style_class: 'notch-empty',
                text: this._isFetchingUsage ? 'Checking usage...' : 'No usage reading yet',
            }));
        }
        // The session and weekly limits are rings side by side, each with its renewal time or date under it.
        const gauges = new St.BoxLayout({style_class: 'notch-gauges', x_expand: true});
        gauges.layout_manager.homogeneous = true;
        for (const limit of limits)
            gauges.add_child(usageGaugeOf(usageLabelOf(limit), currentPercentOf(limit), this._resetTextOf(limit)));
        if (limits.length > 0)
            this._usageBox.add_child(gauges);
        if (this._mode === 'expanded')
            this._resize();
    }

    setStatusAvailable(isAvailable) {
        this._hasStatusFile = isAvailable;
        this._syncAiSections();
    }

    // Machines without the AI agent tools never see these sections, and nothing is spawned for them.
    _syncAiSections() {
        const isEnabled = this._settings.get('aiStatus');
        const showsSessions = isEnabled && this._hasStatusFile;
        const showsUsage = isEnabled && (this._hasStatusFile || this._cliPath !== null);
        this._sessionsTitle.visible = showsSessions;
        this._sessionsBox.visible = showsSessions;
        this._usageTitle.visible = showsUsage;
        this._usageBox.visible = showsUsage;
        this._usageSeparator.visible = showsSessions && showsUsage;
        this._systemSeparator.visible = showsSessions || showsUsage;
    }

    // Keyed on the last CLI reading, not on the bot's reports: those can carry only some windows.
    _refreshUsageIfStale() {
        if (Date.now() / 1000 - this._lastCliUsageAt >= USAGE_MAX_AGE_SECONDS)
            this._refreshUsage();
    }

    _refreshUsage() {
        if (!this._settings.get('aiStatus') || !this._cliPath || this._isFetchingUsage)
            return;
        this._isFetchingUsage = true;
        this.setUsage(this._usage);
        fetchCliUsage(this._cliPath, this._usageCancellable).then(usage => {
            if (this._usageCancellable.is_cancelled())
                return;
            this._isFetchingUsage = false;
            this._lastCliUsageAt = Date.now() / 1000;
            this.setUsage(usage ? this._mergedUsage(usage) : this._usage);
        }).catch(fetchError => {
            if (this._usageCancellable.is_cancelled())
                return;
            this._isFetchingUsage = false;
            this.setUsage(this._usage);
            console.warn(`Notch Island: reading AI usage failed: ${fetchError.message}`);
        });
    }

    _syncUsageHeader() {
        this._usageReloadButton.reactive = !this._isFetchingUsage;
        this._usageReloadButton.opacity = this._isFetchingUsage ? 90 : 255;
        const updatedAt = this._usage?.updated_at ?? 0;
        const timeFormat = this._interfaceSettings.get_string('clock-format') === '24h' ? '%H:%M' : '%-l:%M %p';
        this._usageUpdatedLabel.text = this._isFetchingUsage
            ? 'checking...'
            : updatedAt ? `updated ${GLib.DateTime.new_from_unix_local(updatedAt).format(timeFormat)}` : '';
    }

    // When the limit renews, without the word reset: the session shows only its time, the weekly limit only its date.
    _resetTextOf(limit) {
        if (limit.idle)
            return 'starts with your next message';
        const isWeekly = limit.kind === 'seven_day';
        // The CLI's own reset text ends in a time zone, such as "(Asia/Calcutta)", that only takes room.
        if (limit.reset_text) {
            const text = limit.reset_text.replace(/\s*\([^)]*\)\s*$/, '').replace(/^resets\s+/i, '');
            return isWeekly ? text.replace(/\s*(?:,|\bat\b)\s*\d{1,2}(?::\d{2})?\s*[ap]m?$/i, '') : text;
        }
        const resetTime = resetTimeOf(limit);
        if (!resetTime || resetTime.compare(GLib.DateTime.new_now_local()) <= 0)
            return '';
        const timeFormat = this._interfaceSettings.get_string('clock-format') === '24h' ? '%H:%M' : '%-l:%M %p';
        return resetTime.format(isWeekly ? '%-d %b' : timeFormat);
    }

    async _updateStats() {
        try {
            const sample = await this._stats.sample(this._usageCancellable);
            if (this._usageCancellable.is_cancelled())
                return;
            this._setBar(this._cpuBar, sample.cpuPercent);
            this._setBar(this._memoryBar, sample.memoryPercent);
            this._networkLabel.text = `Down ${rateText(sample.downBytesPerSecond)}    Up ${rateText(sample.upBytesPerSecond)}`;
        } catch (statsError) {
            if (!this._usageCancellable.is_cancelled())
                console.warn(`Notch Island: reading system stats failed: ${statsError.message}`);
        }
    }

    _updateClock() {
        this._compactTime.text = this._wallClock.clock;
        this._bigTime.text = this._wallClock.clock;
        this._syncDate();
        // Reset times only need refreshing where they are seen; expanding the panel rebuilds them.
        if (this._mode === 'expanded')
            this.setUsage(this._usage);
    }

    // The narrower music panel shows the short date, so it fits beside the header buttons.
    _syncDate() {
        const dateFormat = this._mediaButton.checked ? '%a %-d %b' : '%A, %-d %B';
        this._dateLabel.text = GLib.DateTime.new_now_local().format(dateFormat);
    }

    // A timed blink repaints about once a second; an endless ease kept the shell redrawing every frame.
    _setSummaryDot(state) {
        this._clearTimeout('_blinkTimeoutId');
        this._summaryDot.opacity = 255;
        this._summaryDot.visible = state !== undefined;
        if (state === undefined)
            return;
        this._summaryDot.style = `background-color: ${STATE_COLORS[state]};`;
        if (state === 'busy') {
            this._blinkTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BUSY_BLINK_MS, () => {
                this._summaryDot.opacity = this._summaryDot.opacity === 255 ? 70 : 255;
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _buildDevice() {
        this._deviceBox = new St.BoxLayout({
            style_class: 'notch-device',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._deviceArt = new St.DrawingArea({width: ART_WIDTH, height: ART_HEIGHT, y_align: Clutter.ActorAlign.CENTER});
        this._deviceArt.connect('repaint', area => {
            const cr = area.get_context();
            paintDevice(cr, this._deviceKind);
            cr.$dispose();
        });
        this._deviceTexts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._deviceTexts.add_child(new St.Label({style_class: 'notch-device-status', text: 'Connected'}));
        this._deviceName = new St.Label({style_class: 'notch-device-name'});
        this._deviceName.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._deviceTexts.add_child(this._deviceName);
        this._deviceRing = new St.DrawingArea({width: DEVICE_RING_SIZE, height: DEVICE_RING_SIZE});
        this._deviceRing.connect('repaint', area => {
            const cr = area.get_context();
            const [width, height] = area.get_surface_size();
            const radius = (Math.min(width, height) - DEVICE_RING_LINE) / 2;
            const [red, green, blue] = [1, 3, 5].map(offset => Number.parseInt((this._deviceColor ?? HEALTHY_COLOR).slice(offset, offset + 2), 16) / 255);
            cr.setLineWidth(DEVICE_RING_LINE);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setSourceRGBA(red, green, blue, 0.31);
            cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
            cr.stroke();
            const level = (this._deviceLevel === null ? 1 : Math.min(Math.max(this._deviceLevel, 0), 100) / 100) * this._deviceSweep;
            if (level > 0.001) {
                cr.setSourceRGBA(red, green, blue, 1);
                cr.arc(width / 2, height / 2, radius, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * level);
                cr.stroke();
            }
            cr.$dispose();
        });
        this._deviceValue = new St.Label({style_class: 'notch-device-value', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        const gauge = new St.Widget({layout_manager: new Clutter.BinLayout(), y_align: Clutter.ActorAlign.CENTER});
        gauge.add_child(this._deviceRing);
        gauge.add_child(this._deviceValue);
        this._deviceBox.add_child(this._deviceArt);
        this._deviceBox.add_child(this._deviceTexts);
        this._deviceBox.add_child(gauge);
        this.add_child(this._deviceBox);
    }

    _boxOf(mode) {
        return {slim: this._slimBox, compact: this._compactBox, alert: this._alertBox, activity: this._activityBox, device: this._deviceBox, expanded: this._expandedBox}[mode];
    }

    _sizeOf(mode) {
        const panelHeight = Main.panel.height;
        if (mode === 'slim')
            return [Math.round(PILL_WIDTHS[this._settings.get('pillSize')] * SLIM_WIDTH_SHARE), SLIM_HEIGHT];
        if (mode === 'compact')
            return [this._pillWidth(), panelHeight];
        if (mode === 'alert')
            return this._alertSize(panelHeight);
        if (mode === 'activity')
            return [Math.max(ACTIVITY_WIDTH, this._pillWidth()), panelHeight];
        if (mode === 'device')
            return [DEVICE_WIDTH, Math.max(DEVICE_HEIGHT, panelHeight)];
        const panelWidth = this._panelWidth();
        const [, naturalHeight] = this._expandedBox.get_preferred_height(panelWidth);
        return [panelWidth, Math.ceil(naturalHeight)];
    }

    get isIsland() {
        return this._settings.get('shape') === 'island';
    }

    // The thin strip hugs the top edge in both shapes, so it stays clear of the panel's clock under it.
    _topGap() {
        return this.isIsland && this._mode !== 'slim' ? ISLAND_GAP : 0;
    }

    // The island has rounded corners on every side and no flared corners beside it.
    _syncShape() {
        if (this.isIsland)
            this.add_style_class_name('notch-shape-island');
        else
            this.remove_style_class_name('notch-shape-island');
        this.ears?.sync();
        this._resize();
    }

    _alertSize(panelHeight) {
        if (!this._isAlertDynamic)
            return [ALERT_WIDTH, Math.max(ALERT_HEIGHT, panelHeight)];
        const [, naturalHeight] = this._alertBox.get_preferred_height(ALERT_DYNAMIC_WIDTH);
        return [ALERT_DYNAMIC_WIDTH, Math.max(ALERT_HEIGHT, panelHeight, Math.ceil(naturalHeight))];
    }

    _panelWidth() {
        return this._mediaButton?.checked ? MEDIA_PANEL_WIDTH : PANEL_WIDTHS[this._settings.get('panelWidth')];
    }

    _pillWidth() {
        const [, contentWidth] = this._compactBox.get_preferred_width(-1);
        const equalizer = this._mediaView.equalizer;
        const equalizerSide = equalizer.visible ? EQUALIZER_GAP + equalizer.get_preferred_width(-1)[1] : 0;
        const chipSide = this._liveChip.visible ? EQUALIZER_GAP + this._liveChip.get_preferred_width(-1)[1] : 0;
        const pillCover = this._mediaView.pillCover;
        const coverSide = pillCover.visible ? EQUALIZER_GAP + pillCover.get_preferred_width(-1)[1] : 0;
        const sideSpace = 2 * Math.max(equalizerSide, chipSide, coverSide);
        return Math.max(PILL_WIDTHS[this._settings.get('pillSize')], Math.ceil(contentWidth + sideSpace + 2 * PILL_PADDING));
    }

    _resizeIfCompact() {
        if (this._mode === 'compact')
            this._resize();
    }

    _onSettingChanged(key) {
        if (key === 'panelStyle') {
            this._syncPanelStyle();
        } else if (key === 'shape') {
            this._syncShape();
        } else if (key === 'pillSize') {
            if (this._mode === 'compact' || this._mode === 'slim')
                this._resize();
        } else if (key === 'slimStrip') {
            if (this._mode === 'compact' || this._mode === 'slim')
                this._setMode(this._restingMode());
        } else if (key === 'panelWidth') {
            this._expandedBox.width = this._panelWidth();
            if (this._mode === 'expanded')
                this._resize();
        } else if (key === 'aiStatus') {
            this._syncAiSections();
            this.setSessions(this._sessions);
            this._refreshUsageIfStale();
        } else if (key === 'closedBadge') {
            this._syncClosedBadge();
        } else if (MEDIA_SETTINGS.includes(key)) {
            this._applyMediaFeatures();
        }
    }

    _applyMediaFeatures() {
        this._mediaView.setFeatures({
            lyrics: this._settings.get('lyrics'),
            particles: this._settings.get('particles'),
            equalizer: this._settings.get('equalizer'),
        });
        this._mediaView.setLook({progressStyle: this._settings.get('progressStyle'), backdrop: this._settings.get('mediaBackdrop')});
        this._mediaView.particles.setLook({size: this._settings.get('particleSize'), color: this._settings.get('particleColor'), accent: this._settings.get('accent')});
        this._mediaView.setEqualizerLook({
            style: this._settings.get('equalizerStyle'),
            size: this._settings.get('equalizerSize'),
            speed: this._settings.get('equalizerSpeed'),
        });
    }

    _setMode(mode) {
        if (mode === this._mode)
            return;
        this._mode = mode;
        for (const boxMode of ['slim', 'compact', 'alert', 'activity', 'device', 'expanded']) {
            const box = this._boxOf(boxMode);
            box.remove_all_transitions();
            box.set({translation_y: 0, scale_x: 1, scale_y: 1});
            box.visible = boxMode === mode;
        }
        this._boxOf(mode).opacity = 0;
        this._compactOverlay.visible = mode === 'compact';
        if (mode === 'slim' || mode === 'compact' || mode === 'activity')
            this.remove_style_class_name('notch-open');
        else
            this.add_style_class_name('notch-open');
        if (mode === 'slim')
            this.add_style_class_name('notch-slim');
        else
            this.remove_style_class_name('notch-slim');
        this.ears?.setRadius(this._earRadius(mode));
        this.emit('mode-changed');
        if (mode === 'expanded') {
            this._calendar.setDate(new Date());
            this._cliPath = findCliPath();
            this._syncAiSections();
            this.setUsage(this._usage);
            this._refreshUsageIfStale();
            this.emit('expanded');
            this._updateStats();
            this._statsTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, STATS_INTERVAL_SECONDS, () => {
                this._updateStats();
                return GLib.SOURCE_CONTINUE;
            });
        } else {
            this._clearTimeout('_statsTimeoutId');
        }
        this._syncView();
        this._resize();
    }

    _earRadius(mode) {
        if (mode === 'slim')
            return SLIM_EAR;
        return mode === 'compact' || mode === 'activity' ? COMPACT_EAR : OPEN_EAR;
    }

    _resize() {
        const [width, height] = this._sizeOf(this._mode);
        const monitor = Main.layoutManager.primaryMonitor;
        const shownBox = this._boxOf(this._mode);
        this.ease({
            x: monitor.x + Math.round((monitor.width - width) / 2),
            y: monitor.y + this._topGap(),
            width,
            height,
            duration: RESIZE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => shownBox.ease({opacity: 255, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD}),
        });
    }

    _onHoverChanged() {
        this._clearTimeout('_hoverTimeoutId');
        const delay = this.hover ? EXPAND_DELAY_MS : COLLAPSE_DELAY_MS;
        this._hoverTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._hoverTimeoutId = 0;
            if (this.hover && this._alertAction && this._mode === 'alert' && !this._isDropOpen)
                return GLib.SOURCE_REMOVE;
            if (this.hover || this._isDropOpen || this._headerMenus.some(menu => menu.isOpen))
                this._setMode('expanded');
            else
                this._setMode(this._restingMode());
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearTimeout(fieldName) {
        if (this[fieldName]) {
            GLib.source_remove(this[fieldName]);
            this[fieldName] = 0;
        }
    }

    // In light mode the open home panel and the settings turn white; the closed pill, alerts and the media card stay black.
    _syncPanelStyle() {
        const panelStyle = this._settings.get('panelStyle');
        const isLightMode = panelStyle === 'light' ||
            (panelStyle === 'system' && this._interfaceSettings.get_string('color-scheme') !== 'prefer-dark');
        const showsHome = this._mode === 'expanded' && !this._mediaButton.checked;
        if (isLightMode && showsHome)
            this.add_style_class_name('notch-light');
        else
            this.remove_style_class_name('notch-light');
        this._syncNotchColor();
    }

    // Only the closed music pill takes the cover's colours, deep and a little see-through; the panel, alerts and
    // pop-ups keep theirs.
    _syncNotchColor() {
        const gradient = this._mode === 'compact' && this._mediaView.isPlaying ? this._mediaView.notchGradient : null;
        this.style = gradient
            ? `background-gradient-direction: horizontal; background-gradient-start: ${gradient[0]}; background-gradient-end: ${gradient[1]};`
            : null;
    }

    _onDestroy() {
        this._clearTimeout('_deviceTimeoutId');
        this._deviceSweepTimeline?.stop();
        this._deviceSweepTimeline = null;
        this._interfaceSettings.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._usageCancellable.cancel();
        this._clearTimeout('_alertTimeoutId');
        this._clearTimeout('_activityTimeoutId');
        this._clearTimeout('_hoverTimeoutId');
        this._clearTimeout('_statsTimeoutId');
        global.backend.get_dnd().disconnectObject(this);
        this._dragCancellable?.cancel();
        this._timerClock.disconnectObject(this);
        this._timerClock.destroy();
        this._clearTimeout('_blinkTimeoutId');
        this._wallClock.disconnect(this._clockChangedId);
        this._wallClock = null;
    }
});

// The notch's flared top corners, as on the Windows version: on each side a concave curve joins the notch to the
// screen's top edge. They sit beside the notch, outside its clip, and follow its place, colour and visibility.
class NotchEars {
    constructor(notch) {
        this._notch = notch;
        this._radius = COMPACT_EAR;
        this._left = this._earOf(true);
        this._right = this._earOf(false);
        const parent = notch.get_parent();
        for (const ear of [this._left, this._right]) {
            parent.insert_child_above(ear, notch);
            notch.bind_property('opacity', ear, 'opacity', GObject.BindingFlags.SYNC_CREATE);
        }
        notch.connectObject(
            'notify::x', () => this._place(),
            'notify::y', () => this._place(),
            'notify::width', () => this._place(),
            'notify::visible', () => this.sync(),
            'style-changed', () => this._repaint(),
            this);
        this.sync();
        this._place();
    }

    // Shown with the notch, but not on the island shape, which floats clear of the edge.
    sync() {
        const isShown = this._notch.visible && !this._notch.isIsland;
        this._left.visible = isShown;
        this._right.visible = isShown;
    }

    setRadius(radius) {
        if (radius === this._radius)
            return;
        this._radius = radius;
        for (const ear of [this._left, this._right])
            ear.set_size(radius, radius);
        this._place();
    }

    _earOf(isLeft) {
        const ear = new St.DrawingArea({width: this._radius, height: this._radius});
        ear.connect('repaint', area => this._paint(area, isLeft));
        return ear;
    }

    // The ear is a square with a quarter circle cut out of its outer lower corner.
    _paint(area, isLeft) {
        const cr = area.get_context();
        const [size] = area.get_surface_size();
        const color = this._colorOf(isLeft);
        cr.setSourceRGBA(color.red / 255, color.green / 255, color.blue / 255, color.alpha / 255);
        if (isLeft) {
            cr.moveTo(0, 0);
            cr.lineTo(size, 0);
            cr.lineTo(size, size);
            cr.arcNegative(0, size, size, 0, -Math.PI / 2);
        } else {
            cr.moveTo(0, size);
            cr.lineTo(0, 0);
            cr.lineTo(size, 0);
            cr.arcNegative(size, size, size, -Math.PI / 2, -Math.PI);
        }
        cr.fill();
        cr.$dispose();
    }

    // The notch's own colour; over a gradient, the end nearest the ear.
    _colorOf(isLeft) {
        const node = this._notch.get_theme_node();
        const [type, start, end] = node.get_background_gradient();
        if (type !== St.GradientType.NONE)
            return isLeft ? start : end;
        return node.get_background_color();
    }

    _repaint() {
        this._left.queue_repaint();
        this._right.queue_repaint();
    }

    _place() {
        const {x, y, width} = this._notch;
        this._left.set_position(Math.round(x) - this._radius, Math.round(y));
        this._right.set_position(Math.round(x + width), Math.round(y));
    }

    destroy() {
        this._notch.disconnectObject(this);
        this._left.destroy();
        this._right.destroy();
    }
}

export default class NotchIslandExtension extends Extension {
    // The notch is built once its settings and stylesheet are read, unless it was turned off in the meantime.
    enable() {
        const settings = new NotchSettings();
        this._settings = settings;
        Promise.all([settings.load(), readText(`${this.path}/stylesheet.css`)]).then(([, stylesheet]) => {
            if (this._settings === settings)
                this._start(stylesheet);
        }).catch(console.error);
    }

    _start(stylesheet) {
        this._lastStatusById = new Map();
        this._accentStyle = new AccentStyle(this._settings, stylesheet);
        this._updates = new UpdateChecker(this._settings, this.metadata['version-name'], version => this._onUpdateAvailable(version));
        this._notch = new NotchIsland(this._settings, this._updates, this.metadata['version-name']);
        Main.layoutManager.addChrome(this._notch, {trackFullscreen: true});
        this._notch.placeNow();
        this._notch.ears = new NotchEars(this._notch);

        this._dateMenu = Main.panel.statusArea.dateMenu;
        this._syncDateMenu();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => this._notch.placeNow());
        this._panelHeightId = Main.panel.connect('notify::height', () => this._notch.placeNow());

        this._claudeStatus = new ClaudeStatus(status => this._onStatusChanged(status));
        this._claudeStatus.read().catch(console.error);

        this._transientTimeoutIds = new Set();
        this._feed = new NotificationFeed({
            onChanged: () => this._syncNotifications(),
            onArrived: notification => this._onNotificationArrived(notification),
        });
        this._syncNotifications();
        this._notch.connectObject(
            'expanded', () => this._feed.acknowledgeAll(),
            'clear-notifications', () => this._feed.clearAll(),
            'mode-changed', () => this._syncDateMenu(),
            this);

        // The notch replaces GNOME's banners while its pop-ups are on; the panel unblocks banners whenever the date
        // menu closes, so the choice is applied again.
        this._syncBanners();
        this._dateMenu.menu.connectObject('open-state-changed', (_menu, isOpen) => {
            if (!isOpen)
                this._syncBanners();
        }, this);
        this._settings.connectObject('changed', (_settings, key) => {
            if (key === 'alerts')
                this._syncBanners();
            else if (key === 'alertIcons')
                this._syncNotifications();
        }, this);

        this._notificationCentre = new NotificationCentre(notification => this._notch.notificationRowOf(notification),
            `${this.path}/icons/notifications-symbolic.svg`);
        this._notificationCentre.connectObject('clear-notifications', () => this._feed.clearAll(), this);
        this._notificationCentre.setNotifications(this._feed.notifications);
        this._notch.addHeaderMenu(this._notificationCentre);
        this._notch.addViewButtons(`${this.path}/icons/shelf-symbolic.svg`);
        this._clipboardHistory = new ClipboardHistory();
        this._notch.addHeaderMenu(this._clipboardHistory);
        this._notch.addCustomiseButton(`${this.path}/icons/customise-symbolic.svg`);
        this._controlCentre = new ControlCentre(`${this.path}/icons/control-centre-symbolic.svg`);
        this._notch.addHeaderMenu(this._controlCentre);
        this._controlCentre.connect('power-mode-changed', (_controlCentre, profile) => this._onPowerModeChanged(profile));

        this._lastBattery = null;
        this._batteryWatch = new BatteryWatch(reading => this._onBatteryChanged(reading));
        this._bluetoothWatch = new BluetoothWatch({
            onConnected: device => this._onBluetoothConnected(device),
        });
        this._bluetoothQuietUntil = GLib.get_monotonic_time() + BLUETOOTH_QUIET_SECONDS * 1e6;
        this._transferWatch = new TransferWatch({
            onChanged: () => this._notch.setTransfers(this._transferWatch?.transfers ?? []),
            onFinished: ({name}) => this._notch.showAlert({
                gicon: Gio.ThemedIcon.new(TRANSFER_ICON),
                color: STATE_COLORS.idle,
                title: 'Download complete',
                detail: name,
                seconds: DONE_ALERT_SECONDS,
            }),
        });
        this._notch.setTransfers(this._transferWatch.transfers);
        this._injectionManager = new InjectionManager();
        this._routeLevelPopups();
    }

    // Volume and brightness keys show their level in the pill instead of GNOME's pop-up, unless the notch is
    // hidden by a fullscreen app, already open, or the pop-up is meant for another screen.
    _routeLevelPopups() {
        const extension = this;
        const takeLevel = (icon, label, level, maxLevel) => {
            const notch = extension._notch;
            if (!extension._settings.get('osd') || typeof level !== 'number' || level < 0 || !notch.visible || notch.isOpen)
                return false;
            notch.showLevel({gicon: icon, label, level, maxLevel});
            return true;
        };
        if (SHELL_MAJOR < 49) {
            this._injectionManager.overrideMethod(Main.osdWindowManager, 'show', originalShow => function (monitorIndex, icon, label, level, maxLevel) {
                const isForNotchScreen = monitorIndex === -1 || monitorIndex === Main.layoutManager.primaryIndex;
                if (isForNotchScreen && takeLevel(icon, label, level, maxLevel))
                    return;
                originalShow.call(this, monitorIndex, icon, label, level, maxLevel);
            });
            return;
        }
        // From 49 the pop-up takes its levels per screen, and showAll no longer goes through show.
        this._injectionManager.overrideMethod(Main.osdWindowManager, 'show', originalShow => function (icon, label, levels) {
            const primary = levels?.[Main.layoutManager.primaryIndex];
            if (primary && takeLevel(icon, label, primary.level, primary.maxLevel ?? -1))
                return;
            originalShow.call(this, icon, label, levels);
        });
        this._injectionManager.overrideMethod(Main.osdWindowManager, 'showAll', originalShowAll => function (icon, label, level, maxLevel) {
            if (takeLevel(icon, label, level, maxLevel))
                return;
            originalShowAll.call(this, icon, label, level, maxLevel);
        });
    }

    _onBatteryChanged(reading) {
        this._notch.setBattery(reading);
        const previous = this._lastBattery;
        this._lastBattery = reading;
        if (!reading || !previous)
            return;
        const gicon = Gio.ThemedIcon.new_with_default_fallbacks(reading.iconName || BATTERY_ICON);
        if (reading.isPluggedIn !== previous.isPluggedIn) {
            this._notch.showActivity({
                gicon,
                color: reading.isPluggedIn ? STATE_COLORS.idle : null,
                title: reading.isPluggedIn ? 'Charging' : 'On battery',
                value: `${reading.percent}%`,
                level: reading.percent / 100,
                levelColor: reading.isPluggedIn ? STATE_COLORS.idle : null,
                seconds: POWER_ACTIVITY_SECONDS,
            });
        }
        const crossedLowLevel = LOW_BATTERY_LEVELS.some(lowLevel => reading.percent <= lowLevel && previous.percent > lowLevel);
        if (!reading.isPluggedIn && crossedLowLevel) {
            this._notch.showAlert({
                gicon,
                color: CRITICAL_COLOR,
                title: 'Battery low',
                detail: reading.secondsToEmpty > 0
                    ? `${reading.percent}% left, about ${durationTextOf(reading.secondsToEmpty)}`
                    : `${reading.percent}% left, plug in soon`,
                seconds: CRITICAL_ALERT_SECONDS,
            });
        }
    }

    _onPowerModeChanged(profile) {
        const mode = POWER_PROFILES.find(entry => entry.profile === profile);
        if (!mode)
            return;
        this._notch.showActivity({
            gicon: Gio.ThemedIcon.new_with_default_fallbacks(mode.iconName),
            color: mode.color,
            title: mode.title,
            value: mode.line,
            seconds: POWER_ACTIVITY_SECONDS,
        });
    }

    // Devices already connected when the notch starts would otherwise all announce themselves at login.
    _onBluetoothConnected(device) {
        if (GLib.get_monotonic_time() < this._bluetoothQuietUntil)
            return;
        // Headphones, earbuds and speakers get the full pop-up; a mouse or keyboard the short pill.
        const kind = audioKindOf(device.name, device.iconName);
        if (kind) {
            this._notch.showDevice({name: device.name, kind, battery: device.battery});
            return;
        }
        this._notch.showActivity({
            gicon: Gio.ThemedIcon.new_with_default_fallbacks(device.iconName),
            title: device.name,
            value: device.battery !== null ? `${device.battery}%` : 'Connected',
            level: device.battery !== null ? device.battery / 100 : null,
            seconds: DEVICE_ACTIVITY_SECONDS,
        });
    }

    disable() {
        if (!this._notch) {
            this._settings = null;
            return;
        }
        this._injectionManager.clear();
        this._injectionManager = null;
        this._transferWatch.destroy();
        this._transferWatch = null;
        this._bluetoothWatch.destroy();
        this._bluetoothWatch = null;
        this._batteryWatch.destroy();
        this._batteryWatch = null;
        this._lastBattery = null;
        this._controlCentre.destroy();
        this._controlCentre = null;
        this._settings.disconnectObject(this);
        this._clipboardHistory.destroy();
        this._clipboardHistory = null;
        this._notificationCentre.destroy();
        this._notificationCentre = null;
        this._dateMenu.menu.disconnectObject(this);
        Main.messageTray.bannerBlocked = false;
        for (const timeoutId of this._transientTimeoutIds)
            GLib.source_remove(timeoutId);
        this._transientTimeoutIds = null;
        this._notch.disconnectObject(this);
        this._feed.destroy();
        this._feed = null;
        this._claudeStatus.destroy();
        this._claudeStatus = null;
        Main.layoutManager.disconnect(this._monitorsChangedId);
        Main.panel.disconnect(this._panelHeightId);
        this._dateMenu.container.opacity = 255;
        this._dateMenu = null;
        this._notch.ears.destroy();
        this._notch.ears = null;
        Main.layoutManager.removeChrome(this._notch);
        this._notch.destroy();
        this._notch = null;
        this._accentStyle.destroy();
        this._accentStyle = null;
        this._updates.destroy();
        this._updates = null;
        this._settings = null;
        this._lastStatusById = null;
    }

    // Update installs the new version in place; where that cannot be done, Get it opens the release page.
    _onUpdateAvailable(version) {
        if (!this._settings.get('checkUpdates'))
            return;
        const action = this._updates.canInstall
            ? {label: 'Update', onClick: () => this._installUpdate(version)}
            : {label: 'Get it', onClick: () => this._updates?.openReleasePage()};
        this._showUpdateAlert(`Update ${version} available`, '', action);
    }

    async _installUpdate(version) {
        this._showUpdateAlert(`Installing ${version}...`, '', null, UPDATE_ALERT_SECONDS * 4);
        const installed = await this._updates?.install();
        if (!this._notch)
            return;
        if (installed)
            this._showUpdateAlert(`Version ${version} installed`, finishUpdateText(), null, UPDATE_ALERT_SECONDS * 2);
        else
            this._showUpdateAlert('Update failed', '', {label: 'Get it', onClick: () => this._updates?.openReleasePage()});
    }

    _showUpdateAlert(title, detail, action, seconds = UPDATE_ALERT_SECONDS) {
        this._notch.showAlert({
            gicon: Gio.ThemedIcon.new(UPDATE_ICON),
            color: STATE_COLORS.busy,
            title,
            detail,
            seconds,
            action,
        });
    }

    // The resting pill covers GNOME's clock and shows the time itself; the thin strip shows nothing, so the clock
    // comes back while it rests.
    _syncDateMenu() {
        this._dateMenu.container.opacity = this._notch.isSlim ? 255 : 0;
    }

    _syncBanners() {
        Main.messageTray.bannerBlocked = this._settings.get('alerts');
    }

    _syncNotifications() {
        this._notch.setNotifications(this._feed.notifications, this._feed.unreadCount);
        this._notificationCentre?.setNotifications(this._feed.notifications);
    }

    _onStatusChanged({available, sessions, usage}) {
        this._notch.setStatusAvailable(available);
        this._notch.offerUsage(usage);
        for (const session of sessions) {
            const previousState = stateOf(this._lastStatusById.get(session.id));
            const currentState = stateOf(session.status);
            if (!this._lastStatusById.has(session.id) || previousState === currentState || !this._settings.get('aiStatus'))
                continue;
            if (currentState === 'waiting') {
                this._notch.showAlert({
                    gicon: Gio.ThemedIcon.new(ALERT_ICONS.waiting),
                    color: STATE_COLORS.waiting,
                    title: `${nameOf(session)} needs you`,
                    detail: statusLabelOf(session.status),
                    seconds: WAITING_ALERT_SECONDS,
                });
            } else if (previousState === 'busy' && currentState === 'idle') {
                this._notch.showAlert({
                    gicon: Gio.ThemedIcon.new(ALERT_ICONS.idle),
                    color: STATE_COLORS.idle,
                    title: `${nameOf(session)} is done`,
                    detail: 'AI finished its turn',
                    seconds: DONE_ALERT_SECONDS,
                });
            }
        }
        this._lastStatusById = new Map(sessions.map(session => [session.id, session.status]));
        this._notch.setSessions(sessions);
    }

    _onNotificationArrived(notification) {
        if (!this._settings.get('alerts'))
            return;
        const isCritical = notification.urgency === MessageTray.Urgency.CRITICAL;
        const seconds = isCritical ? CRITICAL_ALERT_SECONDS : NOTIFICATION_ALERT_SECONDS;
        const title = plainTextOf(notification.title) || notification.source?.title || 'Notification';
        this._notch.showAlert({
            gicon: iconOf(notification),
            color: isCritical ? CRITICAL_COLOR : null,
            title,
            detail: plainTextOf(notification.body) || notification.source?.title || '',
            seconds,
            isNotification: true,
        });
        notification.playSound();
        // GNOME drops a transient notification once its banner has shown; do the same after the island alert.
        if (notification.isTransient) {
            const timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
                this._transientTimeoutIds.delete(timeoutId);
                if (this._feed.has(notification))
                    notification.destroy(MessageTray.NotificationDestroyedReason.EXPIRED);
                return GLib.SOURCE_REMOVE;
            });
            this._transientTimeoutIds.add(timeoutId);
        }
    }
}
