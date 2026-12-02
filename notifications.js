import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

// Every notification in GNOME's message tray: the list newest first, the unread count, and new-arrival events.
export class NotificationFeed {
    constructor({onChanged, onArrived}) {
        this._onChanged = onChanged;
        this._onArrived = onArrived;
        this._sources = new Set();
        this._changedIdleId = 0;
        Main.messageTray.connectObject(
            'source-added', (_tray, source) => this._trackSource(source),
            'source-removed', (_tray, source) => this._untrackSource(source),
            this);
        for (const source of Main.messageTray.getSources())
            this._trackSource(source);
    }

    get notifications() {
        return [...this._sources]
            .flatMap(source => source.notifications)
            .sort((first, second) => second.datetime.compare(first.datetime));
    }

    get unreadCount() {
        return [...this._sources].reduce((sum, source) => sum + source.unseenCount, 0);
    }

    has(notification) {
        return [...this._sources].some(source => source.notifications.includes(notification));
    }

    // Seen in the notch panel counts as read, as GNOME's own list does; critical ones stay until handled.
    acknowledgeAll() {
        for (const notification of this.notifications) {
            if (notification.urgency !== MessageTray.Urgency.CRITICAL)
                notification.acknowledged = true;
        }
    }

    clearAll() {
        for (const notification of this.notifications) {
            if (!notification.resident)
                notification.destroy(MessageTray.NotificationDestroyedReason.DISMISSED);
        }
    }

    destroy() {
        if (this._changedIdleId)
            GLib.source_remove(this._changedIdleId);
        Main.messageTray.disconnectObject(this);
        for (const source of this._sources)
            source.disconnectObject(this);
        this._sources.clear();
    }

    _trackSource(source) {
        if (this._sources.has(source))
            return;
        this._sources.add(source);
        source.connectObject(
            'notification-added', () => this._scheduleChanged(),
            'notification-removed', () => this._scheduleChanged(),
            'notification-request-banner', (_source, notification) => this._onBannerRequested(notification),
            'notify::count', () => this._scheduleChanged(),
            this);
        this._scheduleChanged();
    }

    _untrackSource(source) {
        source.disconnectObject(this);
        this._sources.delete(source);
        this._scheduleChanged();
    }

    // Same filter GNOME applies before showing a banner: Do Not Disturb and per-app settings still count.
    _onBannerRequested(notification) {
        if (notification.acknowledged || notification.urgency === MessageTray.Urgency.LOW)
            return;
        if (!notification.source.policy.showBanners && notification.urgency !== MessageTray.Urgency.CRITICAL)
            return;
        this._onArrived(notification);
    }

    _scheduleChanged() {
        if (this._changedIdleId)
            return;
        this._changedIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._changedIdleId = 0;
            this._onChanged();
            return GLib.SOURCE_REMOVE;
        });
    }
}
