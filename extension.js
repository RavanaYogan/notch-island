import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GnomeDesktop from 'gi://GnomeDesktop';
import St from 'gi://St';

import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ClipboardHistory} from './clipboard.js';
import {NotificationCentre} from './notificationCentre.js';
import {ControlCentre} from './controlCentre.js';
import {AccentStyle, CustomiseView} from './customise.js';
import {MediaView} from './mediaPlayer.js';
import {NotificationFeed} from './notifications.js';
import {NotchSettings, PANEL_WIDTHS, PILL_WIDTHS} from './settings.js';
import {ClaudeStatus, SystemStats, fetchCliUsage, findCliPath} from './sources.js';

const EQUALIZER_GAP = 10;
const PILL_PADDING = 16;
const ALERT_WIDTH = 420;
const ALERT_HEIGHT = 60;
const RESIZE_MS = 260;
const FADE_MS = 160;
const EXPAND_DELAY_MS = 150;
const COLLAPSE_DELAY_MS = 350;
const WAITING_ALERT_SECONDS = 8;
const DONE_ALERT_SECONDS = 4;
const STATS_INTERVAL_SECONDS = 2;
const BAR_WIDTH = 140;
const WARNING_PERCENT = 80;
const CRITICAL_PERCENT = 95;
const CRITICAL_COLOR = '#ff453a';
const MAX_LISTED_SESSIONS = 6;
const STATE_COLORS = {waiting: '#ff9f0a', busy: '#0a84ff', idle: '#30d158', unknown: '#8e8e93'};
const USAGE_LABELS = {five_hour: 'Session', seven_day: 'Weekly'};
const USAGE_MAX_AGE_SECONDS = 120;
const ALERT_ICONS = {waiting: 'dialog-warning-symbolic', idle: 'object-select-symbolic'};
const NOTIFICATION_ALERT_SECONDS = 5;
const CRITICAL_ALERT_SECONDS = 10;
const MAX_LISTED_NOTIFICATIONS = 3;
const FALLBACK_NOTIFICATION_ICON = 'dialog-information-symbolic';
const MEDIA_SETTINGS = ['lyrics', 'particles', 'particleAmount', 'particleSpeed', 'equalizer', 'equalizerStyle', 'equalizerSize', 'equalizerSpeed'];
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
    return percent >= WARNING_PERCENT ? STATE_COLORS.waiting : null;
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

function iconOf(notification) {
    return notification.gicon ?? notification.source?.icon ?? Gio.ThemedIcon.new(FALLBACK_NOTIFICATION_ICON);
}

function dotOf(state) {
    return new St.Widget({
        style_class: 'notch-dot',
        style: `background-color: ${STATE_COLORS[state]};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

const NotchIsland = GObject.registerClass({
    Signals: {'expanded': {}, 'clear-notifications': {}},
}, class NotchIsland extends St.Widget {
    _init(settings) {
        super._init({
            style_class: 'notch-island',
            reactive: true,
            track_hover: true,
            clip_to_allocation: true,
            layout_manager: new Clutter.BinLayout(),
        });
        this._settings = settings;
        this._sessions = [];
        this._mode = 'compact';
        this._hasAlert = false;
        this._headerMenus = [];
        this._alertTimeoutId = 0;
        this._hoverTimeoutId = 0;
        this._statsTimeoutId = 0;
        this._stats = new SystemStats();
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._usage = null;
        this._isFetchingUsage = false;
        this._usageCancellable = new Gio.Cancellable();
        this._hasStatusFile = false;
        this._cliPath = findCliPath();

        this._buildCompact();
        this._buildAlert();
        this._buildExpanded();
        this._interfaceSettings.connectObject('changed::color-scheme', () => this._syncPanelStyle(), this);
        this._settings.connectObject('changed', (_settings, key) => this._onSettingChanged(key), this);
        this._syncPanelStyle();
        this._applyMediaFeatures();

        this._wallClock = new GnomeDesktop.WallClock({time_only: true});
        this._clockChangedId = this._wallClock.connect('notify::clock', () => this._updateClock());
        this._updateClock();

        this.connect('notify::hover', () => this._onHoverChanged());
        this.connect('destroy', () => this._onDestroy());
    }

    placeNow() {
        const [width, height] = this._sizeOf(this._mode);
        const monitor = Main.layoutManager.primaryMonitor;
        this.remove_all_transitions();
        this.set_position(monitor.x + Math.round((monitor.width - width) / 2), monitor.y);
        this.set_size(width, height);
        this._boxOf(this._mode).opacity = 255;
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

    showAlert({gicon, color, title, detail, seconds}) {
        this._alertIcon.gicon = gicon;
        this._alertIcon.style = color ? `color: ${color};` : null;
        this._alertTitle.text = title;
        this._alertDetail.text = detail;
        this._hasAlert = true;
        this._clearTimeout('_alertTimeoutId');
        this._alertTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._alertTimeoutId = 0;
            this._hasAlert = false;
            if (this._mode === 'alert')
                this._setMode('compact');
            return GLib.SOURCE_REMOVE;
        });
        if (this._mode !== 'expanded')
            this._setMode('alert');
    }

    setNotifications(notifications, unreadCount) {
        this._unreadBadge.visible = unreadCount > 0;
        this._unreadBadge.text = unreadCount > 99 ? '99+' : String(unreadCount);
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
        const row = new St.BoxLayout({style_class: 'notch-notification'});
        const content = new St.BoxLayout({style_class: 'notch-notification-content', x_expand: true});
        content.add_child(new St.Icon({
            style_class: 'notch-notification-icon',
            gicon: iconOf(notification),
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const texts = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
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
            this._setMode(this._hasAlert ? 'alert' : 'compact');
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
        this._compactBox.add_child(this._summaryDot);
        this._compactBox.add_child(this._compactTime);
        this._compactBox.add_child(this._unreadBadge);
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
        const alertTexts = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        this._alertTitle = new St.Label({style_class: 'notch-alert-title'});
        this._alertDetail = new St.Label({style_class: 'notch-alert-detail'});
        alertTexts.add_child(this._alertTitle);
        alertTexts.add_child(this._alertDetail);
        this._alertBox.add_child(this._alertIcon);
        this._alertBox.add_child(alertTexts);
        this.add_child(this._alertBox);
    }

    _buildExpanded() {
        this._expandedBox = new St.BoxLayout({
            style_class: 'notch-expanded',
            vertical: true,
            width: PANEL_WIDTHS[this._settings.get('panelWidth')],
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.START,
            visible: false,
        });

        const header = new St.BoxLayout({style_class: 'notch-header'});
        this._bigTime = new St.Label({style_class: 'notch-big-time', y_align: Clutter.ActorAlign.CENTER});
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
            this._mediaButton.checked = false;
            this._customiseButton.checked = false;
        });
        header.add_child(this._homeButton);
        header.add_child(this._dateLabel);
        this._header = header;

        const body = new St.BoxLayout({style_class: 'notch-body'});
        this._calendar = new Calendar.Calendar();
        this._calendar.setEventSource(new Calendar.EmptyEventSource());
        const side = new St.BoxLayout({style_class: 'notch-side', vertical: true, x_expand: true});
        this._sessionsTitle = new St.Label({style_class: 'notch-section-title', text: 'AI SESSIONS'});
        side.add_child(this._sessionsTitle);
        this._sessionsBox = new St.BoxLayout({style_class: 'notch-sessions', vertical: true});
        side.add_child(this._sessionsBox);
        // Thin lines part the side sections; each shows only when there is a section above it.
        this._usageSeparator = new St.Widget({style_class: 'notch-separator', x_expand: true});
        side.add_child(this._usageSeparator);
        this._usageTitle = new St.Label({style_class: 'notch-section-title', text: 'AI USAGE'});
        side.add_child(this._usageTitle);
        this._usageBox = new St.BoxLayout({style_class: 'notch-usage', vertical: true});
        side.add_child(this._usageBox);
        this._systemSeparator = new St.Widget({style_class: 'notch-separator', x_expand: true});
        side.add_child(this._systemSeparator);
        this._syncAiSections();
        side.add_child(new St.Label({style_class: 'notch-section-title', text: 'SYSTEM'}));
        this._cpuBar = this._buildBarRow(side, 'CPU');
        this._memoryBar = this._buildBarRow(side, 'RAM');
        this._networkLabel = new St.Label({style_class: 'notch-network'});
        side.add_child(this._networkLabel);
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
        this._notificationsBox = new St.BoxLayout({style_class: 'notch-notifications', vertical: true});
        this._overviewBox = new St.BoxLayout({style_class: 'notch-overview', vertical: true});
        this._overviewBox.add_child(body);
        this._overviewBox.add_child(notificationsHeader);
        this._overviewBox.add_child(this._notificationsBox);

        this._mediaView = new MediaView();
        this._mediaView.visible = false;
        this._mediaButton = new St.Button({
            style_class: 'notch-cc-button',
            accessible_name: 'Media',
            can_focus: true,
            toggle_mode: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({style_class: 'notch-cc-button-icon', icon_name: 'audio-x-generic-symbolic', icon_size: 16}),
        });
        this._customiseView = new CustomiseView(this._settings);
        this._customiseView.visible = false;
        this._customiseView.connect('layout-changed', () => {
            if (this._mode === 'expanded')
                this._resize();
        });
        this._customiseButton = new St.Button({
            style_class: 'notch-cc-button',
            accessible_name: 'Customise',
            can_focus: true,
            toggle_mode: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        // The media card and the settings each fill the panel, so opening one closes the other.
        for (const [button, otherButton] of [[this._mediaButton, this._customiseButton], [this._customiseButton, this._mediaButton]]) {
            button.connect('notify::checked', () => {
                if (button.checked)
                    otherButton.checked = false;
                this._syncView();
                if (this._mode === 'expanded')
                    this._resize();
            });
        }

        this._expandedBox.add_child(header);
        this._expandedBox.add_child(this._overviewBox);
        this._expandedBox.add_child(this._mediaView);
        this._expandedBox.add_child(this._customiseView);
        this.add_child(this._expandedBox);
        // The blurred cover sits under every box and fades in with the expanded panel.
        this.insert_child_at_index(this._mediaView.backdrop, 0);
        this.insert_child_at_index(this._mediaView.particles, 1);
        for (const layer of [this._mediaView.backdrop, this._mediaView.particles])
            this._expandedBox.bind_property('opacity', layer, 'opacity', GObject.BindingFlags.SYNC_CREATE);
        this._mediaView.connect('layout-changed', () => {
            if (this._mode === 'expanded')
                this._resize();
        });
        // While music plays, the closed pill shows a small equaliser just past the time and badge, on its own
        // layer so the time stays put; it follows their width, so a 12-hour clock or a badge never overlaps it.
        this._compactOverlay = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true, y_expand: true});
        const equalizer = this._mediaView.equalizer;
        equalizer.set({x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER});
        const placeEqualizer = () => {
            equalizer.translation_x = Math.round(this._compactBox.width / 2 + EQUALIZER_GAP + equalizer.width / 2);
        };
        this._compactBox.connect('notify::width', placeEqualizer);
        equalizer.connect('notify::width', placeEqualizer);
        // The closed pill grows when the time, badge and equaliser need more room than the chosen size.
        for (const sizeSignal of ['notify::width', 'notify::visible'])
            equalizer.connect(sizeSignal, () => this._resizeIfCompact());
        this._compactBox.connect('notify::width', () => this._resizeIfCompact());
        this._compactOverlay.add_child(equalizer);
        this.add_child(this._compactOverlay);
        this._compactBox.bind_property('opacity', this._compactOverlay, 'opacity', GObject.BindingFlags.SYNC_CREATE);
    }

    addMediaButton() {
        this._header.add_child(this._mediaButton);
    }

    addCustomiseButton(iconPath) {
        this._customiseButton.child = new St.Icon({style_class: 'notch-cc-button-icon', gicon: Gio.icon_new_for_string(iconPath), icon_size: 16});
        this._header.add_child(this._customiseView.resetButton);
        this._header.add_child(this._customiseButton);
    }

    // The music and gear buttons swap the calendar, stats and notifications for the media card or the settings
    // until they are clicked again.
    _syncView() {
        const showsMedia = this._mediaButton.checked;
        const showsCustomise = this._customiseButton.checked;
        const isMediaOnScreen = showsMedia && this._mode === 'expanded';
        this._overviewBox.visible = !showsMedia && !showsCustomise;
        this._mediaView.visible = showsMedia;
        this._customiseView.visible = showsCustomise;
        this._customiseView.resetButton.visible = showsCustomise;
        this._homeButton.reactive = showsMedia || showsCustomise;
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

    _buildBarRow(parent, name) {
        const row = new St.BoxLayout({style_class: 'notch-row'});
        const track = new St.Widget({style_class: 'notch-bar-track', width: BAR_WIDTH, y_align: Clutter.ActorAlign.CENTER});
        const fill = new St.Widget({style_class: 'notch-bar-fill', width: 0});
        const valueLabel = new St.Label({style_class: 'notch-stat-value', y_align: Clutter.ActorAlign.CENTER});
        track.add_child(fill);
        row.add_child(new St.Label({style_class: 'notch-stat-name', text: name, y_align: Clutter.ActorAlign.CENTER}));
        row.add_child(track);
        row.add_child(valueLabel);
        parent.add_child(row);
        return {row, fill, valueLabel};
    }

    _setBar(bar, percent) {
        const color = percentColorOf(percent);
        bar.fill.width = Math.round(BAR_WIDTH * Math.min(Math.max(percent, 0), 100) / 100);
        bar.fill.style = color ? `background-color: ${color};` : null;
        bar.valueLabel.text = `${percent}%`;
    }

    offerUsage(usage) {
        if (usage && (usage.updated_at ?? 0) >= (this._usage?.updated_at ?? 0))
            this.setUsage(usage);
    }

    setUsage(usage) {
        this._usage = usage;
        this._usageBox.destroy_all_children();
        const limits = usage?.limits ?? [];
        if (limits.length === 0) {
            this._usageBox.add_child(new St.Label({
                style_class: 'notch-empty',
                text: this._isFetchingUsage ? 'Checking usage...' : 'No usage reading yet',
            }));
        }
        for (const limit of limits) {
            const label = limit.label ?? USAGE_LABELS[limit.kind] ?? limit.kind.replace(/_/g, ' ');
            const bar = this._buildBarRow(this._usageBox, label);
            this._setBar(bar, currentPercentOf(limit));
            bar.row.add_child(new St.Label({
                style_class: 'notch-reset',
                text: this._resetTextOf(limit),
                y_align: Clutter.ActorAlign.CENTER,
            }));
        }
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

    _refreshUsageIfStale() {
        const ageSeconds = Date.now() / 1000 - (this._usage?.updated_at ?? 0);
        if (!this._settings.get('aiStatus') || !this._cliPath || this._isFetchingUsage || ageSeconds < USAGE_MAX_AGE_SECONDS)
            return;
        this._isFetchingUsage = true;
        this.setUsage(this._usage);
        fetchCliUsage(this._cliPath, this._usageCancellable).then(usage => {
            if (this._usageCancellable.is_cancelled())
                return;
            this._isFetchingUsage = false;
            this.setUsage(usage ?? this._usage);
        }).catch(fetchError => {
            if (this._usageCancellable.is_cancelled())
                return;
            this._isFetchingUsage = false;
            this.setUsage(this._usage);
            console.warn(`Notch Island: reading AI usage failed: ${fetchError.message}`);
        });
    }

    _resetTextOf(limit) {
        if (limit.reset_text)
            return `resets ${limit.reset_text}`;
        const resetTime = resetTimeOf(limit);
        if (!resetTime)
            return '';
        const now = GLib.DateTime.new_now_local();
        if (resetTime.compare(now) <= 0)
            return 'reset';
        const timeFormat = this._interfaceSettings.get_string('clock-format') === '24h' ? '%H:%M' : '%-l:%M %p';
        const isToday = resetTime.get_year() === now.get_year() && resetTime.get_day_of_year() === now.get_day_of_year();
        return `resets ${resetTime.format(isToday ? timeFormat : `%a ${timeFormat}`)}`;
    }

    _updateStats() {
        try {
            const sample = this._stats.sample();
            this._setBar(this._cpuBar, sample.cpuPercent);
            this._setBar(this._memoryBar, sample.memoryPercent);
            this._networkLabel.text = `Down ${rateText(sample.downBytesPerSecond)}    Up ${rateText(sample.upBytesPerSecond)}`;
        } catch (statsError) {
            console.warn(`Notch Island: reading system stats failed: ${statsError.message}`);
        }
    }

    _updateClock() {
        this._compactTime.text = this._wallClock.clock;
        this._bigTime.text = this._wallClock.clock;
        this._dateLabel.text = GLib.DateTime.new_now_local().format('%A, %-d %B');
        this.setUsage(this._usage);
    }

    _setSummaryDot(state) {
        this._summaryDot.remove_all_transitions();
        this._summaryDot.opacity = 255;
        this._summaryDot.visible = state !== undefined;
        if (state === undefined)
            return;
        this._summaryDot.style = `background-color: ${STATE_COLORS[state]};`;
        if (state === 'busy') {
            this._summaryDot.ease({
                opacity: 70,
                duration: 900,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                repeatCount: -1,
                autoReverse: true,
            });
        }
    }

    _boxOf(mode) {
        return {compact: this._compactBox, alert: this._alertBox, expanded: this._expandedBox}[mode];
    }

    _sizeOf(mode) {
        const panelHeight = Main.panel.height;
        if (mode === 'compact')
            return [this._pillWidth(), panelHeight];
        if (mode === 'alert')
            return [ALERT_WIDTH, Math.max(ALERT_HEIGHT, panelHeight)];
        const panelWidth = PANEL_WIDTHS[this._settings.get('panelWidth')];
        const [, naturalHeight] = this._expandedBox.get_preferred_height(panelWidth);
        return [panelWidth, Math.ceil(naturalHeight)];
    }

    _pillWidth() {
        const [, contentWidth] = this._compactBox.get_preferred_width(-1);
        const equalizer = this._mediaView.equalizer;
        const equalizerSpace = equalizer.visible ? 2 * (EQUALIZER_GAP + equalizer.get_preferred_width(-1)[1]) : 0;
        return Math.max(PILL_WIDTHS[this._settings.get('pillSize')], Math.ceil(contentWidth + equalizerSpace + 2 * PILL_PADDING));
    }

    _resizeIfCompact() {
        if (this._mode === 'compact')
            this._resize();
    }

    _onSettingChanged(key) {
        if (key === 'panelStyle') {
            this._syncPanelStyle();
        } else if (key === 'pillSize') {
            this._resizeIfCompact();
        } else if (key === 'panelWidth') {
            this._expandedBox.width = PANEL_WIDTHS[this._settings.get('panelWidth')];
            if (this._mode === 'expanded')
                this._resize();
        } else if (key === 'aiStatus') {
            this._syncAiSections();
            this.setSessions(this._sessions);
            this._refreshUsageIfStale();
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
        this._mediaView.particles.setLook({amount: this._settings.get('particleAmount'), speed: this._settings.get('particleSpeed')});
        this._mediaView.equalizer.setLook({
            style: this._settings.get('equalizerStyle'),
            size: this._settings.get('equalizerSize'),
            speed: this._settings.get('equalizerSpeed'),
        });
    }

    _setMode(mode) {
        if (mode === this._mode)
            return;
        this._mode = mode;
        for (const boxMode of ['compact', 'alert', 'expanded']) {
            const box = this._boxOf(boxMode);
            box.remove_all_transitions();
            box.visible = boxMode === mode;
        }
        this._boxOf(mode).opacity = 0;
        this._compactOverlay.visible = mode === 'compact';
        if (mode === 'compact')
            this.remove_style_class_name('notch-open');
        else
            this.add_style_class_name('notch-open');
        if (mode === 'expanded') {
            this._calendar.setDate(new Date());
            this._cliPath = findCliPath();
            this._syncAiSections();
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

    _resize() {
        const [width, height] = this._sizeOf(this._mode);
        const monitor = Main.layoutManager.primaryMonitor;
        const shownBox = this._boxOf(this._mode);
        this.ease({
            x: monitor.x + Math.round((monitor.width - width) / 2),
            y: monitor.y,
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
            if (this.hover || this._headerMenus.some(menu => menu.isOpen))
                this._setMode('expanded');
            else
                this._setMode(this._hasAlert ? 'alert' : 'compact');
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
    }

    _onDestroy() {
        this._interfaceSettings.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._usageCancellable.cancel();
        this._clearTimeout('_alertTimeoutId');
        this._clearTimeout('_hoverTimeoutId');
        this._clearTimeout('_statsTimeoutId');
        this._wallClock.disconnect(this._clockChangedId);
        this._wallClock = null;
    }
});

export default class NotchIslandExtension extends Extension {
    enable() {
        this._lastStatusById = new Map();
        this._settings = new NotchSettings();
        this._accentStyle = new AccentStyle(this._settings, `${this.path}/stylesheet.css`);
        this._notch = new NotchIsland(this._settings);
        Main.layoutManager.addChrome(this._notch, {affectsInputRegion: true, trackFullscreen: true});
        this._notch.placeNow();

        this._dateMenu = Main.panel.statusArea.dateMenu;
        this._dateMenu.container.opacity = 0;
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => this._notch.placeNow());
        this._panelHeightId = Main.panel.connect('notify::height', () => this._notch.placeNow());

        this._claudeStatus = new ClaudeStatus(status => this._onStatusChanged(status));
        this._onStatusChanged(this._claudeStatus.read());

        this._transientTimeoutIds = new Set();
        this._feed = new NotificationFeed({
            onChanged: () => this._syncNotifications(),
            onArrived: notification => this._onNotificationArrived(notification),
        });
        this._syncNotifications();
        this._notch.connectObject(
            'expanded', () => this._feed.acknowledgeAll(),
            'clear-notifications', () => this._feed.clearAll(),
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
        }, this);

        this._notificationCentre = new NotificationCentre(notification => this._notch.notificationRowOf(notification),
            `${this.path}/icons/notifications-symbolic.svg`);
        this._notificationCentre.connectObject('clear-notifications', () => this._feed.clearAll(), this);
        this._notificationCentre.setNotifications(this._feed.notifications);
        this._notch.addHeaderMenu(this._notificationCentre);
        this._notch.addMediaButton();
        this._clipboardHistory = new ClipboardHistory();
        this._notch.addHeaderMenu(this._clipboardHistory);
        this._notch.addCustomiseButton(`${this.path}/icons/customise-symbolic.svg`);
        this._controlCentre = new ControlCentre(`${this.path}/icons/control-centre-symbolic.svg`);
        this._notch.addHeaderMenu(this._controlCentre);
    }

    disable() {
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
        Main.layoutManager.removeChrome(this._notch);
        this._notch.destroy();
        this._notch = null;
        this._accentStyle.destroy();
        this._accentStyle = null;
        this._settings = null;
        this._lastStatusById = null;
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
