import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeBluetooth from 'gi://GnomeBluetooth?version=3.0';
import GObject from 'gi://GObject';
import NM from 'gi://NM';
import St from 'gi://St';

import {VERTICAL} from './compat.js';

Gio._promisify(NM.DeviceWifi.prototype, 'request_scan_async', 'request_scan_finish');
Gio._promisify(NM.Device.prototype, 'disconnect_async', 'disconnect_finish');
Gio._promisify(NM.Client.prototype, 'activate_connection_async', 'activate_connection_finish');
Gio._promisify(NM.Client.prototype, 'add_and_activate_connection_async', 'add_and_activate_connection_finish');
Gio._promisify(GnomeBluetooth.Client.prototype, 'connect_service', 'connect_service_finish');

const MAX_NETWORKS = 24;
// A join or a Bluetooth switch that never reports back stops showing as busy after this long.
const BUSY_TIMEOUT_SECONDS = 20;
const SETTINGS_PANELS = {wifi: 'wifi', bluetooth: 'bluetooth'};
const TITLES = {wifi: 'Wi-Fi networks', bluetooth: 'Bluetooth devices'};

function wifiBarsIconOf(strength) {
    if (strength > 80)
        return 'network-wireless-signal-excellent-symbolic';
    if (strength > 55)
        return 'network-wireless-signal-good-symbolic';
    if (strength > 30)
        return 'network-wireless-signal-ok-symbolic';
    return strength > 5 ? 'network-wireless-signal-weak-symbolic' : 'network-wireless-signal-none-symbolic';
}

function ssidTextOf(bytes) {
    const data = bytes?.get_data();
    return data && data.length > 0 ? NM.utils_ssid_to_utf8(data) : '';
}

function isSecured(accessPoint) {
    return (accessPoint.flags & NM['80211ApFlags'].PRIVACY) !== 0 ||
        accessPoint.wpa_flags !== 0 || accessPoint.rsn_flags !== 0;
}

function warnUnlessCancelled(what, error) {
    if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
        console.warn(`Notch Island: ${what} failed: ${error.message}`);
}

// The list that drops down in the control centre from the Wi-Fi or Bluetooth tile's arrow: nearby networks to
// join and paired devices to connect, like the Windows notch's quick list. A secured network that has no saved
// password is joined through GNOME's own password prompt.
export const QuickList = GObject.registerClass({
    Signals: {'kind-changed': {}, 'needs-prompt': {}},
}, class QuickList extends St.BoxLayout {
    // `host` gives the NetworkManager client (null until it is ready), the Bluetooth client, and ways to switch
    // Wi-Fi and Bluetooth on and to open a Settings panel.
    _init(host) {
        super._init({style_class: 'notch-cc-list', ...VERTICAL, visible: false});
        this._host = host;
        this.kind = null;
        this._cancellable = new Gio.Cancellable();
        this._isScanning = false;
        this._joiningSsid = null;
        this._busyDevices = new Map();
        this._busyTimeoutIds = new Set();
        this._renderIdleId = 0;
        this._watchedDevice = null;
        this._watchedBluetoothDevices = new Set();

        const header = new St.BoxLayout({style_class: 'notch-cc-list-header'});
        this._title = new St.Label({style_class: 'notch-cc-tile-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._status = new St.Label({style_class: 'notch-cc-tile-subtitle', y_align: Clutter.ActorAlign.CENTER});
        const settingsButton = new St.Button({style_class: 'notch-text-button', label: 'Settings', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        settingsButton.connect('clicked', () => this._host.openSettings(SETTINGS_PANELS[this.kind]));
        const closeButton = new St.Button({
            style_class: 'notch-cc-list-close',
            accessible_name: 'Close',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 12}),
        });
        closeButton.connect('clicked', () => this.close());
        header.add_child(this._title);
        header.add_child(this._status);
        header.add_child(settingsButton);
        header.add_child(closeButton);

        this._rows = new St.BoxLayout({style_class: 'notch-cc-list-rows', ...VERTICAL});
        this._scroll = new St.ScrollView({
            style_class: 'notch-cc-list-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.EXTERNAL,
            child: this._rows,
        });
        this._message = new St.BoxLayout({style_class: 'notch-cc-list-message', ...VERTICAL, x_align: Clutter.ActorAlign.CENTER});

        this.add_child(header);
        this.add_child(this._scroll);
        this.add_child(this._message);
        this.connect('destroy', () => this._onDestroy());
    }

    // Opens the list, or closes it when it already shows this kind.
    toggle(kind) {
        if (this.kind === kind) {
            this.close();
            return;
        }
        this.kind = kind;
        this._title.text = TITLES[kind];
        this._scroll.vadjustment.value = 0;
        this.visible = true;
        this.emit('kind-changed');
        this._watch();
        this.render();
        if (kind === 'wifi')
            this._scan();
    }

    close() {
        if (this.kind === null)
            return;
        this.kind = null;
        this.visible = false;
        this._unwatch();
        this._rows.destroy_all_children();
        this._message.destroy_all_children();
        this.emit('kind-changed');
    }

    // Called when the connection state changes; renders once per main loop turn however many signals arrive.
    queueRender() {
        if (this.kind === null || this._renderIdleId)
            return;
        this._renderIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._renderIdleId = 0;
            this.render();
            return GLib.SOURCE_REMOVE;
        });
    }

    render() {
        this._rows.destroy_all_children();
        this._message.destroy_all_children();
        if (this.kind === 'wifi')
            this._renderWifi();
        else if (this.kind === 'bluetooth')
            this._renderBluetooth();
        this._scroll.visible = this._rows.get_n_children() > 0;
        this._message.visible = this._message.get_n_children() > 0;
    }

    _watch() {
        this._unwatch();
        if (this.kind === 'wifi') {
            this._watchedDevice = this._wifiDevice();
            this._watchedDevice?.connectObject(
                'access-point-added', () => this.queueRender(),
                'access-point-removed', () => this.queueRender(),
                'notify::active-access-point', () => this.queueRender(),
                'state-changed', () => this._onWifiStateChanged(),
                this);
        }
    }

    _unwatch() {
        this._watchedDevice?.disconnectObject(this);
        this._watchedDevice = null;
        for (const device of this._watchedBluetoothDevices)
            device.disconnectObject(this);
        this._watchedBluetoothDevices.clear();
    }

    _wifiDevice() {
        const devices = this._host.networkClient?.get_devices() ?? [];
        const wifiDevices = devices.filter(device => device.device_type === NM.DeviceType.WIFI);
        return wifiDevices.find(device => device.state === NM.DeviceState.ACTIVATED) ?? wifiDevices[0] ?? null;
    }

    async _scan() {
        const device = this._wifiDevice();
        if (this._isScanning || !device || !this._host.networkClient?.wireless_enabled)
            return;
        this._isScanning = true;
        this.render();
        try {
            await device.request_scan_async(this._cancellable);
        } catch (scanError) {
            // NetworkManager refuses a scan right after another one; the networks it already knows still show.
            if (!scanError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.debug(`Notch Island: Wi-Fi scan: ${scanError.message}`);
        }
        this._isScanning = false;
        this.queueRender();
    }

    _onWifiStateChanged() {
        const state = this._watchedDevice?.state;
        if (state === NM.DeviceState.ACTIVATED || state === NM.DeviceState.FAILED || state === NM.DeviceState.DISCONNECTED)
            this._joiningSsid = null;
        this.queueRender();
    }

    // Networks to show, one per name, the strongest signal of each, with the connected one first, then saved ones.
    _networks(device) {
        const savedConnections = new Map();
        for (const connection of this._host.networkClient.get_connections()) {
            const ssid = ssidTextOf(connection.get_setting_wireless()?.get_ssid());
            if (ssid)
                savedConnections.set(ssid, connection);
        }
        const activeSsid = ssidTextOf(device.active_access_point?.get_ssid());
        const networks = new Map();
        for (const accessPoint of device.get_access_points()) {
            const ssid = ssidTextOf(accessPoint.get_ssid());
            if (!ssid)
                continue;
            const known = networks.get(ssid);
            if (known && known.strength >= accessPoint.strength)
                continue;
            networks.set(ssid, {
                ssid,
                accessPoint,
                strength: accessPoint.strength,
                isSecured: isSecured(accessPoint),
                isConnected: ssid === activeSsid,
                connection: savedConnections.get(ssid) ?? null,
            });
        }
        const rankOf = network => (network.isConnected ? 2 : 0) + (network.connection ? 1 : 0);
        return [...networks.values()]
            .sort((first, second) => rankOf(second) - rankOf(first) || second.strength - first.strength)
            .slice(0, MAX_NETWORKS);
    }

    _renderWifi() {
        this._status.text = this._isScanning ? 'Searching…' : '';
        const client = this._host.networkClient;
        const device = this._wifiDevice();
        if (!client || !device) {
            this._say('No Wi-Fi adapter');
            return;
        }
        if (!client.wireless_enabled) {
            this._say('Wi-Fi is off', 'Turn on', () => {
                this._host.setWifiEnabled(true);
                // The adapter needs a moment to come up before it can look for networks.
                this._delay(2, () => this._scan());
            });
            return;
        }
        if (this._watchedDevice !== device)
            this._watch();
        const networks = this._networks(device);
        for (const network of networks)
            this._rows.add_child(this._wifiRowOf(device, network));
        if (networks.length === 0 && !this._isScanning)
            this._say('No networks found', 'Try again', () => this._scan());
    }

    _wifiRowOf(device, network) {
        let note = null;
        if (network.ssid === this._joiningSsid)
            note = this._noteOf('Joining…', false);
        else if (network.isConnected)
            note = this._noteOf('Connected', true);
        else if (network.isSecured && !network.connection)
            note = new St.Icon({style_class: 'notch-cc-list-note', icon_name: 'channel-secure-symbolic', icon_size: 12});
        else if (!network.isSecured)
            note = this._noteOf('Open', false);
        const row = this._rowOf(wifiBarsIconOf(network.strength), network.ssid, network.isConnected, note);
        row.accessible_name = network.isConnected ? `Disconnect from ${network.ssid}` : `Join ${network.ssid}`;
        row.connect('clicked', () => this._onNetworkClicked(device, network));
        return row;
    }

    async _onNetworkClicked(device, network) {
        if (this._joiningSsid !== null)
            return;
        const client = this._host.networkClient;
        try {
            if (network.isConnected) {
                await device.disconnect_async(this._cancellable);
                return;
            }
            this._joiningSsid = network.ssid;
            this.render();
            this._delay(BUSY_TIMEOUT_SECONDS, () => {
                this._joiningSsid = null;
            });
            const path = network.accessPoint.get_path();
            if (network.connection) {
                await client.activate_connection_async(network.connection, device, path, this._cancellable);
            } else {
                // NetworkManager asks GNOME for the password, which shows its own prompt above the menu.
                if (network.isSecured)
                    this.emit('needs-prompt');
                await client.add_and_activate_connection_async(null, device, path, this._cancellable);
            }
        } catch (joinError) {
            this._joiningSsid = null;
            warnUnlessCancelled(network.isConnected ? 'leaving a Wi-Fi network' : 'joining a Wi-Fi network', joinError);
            this._status.text = network.isConnected ? 'Could not disconnect' : 'Could not join';
            return;
        }
        this.queueRender();
    }

    _bluetoothDevices() {
        const store = this._host.bluetoothClient.get_devices();
        const devices = [];
        for (let index = 0; index < store.get_n_items(); index++) {
            const device = store.get_item(index);
            if (device.paired || device.connected)
                devices.push(device);
        }
        return devices.sort((first, second) => Number(second.connected) - Number(first.connected) ||
            (first.alias || first.name || '').localeCompare(second.alias || second.name || ''));
    }

    _renderBluetooth() {
        this._status.text = '';
        const client = this._host.bluetoothClient;
        if (client.default_adapter_state === GnomeBluetooth.AdapterState.ABSENT) {
            this._say('No Bluetooth adapter');
            return;
        }
        if (!client.default_adapter_powered) {
            this._say('Bluetooth is off', 'Turn on', () => this._host.setBluetoothOn(true));
            return;
        }
        const devices = this._bluetoothDevices();
        if (devices.length === 0) {
            this._say('No paired devices', 'Add a device', () => this._host.openSettings('bluetooth'));
            return;
        }
        for (const device of devices) {
            if (!this._watchedBluetoothDevices.has(device)) {
                this._watchedBluetoothDevices.add(device);
                device.connectObject(
                    'notify::connected', () => this.queueRender(),
                    'notify::alias', () => this.queueRender(),
                    'notify::paired', () => this.queueRender(),
                    this);
            }
            this._rows.add_child(this._bluetoothRowOf(device));
        }
    }

    _bluetoothRowOf(device) {
        const path = device.get_object_path();
        // The busy note goes once the device reports the state it was asked for.
        if (this._busyDevices.get(path) === device.connected)
            this._busyDevices.delete(path);
        const isBusy = this._busyDevices.has(path);
        let note = null;
        if (isBusy)
            note = this._noteOf(device.connected ? 'Disconnecting…' : 'Connecting…', false);
        else if (device.connected)
            note = this._noteOf('Connected', true);
        const name = device.alias || device.name || 'Unknown device';
        const row = this._rowOf(device.icon || 'bluetooth-active-symbolic', name, device.connected, note);
        row.accessible_name = device.connected ? `Disconnect ${name}` : `Connect ${name}`;
        row.connect('clicked', () => this._onDeviceClicked(device, path));
        return row;
    }

    async _onDeviceClicked(device, path) {
        if (this._busyDevices.has(path))
            return;
        const wantsConnected = !device.connected;
        this._busyDevices.set(path, wantsConnected);
        this.render();
        this._delay(BUSY_TIMEOUT_SECONDS, () => this._busyDevices.delete(path));
        try {
            await this._host.bluetoothClient.connect_service(path, wantsConnected, this._cancellable);
        } catch (switchError) {
            this._busyDevices.delete(path);
            warnUnlessCancelled(`${wantsConnected ? 'connecting' : 'disconnecting'} a Bluetooth device`, switchError);
            if (this.kind === 'bluetooth') {
                this.render();
                this._status.text = wantsConnected ? 'Could not connect' : 'Could not disconnect';
            }
            return;
        }
        this.queueRender();
    }

    _rowOf(iconName, text, isActive, note) {
        const circle = new St.Icon({style_class: 'notch-cc-list-icon', icon_name: iconName, icon_size: 14, y_align: Clutter.ActorAlign.CENTER});
        const label = new St.Label({style_class: 'notch-cc-list-name', text, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        if (isActive)
            label.add_style_class_name('notch-cc-list-name-active');
        const content = new St.BoxLayout({style_class: 'notch-cc-list-row-content', x_expand: true});
        content.add_child(circle);
        content.add_child(label);
        if (note) {
            note.y_align = Clutter.ActorAlign.CENTER;
            content.add_child(note);
        }
        return new St.Button({style_class: 'notch-cc-list-row', can_focus: true, x_expand: true, child: content});
    }

    _noteOf(text, isAccent) {
        const note = new St.Label({style_class: 'notch-cc-list-note', text});
        if (isAccent)
            note.add_style_class_name('notch-cc-list-note-accent');
        return note;
    }

    _say(text, actionText = null, act = null) {
        this._message.add_child(new St.Label({style_class: 'notch-cc-list-message-text', text, x_align: Clutter.ActorAlign.CENTER}));
        if (!actionText)
            return;
        const button = new St.Button({style_class: 'notch-cc-list-action', label: actionText, can_focus: true, x_align: Clutter.ActorAlign.CENTER});
        button.connect('clicked', act);
        this._message.add_child(button);
    }

    // Runs `callback` after `seconds`, then renders again; every pending run is dropped when the list is destroyed.
    _delay(seconds, callback) {
        const timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._busyTimeoutIds.delete(timeoutId);
            callback();
            this.queueRender();
            return GLib.SOURCE_REMOVE;
        });
        this._busyTimeoutIds.add(timeoutId);
    }

    _onDestroy() {
        this._cancellable.cancel();
        this._unwatch();
        if (this._renderIdleId)
            GLib.source_remove(this._renderIdleId);
        this._renderIdleId = 0;
        for (const timeoutId of this._busyTimeoutIds)
            GLib.source_remove(timeoutId);
        this._busyTimeoutIds.clear();
    }
});
