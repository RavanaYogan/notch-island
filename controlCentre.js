import Clutter from 'gi://Clutter';
import Gdm from 'gi://Gdm';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeBluetooth from 'gi://GnomeBluetooth?version=3.0';
import GObject from 'gi://GObject';
import Gvc from 'gi://Gvc';
import Meta from 'gi://Meta';
import NM from 'gi://NM';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import {loadInterfaceXML} from 'resource:///org/gnome/shell/misc/fileUtils.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

import {SHELL_MAJOR, VERTICAL, closeMenuAtOnce} from './compat.js';
import {QuickList} from './quickList.js';

Gio._promisify(NM.Client, 'new_async');

const BRIGHTNESS_BUS_NAME = 'org.gnome.SettingsDaemon.Power';
const BRIGHTNESS_OBJECT_PATH = '/org/gnome/SettingsDaemon/Power';
const RFKILL_BUS_NAME = 'org.gnome.SettingsDaemon.Rfkill';
const RFKILL_OBJECT_PATH = '/org/gnome/SettingsDaemon/Rfkill';
// power-profiles-daemon's newer name, which GNOME Shell uses (and ships the interface of) from 48.
const POWER_PROFILES_BUS_NAME = SHELL_MAJOR >= 48 ? 'org.freedesktop.UPower.PowerProfiles' : 'net.hadess.PowerProfiles';
const POWER_PROFILES_OBJECT_PATH = SHELL_MAJOR >= 48 ? '/org/freedesktop/UPower/PowerProfiles' : '/net/hadess/PowerProfiles';
// Each mode's colour and line are what its pop-up in the notch shows when the mode changes, as on Windows.
export const POWER_PROFILES = [
    {profile: 'power-saver', title: 'Power Saver', iconName: 'power-profile-power-saver-symbolic', color: '#30d158', line: 'Longest battery'},
    {profile: 'balanced', title: 'Balanced', iconName: 'power-profile-balanced-symbolic', color: '#0a84ff', line: 'Everyday use'},
    {profile: 'performance', title: 'Performance', iconName: 'power-profile-performance-symbolic', color: '#ff453a', line: 'Full power'},
];
const POWER_MENU_GAP = 20;
const BRIGHTNESS_STEP = 0.1;
const VOLUME_STEP = 0.05;
const SETTINGS_APP_ID = 'org.gnome.Settings.desktop';

export function clampLevel(level) {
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

export function volumeIconOf(level) {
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

// A tile with an arrow at its end opens its quick list from the arrow, or from a right-click on the tile.
function tileOf(iconName, titleText, hasList = false) {
    const icon = new St.Icon({style_class: 'notch-cc-tile-icon', icon_name: iconName, y_align: Clutter.ActorAlign.CENTER});
    const title = new St.Label({style_class: 'notch-cc-tile-title', text: titleText});
    const subtitle = new St.Label({style_class: 'notch-cc-tile-subtitle'});
    const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    texts.add_child(title);
    texts.add_child(subtitle);
    const content = new St.BoxLayout({style_class: 'notch-cc-tile-content', x_expand: true, x_align: Clutter.ActorAlign.START});
    content.add_child(icon);
    content.add_child(texts);
    let arrow = null;
    if (hasList) {
        arrow = new St.Button({
            style_class: 'notch-cc-tile-arrow',
            accessible_name: `${titleText} list`,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'pan-down-symbolic', icon_size: 12}),
        });
        content.add_child(arrow);
    }
    const button = new St.Button({
        style_class: 'notch-cc-tile',
        can_focus: true,
        x_expand: true,
        y_expand: true,
        button_mask: hasList ? St.ButtonMask.ONE | St.ButtonMask.THREE : St.ButtonMask.ONE,
        child: content,
    });
    return {button, icon, title, subtitle, arrow};
}

function toggleOf(iconName, title) {
    const content = new St.BoxLayout({style_class: 'notch-cc-tile-content', x_expand: true, x_align: Clutter.ActorAlign.START});
    content.add_child(new St.Icon({style_class: 'notch-cc-tile-icon', icon_name: iconName, y_align: Clutter.ActorAlign.CENTER}));
    content.add_child(new St.Label({style_class: 'notch-cc-tile-title', text: title, y_align: Clutter.ActorAlign.CENTER}));
    return new St.Button({style_class: 'notch-cc-toggle', toggle_mode: true, can_focus: true, x_expand: true, y_expand: true, child: content});
}

// The notch's control centre button, whose popup holds connectivity, power mode, display, sound and session controls.
export const ControlCentre = GObject.registerClass({
    Signals: {'power-mode-changed': {param_types: [GObject.TYPE_STRING]}},
}, class ControlCentre extends PanelMenu.Button {
    _init(iconPath) {
        super._init(1.0, 'Control Centre');
        this.add_child(new St.Icon({style_class: 'notch-cc-button-icon', gicon: Gio.icon_new_for_string(iconPath), icon_size: 16}));
        this.menu.actor.add_style_class_name('notch-cc-menu');
        this.menu.setSourceAlignment(1.0);
        this._cancellable = new Gio.Cancellable();
        this._systemActions = SystemActions.getDefault();
        this._client = null;
        this._sink = null;
        this._rfkillProxy = null;
        this._powerProfilesProxy = null;
        this._activeProfile = null;
        this._actionBindings = [];
        this._lockdownSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.lockdown'});

        const content = new St.BoxLayout({style_class: 'notch-cc', ...VERTICAL});
        const quickControls = new St.BoxLayout({style_class: 'notch-cc-row'});
        quickControls.layout_manager.homogeneous = true;
        quickControls.add_child(this._buildNetwork());
        quickControls.add_child(this._buildToggles());
        content.add_child(quickControls);
        content.add_child(this._buildQuickList());
        content.add_child(this._buildPowerModes());
        content.add_child(this._buildBrightness());
        content.add_child(this._buildVolume());
        content.add_child(this._buildActions());
        // The power list floats below the panel like a dropdown instead of making the panel taller.
        const panel = new St.Widget({layout_manager: new Clutter.BinLayout()});
        panel.add_child(content);
        panel.add_child(this._buildPowerMenu());
        this.menu.box.add_child(panel);

        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                this._syncNetwork();
                this._syncBluetooth();
            } else {
                this._powerButton.checked = false;
                this._quickList.close();
            }
        });

        this._connectNetwork();
        this._connectBluetooth();
        this._connectRfkill();
        this._connectPowerProfiles();
        this._connectBrightness();
        this._mixer = getMixerControl();
        this._mixer.connectObject(
            'state-changed', () => this._readSink(),
            'default-sink-changed', () => this._readSink(),
            this);
        this._readSink();
    }

    _buildNetwork() {
        const column = new St.BoxLayout({style_class: 'notch-cc-column', ...VERTICAL, x_expand: true});
        // One tile for the connection in use: Wi-Fi with its network name, or Ethernet while a cable carries it.
        this._networkTile = tileOf('network-wireless-signal-none-symbolic', 'Wi-Fi', true);
        this._isOnEthernet = false;
        this._networkTile.arrow.connect('clicked', () => this._quickList.toggle('wifi'));
        this._networkTile.button.connect('clicked', (_button, clickedButton) => {
            if (clickedButton === Clutter.BUTTON_SECONDARY && this._networkTile.arrow.visible)
                this._quickList.toggle('wifi');
            else if (this._isOnEthernet)
                this._openSettings('network');
            else if (this._client)
                this._client.wireless_enabled = !this._client.wireless_enabled;
        });
        this._bluetoothTile = tileOf('bluetooth-disabled-symbolic', 'Bluetooth', true);
        this._bluetoothTile.arrow.connect('clicked', () => this._quickList.toggle('bluetooth'));
        this._bluetoothTile.button.connect('clicked', (_button, clickedButton) => {
            if (clickedButton === Clutter.BUTTON_SECONDARY)
                this._quickList.toggle('bluetooth');
            else
                this._toggleBluetooth();
        });
        column.add_child(this._networkTile.button);
        column.add_child(this._bluetoothTile.button);
        this._syncNetwork();
        return column;
    }

    _buildQuickList() {
        const control = this;
        this._quickList = new QuickList({
            get networkClient() {
                return control._client;
            },
            get bluetoothClient() {
                return control._bluetoothClient;
            },
            setWifiEnabled: isEnabled => {
                if (this._client)
                    this._client.wireless_enabled = isEnabled;
            },
            setBluetoothOn: () => {
                if (!this._bluetoothClient.default_adapter_powered)
                    this._toggleBluetooth();
            },
            openSettings: panel => this._openSettings(panel),
        });
        this._quickList.connect('kind-changed', () => {
            const kind = this._quickList.kind;
            this._networkTile.arrow.checked = kind === 'wifi';
            this._bluetoothTile.arrow.checked = kind === 'bluetooth';
            if (kind !== null)
                this._powerButton.checked = false;
        });
        // GNOME's password prompt for a new secured network needs the menu out of its way.
        this._quickList.connect('needs-prompt', () => this.menu.close());
        return this._quickList;
    }

    _buildToggles() {
        const column = new St.BoxLayout({style_class: 'notch-cc-column', ...VERTICAL, x_expand: true});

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

        this._airplaneModeToggle = toggleOf('airplane-mode-symbolic', 'Airplane Mode');
        this._airplaneModeToggle.connect('clicked', () => {
            if (this._rfkillProxy?.g_name_owner)
                this._rfkillProxy.AirplaneMode = this._airplaneModeToggle.checked;
        });

        column.add_child(this._darkModeToggle);
        column.add_child(this._nightLightToggle);
        column.add_child(this._airplaneModeToggle);
        return column;
    }

    _buildPowerModes() {
        this._powerModesSection = new St.BoxLayout({style_class: 'notch-cc-section', ...VERTICAL, visible: false});
        this._powerModesSection.add_child(new St.Label({style_class: 'notch-cc-section-title', text: 'Power Mode'}));
        const row = new St.BoxLayout({style_class: 'notch-cc-modes'});
        row.layout_manager.homogeneous = true;
        this._powerModeButtons = new Map();
        for (const {profile, title, iconName} of POWER_PROFILES) {
            const content = new St.BoxLayout({style_class: 'notch-cc-mode-content', ...VERTICAL, x_expand: true});
            content.add_child(new St.Icon({icon_name: iconName, icon_size: 16, x_align: Clutter.ActorAlign.CENTER}));
            content.add_child(new St.Label({style_class: 'notch-cc-mode-label', text: title, x_align: Clutter.ActorAlign.CENTER}));
            const button = new St.Button({style_class: 'notch-cc-mode', accessible_name: title, can_focus: true, x_expand: true, child: content});
            button.connect('clicked', () => {
                if (this._powerProfilesProxy?.g_name_owner)
                    this._powerProfilesProxy.ActiveProfile = profile;
            });
            this._powerModeButtons.set(profile, button);
            row.add_child(button);
        }
        this._powerModesSection.add_child(row);
        return this._powerModesSection;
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
        const section = new St.BoxLayout({style_class: 'notch-cc-section', ...VERTICAL});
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

    // Settings and Screenshot sit on the left; Lock and the Power dropdown on the right.
    _buildActions() {
        const row = new St.BoxLayout({style_class: 'notch-cc-actions'});
        const settingsButton = roundButtonOf('org.gnome.Settings-symbolic', 'Settings');
        settingsButton.connect('clicked', () => this._openSettings());
        const screenshotButton = roundButtonOf('camera-photo-symbolic', 'Screenshot');
        screenshotButton.connect('clicked', () => this._openScreenshotUI());
        const lockButton = roundButtonOf('system-lock-screen-symbolic', 'Lock');
        lockButton.connect('clicked', () => this._runAction(() => this._systemActions.activateLockScreen()));
        this._actionBindings.push(
            this._systemActions.bind_property('can-lock-screen', lockButton, 'visible', GObject.BindingFlags.SYNC_CREATE));

        const powerContent = new St.BoxLayout({style_class: 'notch-cc-power-content'});
        powerContent.add_child(new St.Icon({icon_name: 'system-shutdown-symbolic', icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
        powerContent.add_child(new St.Icon({icon_name: 'pan-down-symbolic', icon_size: 12, y_align: Clutter.ActorAlign.CENTER}));
        this._powerButton = new St.Button({
            style_class: 'notch-cc-round notch-cc-power',
            accessible_name: 'Power',
            can_focus: true,
            toggle_mode: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: powerContent,
        });
        this._powerButton.connect('notify::checked', () => {
            this._powerMenu.visible = this._powerButton.checked;
            if (this._powerButton.checked)
                this._quickList.close();
        });

        row.add_child(settingsButton);
        row.add_child(screenshotButton);
        row.add_child(new St.Widget({x_expand: true}));
        row.add_child(lockButton);
        row.add_child(this._powerButton);
        return row;
    }

    _buildPowerMenu() {
        this._powerMenu = new St.BoxLayout({
            style_class: 'notch-cc-power-menu',
            ...VERTICAL,
            visible: false,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.END,
        });
        this._powerMenu.connect('notify::height', () => {
            this._powerMenu.translation_y = this._powerMenu.height + POWER_MENU_GAP;
        });
        const entries = [
            ['system-shutdown-symbolic', 'Power Off…', 'can-power-off', () => this._systemActions.activatePowerOff()],
            ['system-switch-user-symbolic', 'Switch User…', null, () => this._switchUser()],
            ['system-reboot-symbolic', 'Restart…', 'can-restart', () => this._systemActions.activateRestart()],
            ['system-log-out-symbolic', 'Log Out', 'can-logout', () => this._systemActions.activateLogout()],
        ];
        for (const [iconName, title, capability, activate] of entries) {
            const content = new St.BoxLayout({style_class: 'notch-cc-power-item-content', x_expand: true});
            content.add_child(new St.Icon({icon_name: iconName, icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
            content.add_child(new St.Label({text: title, y_align: Clutter.ActorAlign.CENTER}));
            const item = new St.Button({style_class: 'notch-cc-power-item', can_focus: true, x_expand: true, child: content});
            item.connect('clicked', () => this._runAction(activate));
            if (capability) {
                this._actionBindings.push(
                    this._systemActions.bind_property(capability, item, 'visible', GObject.BindingFlags.SYNC_CREATE));
            } else {
                this._lockdownSettings.bind('disable-user-switching', item, 'visible', Gio.SettingsBindFlags.INVERT_BOOLEAN);
                this._switchUserItem = item;
            }
            this._powerMenu.add_child(item);
        }
        return this._powerMenu;
    }

    // GNOME offers Switch User only with several accounts; like GNOME, lock first and then open the login screen.
    _switchUser() {
        if (this._systemActions.can_switch_user) {
            this._systemActions.activateSwitchUser();
            return;
        }
        Main.screenShield.lock(false);
        Clutter.threads_add_repaint_func_full(Clutter.RepaintFlags.POST_PAINT, () => {
            Gdm.goto_login_session_sync(null);
            return false;
        });
    }

    // Same as GNOME's own quick settings button: open the tool on the next frame, after the menu has let go.
    _openScreenshotUI() {
        global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            Main.screenshotUI.open().catch(screenshotError =>
                console.warn(`Notch Island: opening the screenshot tool failed: ${screenshotError.message}`));
            return GLib.SOURCE_REMOVE;
        });
        closeMenuAtOnce(this.menu);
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
                console.debug(`Notch Island: NetworkManager unavailable: ${networkError.message}`);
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
        const ethernetDevice = ethernetDevices.find(isActivated);
        const wifiDevice = wifiDevices.find(isActivated);
        const tile = this._networkTile;

        // With both up, the primary connection decides; a machine without Wi-Fi always shows its cable.
        const primaryType = this._client?.primary_connection?.type;
        const hasOnlyEthernet = this._client !== null && wifiDevices.length === 0 && ethernetDevices.length > 0;
        this._isOnEthernet = hasOnlyEthernet ||
            (ethernetDevice !== undefined && (!wifiDevice || primaryType === '802-3-ethernet'));
        if (this._isOnEthernet) {
            tile.title.text = 'Ethernet';
            tile.subtitle.text = ethernetDevice ? 'Connected' : 'Disconnected';
            tile.icon.icon_name = ethernetDevice ? 'network-wired-symbolic' : 'network-wired-disconnected-symbolic';
            tile.button.checked = ethernetDevice !== undefined;
            tile.button.visible = true;
            return;
        }

        const accessPoint = wifiDevice?.active_access_point;
        const isWifiEnabled = this._client?.wireless_enabled ?? false;
        let wifiStatus = 'Not connected';
        let wifiIcon = 'network-wireless-offline-symbolic';
        if (!this._client) {
            wifiStatus = 'Unavailable';
        } else if (!isWifiEnabled) {
            wifiStatus = 'Off';
            wifiIcon = 'network-wireless-disabled-symbolic';
        } else if (accessPoint) {
            wifiStatus = NM.utils_ssid_to_utf8(accessPoint.get_ssid()?.get_data() ?? []) || 'Connected';
            wifiIcon = wifiSignalIconOf(accessPoint.strength);
        }
        tile.title.text = 'Wi-Fi';
        tile.subtitle.text = wifiStatus;
        tile.icon.icon_name = wifiIcon;
        tile.button.checked = isWifiEnabled && wifiDevices.length > 0;
        // A tile for hardware the machine does not have would only be a dead button.
        tile.button.visible = !this._client || wifiDevices.length > 0;
        tile.arrow.visible = wifiDevices.length > 0;
        if (this._quickList?.kind === 'wifi' && wifiDevices.length === 0)
            this._quickList.close();
        this._quickList?.queueRender();
    }

    _connectBluetooth() {
        this._bluetoothClient = new GnomeBluetooth.Client();
        this._bluetoothClient.connectObject(
            'notify::default-adapter', () => this._syncBluetooth(),
            'notify::default-adapter-powered', () => this._syncBluetooth(),
            'notify::default-adapter-state', () => this._syncBluetooth(),
            'device-added', () => this._syncBluetooth(),
            'device-removed', () => this._syncBluetooth(),
            this);
        this._syncBluetooth();
    }

    _syncBluetooth() {
        const client = this._bluetoothClient;
        const hasAdapter = client.default_adapter_state !== GnomeBluetooth.AdapterState.ABSENT;
        const isOn = hasAdapter && client.default_adapter_powered;
        let status = 'No adapter';
        if (hasAdapter && !isOn) {
            status = 'Off';
        } else if (isOn) {
            const devices = client.get_devices();
            status = 'On';
            for (let index = 0; index < devices.get_n_items(); index++) {
                const device = devices.get_item(index);
                if (device.connected) {
                    status = device.alias || device.name || 'Connected';
                    break;
                }
            }
        }
        this._bluetoothTile.subtitle.text = status;
        this._bluetoothTile.icon.icon_name = isOn ? 'bluetooth-active-symbolic' : 'bluetooth-disabled-symbolic';
        this._bluetoothTile.button.checked = isOn;
        this._quickList?.queueRender();
    }

    // Without an adapter there is nothing to switch, so the tile opens Bluetooth settings instead.
    _toggleBluetooth() {
        const client = this._bluetoothClient;
        if (client.default_adapter_state === GnomeBluetooth.AdapterState.ABSENT) {
            this._openSettings('bluetooth');
            return;
        }
        const isOn = client.default_adapter_powered;
        const hasRfkill = Boolean(this._rfkillProxy?.g_name_owner);
        if (hasRfkill)
            this._rfkillProxy.BluetoothAirplaneMode = isOn;
        if (!isOn || !hasRfkill)
            client.default_adapter_powered = !isOn;
    }

    _connectRfkill() {
        const RfkillProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML('org.gnome.SettingsDaemon.Rfkill'));
        new RfkillProxy(Gio.DBus.session, RFKILL_BUS_NAME, RFKILL_OBJECT_PATH, (proxy, proxyError) => {
            if (proxyError) {
                if (!this._cancellable.is_cancelled())
                    console.debug(`Notch Island: airplane mode unavailable: ${proxyError.message}`);
                return;
            }
            this._rfkillProxy = proxy;
            proxy.connectObject('g-properties-changed', () => {
                this._syncAirplaneMode();
                this._syncBluetooth();
            }, this);
            this._syncAirplaneMode();
        }, this._cancellable);
    }

    _syncAirplaneMode() {
        this._airplaneModeToggle.checked = Boolean(this._rfkillProxy?.AirplaneMode);
    }

    _connectPowerProfiles() {
        const PowerProfilesProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML(POWER_PROFILES_BUS_NAME));
        new PowerProfilesProxy(Gio.DBus.system, POWER_PROFILES_BUS_NAME, POWER_PROFILES_OBJECT_PATH, (proxy, proxyError) => {
            if (proxyError) {
                if (!this._cancellable.is_cancelled())
                    console.debug(`Notch Island: power modes unavailable: ${proxyError.message}`);
                return;
            }
            this._powerProfilesProxy = proxy;
            proxy.connectObject(
                'g-properties-changed', () => this._syncPowerModes(),
                'notify::g-name-owner', () => this._syncPowerModes(),
                this);
            this._syncPowerModes();
        }, this._cancellable);
    }

    // Only the modes the machine offers are shown, and the section hides when power-profiles-daemon is missing.
    _syncPowerModes() {
        const proxy = this._powerProfilesProxy;
        const profiles = proxy?.g_name_owner ? proxy.Profiles ?? [] : [];
        const available = new Set(profiles.map(entry => entry.Profile?.unpack()));
        this._powerModesSection.visible = available.size > 0;
        for (const [profile, button] of this._powerModeButtons) {
            button.visible = available.has(profile);
            button.checked = proxy?.ActiveProfile === profile;
        }
        // Every change announces itself, whoever made it; the mode read at start does not.
        const activeProfile = available.size > 0 ? proxy.ActiveProfile ?? null : null;
        const previousProfile = this._activeProfile;
        this._activeProfile = activeProfile;
        if (previousProfile !== null && activeProfile !== null && activeProfile !== previousProfile)
            this.emit('power-mode-changed', activeProfile);
    }

    _syncDarkMode() {
        this._darkModeToggle.checked = this._interfaceSettings.get_string('color-scheme') === 'prefer-dark';
    }

    _connectBrightness() {
        // From 49 GNOME Shell drives the backlight itself and the settings daemon's interface is gone.
        if (Main.brightnessManager) {
            Main.brightnessManager.connectObject('changed', () => this._watchBrightnessScale(), this);
            this._watchBrightnessScale();
            return;
        }
        const BrightnessProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML('org.gnome.SettingsDaemon.Power.Screen'));
        this._brightnessProxy = new BrightnessProxy(Gio.DBus.session, BRIGHTNESS_BUS_NAME, BRIGHTNESS_OBJECT_PATH,
            (proxy, proxyError) => {
                if (proxyError) {
                    if (!this._cancellable.is_cancelled())
                        console.debug(`Notch Island: brightness unavailable: ${proxyError.message}`);
                    return;
                }
                proxy.connectObject('g-properties-changed', () => this._syncBrightness(), this);
                this._syncBrightness();
            }, this._cancellable);
    }

    _watchBrightnessScale() {
        this._brightnessScale?.disconnectObject(this);
        this._brightnessScale = Main.brightnessManager.globalScale ?? null;
        this._brightnessScale?.connectObject('notify::value', () => this._syncBrightness(), this);
        this._syncBrightness();
    }

    _syncBrightness() {
        if (Main.brightnessManager) {
            this._brightnessRow.visible = this._brightnessScale !== null;
            if (this._brightnessScale)
                this._setSliderQuietly(this._brightnessSlider, this._brightnessSliderId, this._brightnessScale.value);
            return;
        }
        const brightness = this._brightnessProxy.Brightness;
        const hasBacklight = Number.isInteger(brightness) && brightness >= 0;
        this._brightnessRow.visible = hasBacklight;
        if (hasBacklight)
            this._setSliderQuietly(this._brightnessSlider, this._brightnessSliderId, brightness / 100);
    }

    _setBrightness(level) {
        if (!this._brightnessRow.visible)
            return;
        if (this._brightnessScale)
            this._brightnessScale.value = clampLevel(level);
        else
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
        Main.brightnessManager?.disconnectObject(this);
        this._brightnessScale?.disconnectObject(this);
        this._brightnessScale = null;
        this._bluetoothClient.disconnectObject(this);
        this._bluetoothClient = null;
        this._rfkillProxy?.disconnectObject(this);
        this._rfkillProxy = null;
        this._powerProfilesProxy?.disconnectObject(this);
        this._powerProfilesProxy = null;
        this._interfaceSettings.disconnectObject(this);
        Gio.Settings.unbind(this._nightLightToggle, 'checked');
        Gio.Settings.unbind(this._switchUserItem, 'visible');
        for (const binding of this._actionBindings)
            binding.unbind();
        this._actionBindings = [];
        super._onDestroy();
    }
});
