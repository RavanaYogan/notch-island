import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gvc from 'gi://Gvc';
import NM from 'gi://NM';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import {loadInterfaceXML} from 'resource:///org/gnome/shell/misc/fileUtils.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

Gio._promisify(NM.Client, 'new_async');

const BRIGHTNESS_BUS_NAME = 'org.gnome.SettingsDaemon.Power';
const BRIGHTNESS_OBJECT_PATH = '/org/gnome/SettingsDaemon/Power';
const BRIGHTNESS_STEP = 0.1;
const VOLUME_STEP = 0.05;
const SETTINGS_APP_ID = 'org.gnome.Settings.desktop';

function clampLevel(level) {
    return Math.min(Math.max(level, 0), 1);
}

function wifiSignalIconOf(strength) {
    if (strength > 80)
        return 'network-wireless-signal-excellent-symbolic';
    if (strength > 55)
        return 'network-wireless-signal-good-symbolic';
    if (strength > 30)
        return 'network-wireless-signal-ok-symbolic';
    return strength > 5 ? 'network-wireless-signal-weak-symbolic' : 'network-wireless-signal-none-symbolic';
}

function volumeIconOf(level) {
    if (level <= 0)
        return 'audio-volume-muted-symbolic';
    if (level < 0.34)
        return 'audio-volume-low-symbolic';
    return level < 0.67 ? 'audio-volume-medium-symbolic' : 'audio-volume-high-symbolic';
}

function roundButtonOf(iconName, accessibleName) {
    return new St.Button({
        style_class: 'notch-cc-round',
        accessible_name: accessibleName,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, icon_size: 16}),
    });
}

function tileOf(iconName, title) {
    const icon = new St.Icon({style_class: 'notch-cc-tile-icon', icon_name: iconName, y_align: Clutter.ActorAlign.CENTER});
    const subtitle = new St.Label({style_class: 'notch-cc-tile-subtitle'});
    const texts = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    texts.add_child(new St.Label({style_class: 'notch-cc-tile-title', text: title}));
    texts.add_child(subtitle);
    const content = new St.BoxLayout({style_class: 'notch-cc-tile-content', x_expand: true, x_align: Clutter.ActorAlign.START});
    content.add_child(icon);
    content.add_child(texts);
    const button = new St.Button({style_class: 'notch-cc-tile', can_focus: true, x_expand: true, y_expand: true, child: content});
    return {button, icon, subtitle};
}

function toggleOf(iconName, title) {
    const content = new St.BoxLayout({style_class: 'notch-cc-tile-content', x_expand: true, x_align: Clutter.ActorAlign.START});
    content.add_child(new St.Icon({style_class: 'notch-cc-tile-icon', icon_name: iconName, y_align: Clutter.ActorAlign.CENTER}));
    content.add_child(new St.Label({style_class: 'notch-cc-tile-title', text: title, y_align: Clutter.ActorAlign.CENTER}));
    return new St.Button({style_class: 'notch-cc-toggle', toggle_mode: true, can_focus: true, x_expand: true, y_expand: true, child: content});
}

// The notch's control centre button, whose popup holds network, display, sound and session controls.
export const ControlCentre = GObject.registerClass(
class ControlCentre extends PanelMenu.Button {
    _init(iconPath) {
        super._init(1.0, 'Control Centre');
        this.add_child(new St.Icon({style_class: 'notch-cc-button-icon', gicon: Gio.icon_new_for_string(iconPath), icon_size: 16}));
        this.menu.actor.add_style_class_name('notch-cc-menu');
        this.menu.setSourceAlignment(1.0);
        this._cancellable = new Gio.Cancellable();
        this._systemActions = SystemActions.getDefault();
        this._client = null;
        this._sink = null;
        this._actionBindings = [];

        const content = new St.BoxLayout({style_class: 'notch-cc', vertical: true});
        const quickControls = new St.BoxLayout({style_class: 'notch-cc-row'});
        quickControls.layout_manager.homogeneous = true;
        quickControls.add_child(this._buildNetwork());
        quickControls.add_child(this._buildToggles());
        content.add_child(quickControls);
        content.add_child(this._buildBrightness());
        content.add_child(this._buildVolume());
        content.add_child(this._buildActions());
        this.menu.box.add_child(content);

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._syncNetwork();
        });
        this.connect('destroy', () => this._onDestroy());

        this._connectNetwork();
        this._connectBrightness();
        this._mixer = getMixerControl();
        this._mixer.connectObject(
            'state-changed', () => this._readSink(),
            'default-sink-changed', () => this._readSink(),
            this);
        this._readSink();
    }

    _buildNetwork() {
        const column = new St.BoxLayout({style_class: 'notch-cc-column', vertical: true, x_expand: true});
        this._wifiTile = tileOf('network-wireless-signal-none-symbolic', 'Wi-Fi');
        this._wifiTile.button.connect('clicked', () => {
            if (this._client)
                this._client.wireless_enabled = !this._client.wireless_enabled;
        });
        this._ethernetTile = tileOf('network-wired-symbolic', 'Ethernet');
        this._ethernetTile.button.connect('clicked', () => this._openSettings('network'));
        column.add_child(this._wifiTile.button);
        column.add_child(this._ethernetTile.button);
        this._syncNetwork();
        return column;
    }

    _buildToggles() {
        const column = new St.BoxLayout({style_class: 'notch-cc-column', vertical: true, x_expand: true});

        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._darkModeToggle = toggleOf('weather-clear-night-symbolic', 'Dark Mode');
        this._darkModeToggle.connect('clicked', () => {
            this._interfaceSettings.set_string('color-scheme', this._darkModeToggle.checked ? 'prefer-dark' : 'default');
        });
        this._interfaceSettings.connectObject('changed::color-scheme', () => this._syncDarkMode(), this);
        this._syncDarkMode();

        this._colorSettings = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
        this._nightLightToggle = toggleOf('night-light-symbolic', 'Night Light');
        this._colorSettings.bind('night-light-enabled', this._nightLightToggle, 'checked', Gio.SettingsBindFlags.DEFAULT);

        this._notificationSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        this._doNotDisturbToggle = toggleOf('notifications-disabled-symbolic', 'Do Not Disturb');
        this._notificationSettings.bind('show-banners', this._doNotDisturbToggle, 'checked', Gio.SettingsBindFlags.INVERT_BOOLEAN);

        column.add_child(this._darkModeToggle);
        column.add_child(this._nightLightToggle);
        column.add_child(this._doNotDisturbToggle);
        return column;
    }

    _buildBrightness() {
        this._brightnessSlider = new Slider(0);
        this._brightnessSliderId = this._brightnessSlider.connect('notify::value',
            () => this._setBrightness(this._brightnessSlider.value));
        this._brightnessRow = this._buildSliderRow('Brightness', new St.Icon({
            style_class: 'notch-cc-slider-icon',
            icon_name: 'display-brightness-symbolic',
            y_align: Clutter.ActorAlign.CENTER,
        }), this._brightnessSlider, step => this._setBrightness(this._brightnessSlider.value + step * BRIGHTNESS_STEP));
        this._brightnessRow.visible = false;
        return this._brightnessRow;
    }

    _buildVolume() {
        this._volumeIcon = new St.Icon({icon_name: 'audio-volume-high-symbolic', icon_size: 16});
        const muteButton = new St.Button({
            style_class: 'notch-cc-round',
            accessible_name: 'Mute',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._volumeIcon,
        });
        muteButton.connect('clicked', () => this._sink?.change_is_muted(!this._sink.is_muted));
        this._volumeSlider = new Slider(0);
        this._volumeSliderId = this._volumeSlider.connect('notify::value',
            () => this._setVolume(this._volumeSlider.value));
        this._volumeRow = this._buildSliderRow('Sound', muteButton, this._volumeSlider,
            step => this._setVolume(this._volumeSlider.value + step * VOLUME_STEP));
        this._volumeRow.visible = false;
        return this._volumeRow;
    }

    _buildSliderRow(title, leadingActor, slider, onStep) {
        const section = new St.BoxLayout({style_class: 'notch-cc-section', vertical: true});
        section.add_child(new St.Label({style_class: 'notch-cc-section-title', text: title}));
        const row = new St.BoxLayout({style_class: 'notch-cc-slider-row'});
        const decreaseButton = roundButtonOf('list-remove-symbolic', `Decrease ${title.toLowerCase()}`);
        decreaseButton.connect('clicked', () => onStep(-1));
        const increaseButton = roundButtonOf('list-add-symbolic', `Increase ${title.toLowerCase()}`);
        increaseButton.connect('clicked', () => onStep(1));
        slider.x_expand = true;
        slider.y_align = Clutter.ActorAlign.CENTER;
        slider.accessible_name = title;
        row.add_child(leadingActor);
        row.add_child(decreaseButton);
        row.add_child(slider);
        row.add_child(increaseButton);
        section.add_child(row);
        return section;
    }

    _buildActions() {
        const row = new St.BoxLayout({style_class: 'notch-cc-actions'});
        const settingsButton = roundButtonOf('org.gnome.Settings-symbolic', 'Settings');
        settingsButton.connect('clicked', () => this._openSettings());
        const screenshotButton = roundButtonOf('camera-photo-symbolic', 'Screenshot');
        screenshotButton.connect('clicked', () => this._runAction(() => this._systemActions.activateScreenshotUI()));
        row.add_child(settingsButton);
        row.add_child(screenshotButton);
        row.add_child(new St.Widget({x_expand: true}));

        const sessionActions = [
            ['system-lock-screen-symbolic', 'Lock', 'can-lock-screen', () => this._systemActions.activateLockScreen()],
            ['media-playback-pause-symbolic', 'Suspend', 'can-suspend', () => this._systemActions.activateSuspend()],
            ['system-log-out-symbolic', 'Log Out', 'can-logout', () => this._systemActions.activateLogout()],
            ['system-shutdown-symbolic', 'Power Off', 'can-power-off', () => this._systemActions.activatePowerOff()],
        ];
        for (const [iconName, accessibleName, capability, activate] of sessionActions) {
            const button = roundButtonOf(iconName, accessibleName);
            button.connect('clicked', () => this._runAction(activate));
            this._actionBindings.push(
                this._systemActions.bind_property(capability, button, 'visible', GObject.BindingFlags.SYNC_CREATE));
            row.add_child(button);
        }
        return row;
    }

    _runAction(activate) {
        this.menu.close();
        try {
            activate();
        } catch (actionError) {
            console.warn(`Notch Island: control centre action failed: ${actionError.message}`);
        }
    }

    _openSettings(panel) {
        this.menu.close();
        try {
            if (panel)
                Gio.Subprocess.new(['gnome-control-center', panel], Gio.SubprocessFlags.NONE);
            else
                Shell.AppSystem.get_default().lookup_app(SETTINGS_APP_ID)?.activate();
        } catch (launchError) {
            console.warn(`Notch Island: opening Settings failed: ${launchError.message}`);
        }
    }

    async _connectNetwork() {
        try {
            this._client = await NM.Client.new_async(this._cancellable);
        } catch (networkError) {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notch Island: NetworkManager unavailable: ${networkError.message}`);
            return;
        }
        if (this._cancellable.is_cancelled()) {
            this._client = null;
            return;
        }
        this._client.connectObject(
            'notify::wireless-enabled', () => this._syncNetwork(),
            'notify::active-connections', () => this._syncNetwork(),
            'notify::primary-connection', () => this._syncNetwork(),
            'device-added', () => this._syncNetwork(),
            'device-removed', () => this._syncNetwork(),
            this);
        this._syncNetwork();
    }

    _syncNetwork() {
        const devices = this._client?.get_devices() ?? [];
        const wifiDevices = devices.filter(device => device.device_type === NM.DeviceType.WIFI);
        const ethernetDevices = devices.filter(device => device.device_type === NM.DeviceType.ETHERNET);
        const isActivated = device => device.state === NM.DeviceState.ACTIVATED;

        const wifiDevice = wifiDevices.find(isActivated);
        const accessPoint = wifiDevice?.active_access_point;
        const isWifiEnabled = this._client?.wireless_enabled ?? false;
        let wifiStatus = 'Not connected';
        let wifiIcon = 'network-wireless-offline-symbolic';
        if (!this._client) {
            wifiStatus = 'Unavailable';
        } else if (wifiDevices.length === 0) {
            wifiStatus = 'No adapter';
        } else if (!isWifiEnabled) {
            wifiStatus = 'Off';
            wifiIcon = 'network-wireless-disabled-symbolic';
        } else if (accessPoint) {
            wifiStatus = NM.utils_ssid_to_utf8(accessPoint.get_ssid()?.get_data() ?? []) || 'Connected';
            wifiIcon = wifiSignalIconOf(accessPoint.strength);
        }
        this._wifiTile.subtitle.text = wifiStatus;
        this._wifiTile.icon.icon_name = wifiIcon;
        this._wifiTile.button.checked = isWifiEnabled && wifiDevices.length > 0;
        this._wifiTile.button.reactive = wifiDevices.length > 0;

        const ethernetDevice = ethernetDevices.find(isActivated);
        let ethernetStatus = 'Disconnected';
        if (!this._client)
            ethernetStatus = 'Unavailable';
        else if (ethernetDevices.length === 0)
            ethernetStatus = 'No adapter';
        else if (ethernetDevice)
            ethernetStatus = 'Connected';
        this._ethernetTile.subtitle.text = ethernetStatus;
        this._ethernetTile.icon.icon_name = ethernetDevice ? 'network-wired-symbolic' : 'network-wired-disconnected-symbolic';
        this._ethernetTile.button.checked = ethernetDevice !== undefined;
    }

    _syncDarkMode() {
        this._darkModeToggle.checked = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
    }

    _connectBrightness() {
        const BrightnessProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML('org.gnome.SettingsDaemon.Power.Screen'));
        this._brightnessProxy = new BrightnessProxy(Gio.DBus.session, BRIGHTNESS_BUS_NAME, BRIGHTNESS_OBJECT_PATH,
            (proxy, proxyError) => {
                if (proxyError) {
                    if (!this._cancellable.is_cancelled())
                        console.warn(`Notch Island: brightness unavailable: ${proxyError.message}`);
                    return;
                }
                proxy.connectObject('g-properties-changed', () => this._syncBrightness(), this);
                this._syncBrightness();
            }, this._cancellable);
    }

    _syncBrightness() {
        const brightness = this._brightnessProxy.Brightness;
        const hasBacklight = Number.isInteger(brightness) && brightness >= 0;
        this._brightnessRow.visible = hasBacklight;
        if (hasBacklight)
            this._setSliderQuietly(this._brightnessSlider, this._brightnessSliderId, brightness / 100);
    }

    _setBrightness(level) {
        if (this._brightnessRow.visible)
            this._brightnessProxy.Brightness = Math.round(clampLevel(level) * 100);
    }

    _readSink() {
        this._sink?.disconnectObject(this);
        this._sink = this._mixer.get_state() === Gvc.MixerControlState.READY ? this._mixer.get_default_sink() : null;
        this._sink?.connectObject(
            'notify::volume', () => this._syncVolume(),
            'notify::is-muted', () => this._syncVolume(),
            this);
        this._syncVolume();
    }

    _syncVolume() {
        this._volumeRow.visible = this._sink !== null;
        if (!this._sink)
            return;
        const level = this._sink.is_muted ? 0 : clampLevel(this._sink.volume / this._mixer.get_vol_max_norm());
        this._setSliderQuietly(this._volumeSlider, this._volumeSliderId, level);
        this._volumeIcon.icon_name = volumeIconOf(level);
    }

    _setVolume(level) {
        if (!this._sink)
            return;
        const targetLevel = clampLevel(level);
        this._sink.volume = targetLevel * this._mixer.get_vol_max_norm();
        if (this._sink.is_muted !== (targetLevel === 0))
            this._sink.change_is_muted(targetLevel === 0);
        this._sink.push_volume();
    }

    _setSliderQuietly(slider, handlerId, level) {
        slider.block_signal_handler(handlerId);
        slider.value = level;
        slider.unblock_signal_handler(handlerId);
    }

    _onDestroy() {
        this._cancellable.cancel();
        this._mixer.disconnectObject(this);
        this._sink?.disconnectObject(this);
        this._sink = null;
        this._client?.disconnectObject(this);
        this._client = null;
        this._brightnessProxy?.disconnectObject(this);
        this._brightnessProxy = null;
        this._interfaceSettings.disconnectObject(this);
        Gio.Settings.unbind(this._nightLightToggle, 'checked');
        Gio.Settings.unbind(this._doNotDisturbToggle, 'checked');
        for (const binding of this._actionBindings)
            binding.unbind();
        this._actionBindings = [];
    }
});
