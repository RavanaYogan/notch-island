import Gio from 'gi://Gio';
import GnomeBluetooth from 'gi://GnomeBluetooth?version=3.0';

import {loadInterfaceXML} from 'resource:///org/gnome/shell/misc/fileUtils.js';

const UPOWER_BUS_NAME = 'org.freedesktop.UPower';
const DISPLAY_DEVICE_PATH = '/org/freedesktop/UPower/devices/DisplayDevice';
const BATTERY_TYPE = 2;
const PLUGGED_IN_STATES = [1, 4, 5];
const CHARGING_STATE = 1;
const FULL_STATE = 4;
const FALLBACK_DEVICE_ICON = 'bluetooth-active-symbolic';

// The machine's combined battery as UPower reports it; desktops without one read as null.
export class BatteryWatch {
    constructor(onChanged) {
        this._onChanged = onChanged;
        this._proxy = null;
        this._cancellable = new Gio.Cancellable();
        const DeviceProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML('org.freedesktop.UPower.Device'));
        new DeviceProxy(Gio.DBus.system, UPOWER_BUS_NAME, DISPLAY_DEVICE_PATH, (proxy, proxyError) => {
            if (proxyError) {
                if (!this._cancellable.is_cancelled())
                    console.warn(`Notch Island: battery unavailable: ${proxyError.message}`);
                return;
            }
            this._proxy = proxy;
            proxy.connectObject('g-properties-changed', () => this._onChanged(this.reading), this);
            this._onChanged(this.reading);
        }, this._cancellable);
    }

    get reading() {
        const proxy = this._proxy;
        if (!proxy?.IsPresent || proxy.Type !== BATTERY_TYPE)
            return null;
        return {
            percent: Math.round(proxy.Percentage),
            isPluggedIn: PLUGGED_IN_STATES.includes(proxy.State),
            isCharging: proxy.State === CHARGING_STATE,
            isFull: proxy.State === FULL_STATE,
            secondsToEmpty: proxy.TimeToEmpty,
            secondsToFull: proxy.TimeToFull,
            iconName: proxy.IconName,
        };
    }

    destroy() {
        this._cancellable.cancel();
        this._proxy?.disconnectObject(this);
        this._proxy = null;
    }
}

function deviceInfoOf(device) {
    return {
        name: device.alias || device.name || 'Bluetooth device',
        iconName: device.icon ? `${device.icon}-symbolic` : FALLBACK_DEVICE_ICON,
        battery: device.battery_type !== GnomeBluetooth.BatteryType.NONE ? Math.round(device.battery_percentage) : null,
    };
}

// Connected Bluetooth devices with their battery levels; a device that connects is also announced.
export class BluetoothWatch {
    constructor({onChanged, onConnected}) {
        this._onChanged = onChanged;
        this._onConnected = onConnected;
        this._trackedDevices = new Set();
        this._client = new GnomeBluetooth.Client();
        this._client.connectObject(
            'device-added', (_client, device) => {
                this._track(device);
                this._onChanged();
            },
            'device-removed', () => this._syncTracked(),
            'notify::default-adapter-powered', () => this._onChanged(),
            this);
        this._syncTracked();
    }

    get connectedDevices() {
        return this._devices().filter(device => device.connected).map(deviceInfoOf);
    }

    _devices() {
        const deviceList = this._client.get_devices();
        const devices = [];
        for (let index = 0; index < deviceList.get_n_items(); index++)
            devices.push(deviceList.get_item(index));
        return devices;
    }

    _syncTracked() {
        const devices = this._devices();
        for (const device of this._trackedDevices) {
            if (!devices.includes(device)) {
                device.disconnectObject(this);
                this._trackedDevices.delete(device);
            }
        }
        for (const device of devices)
            this._track(device);
        this._onChanged();
    }

    _track(device) {
        if (this._trackedDevices.has(device))
            return;
        this._trackedDevices.add(device);
        device.connectObject(
            'notify::connected', () => {
                if (device.connected)
                    this._onConnected(deviceInfoOf(device));
                this._onChanged();
            },
            'notify::battery-percentage', () => this._onChanged(),
            'notify::alias', () => this._onChanged(),
            this);
    }

    destroy() {
        for (const device of this._trackedDevices)
            device.disconnectObject(this);
        this._trackedDevices.clear();
        this._client.disconnectObject(this);
        this._client = null;
    }
}
