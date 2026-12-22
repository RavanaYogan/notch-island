import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {VERTICAL} from './compat.js';

// The notch's bell: a dropdown listing every notification, newest first, built from the notch's own rows. The list
// scrolls with the wheel or touchpad without a scrollbar, and its edge fades while there is more to see.
export const NotificationCentre = GObject.registerClass({
    Signals: {'clear-notifications': {}},
}, class NotificationCentre extends PanelMenu.Button {
    _init(buildRow, iconPath) {
        super._init(1.0, 'Notifications');
        this._buildRow = buildRow;
        this._notifications = [];
        this.add_child(new St.Icon({
            style_class: 'notch-cc-button-icon',
            gicon: Gio.icon_new_for_string(iconPath),
            icon_size: 16,
        }));
        this.menu.actor.add_style_class_name('notch-cc-menu');
        this.menu.setSourceAlignment(1.0);

        const content = new St.BoxLayout({style_class: 'notch-bell', ...VERTICAL});
        const header = new St.BoxLayout({style_class: 'notch-bell-header'});
        header.add_child(new St.Label({
            style_class: 'notch-section-title',
            text: 'NOTIFICATIONS',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._clearButton = new St.Button({
            style_class: 'notch-text-button',
            label: 'Clear all',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._clearButton.connect('clicked', () => this.emit('clear-notifications'));
        header.add_child(this._clearButton);
        content.add_child(header);
        this._listBox = new St.BoxLayout({style_class: 'notch-notifications', ...VERTICAL});
        content.add_child(new St.ScrollView({
            style_class: 'notch-bell-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.EXTERNAL,
            child: this._listBox,
        }));
        this.menu.box.add_child(content);

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._render();
        });
    }

    setNotifications(notifications) {
        this._notifications = notifications;
        if (this.menu.isOpen)
            this._render();
    }

    _render() {
        this._clearButton.visible = this._notifications.length > 0;
        this._listBox.destroy_all_children();
        if (this._notifications.length === 0)
            this._listBox.add_child(new St.Label({style_class: 'notch-empty', text: 'No notifications'}));
        for (const notification of this._notifications)
            this._listBox.add_child(this._buildRow(notification));
    }
});
