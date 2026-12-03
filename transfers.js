import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

const LAUNCHER_ENTRY_INTERFACE = 'com.canonical.Unity.LauncherEntry';
const APP_URI_PREFIX = 'application://';
const PARTIAL_SUFFIXES = ['.part', '.crdownload', '.download', '.partial'];
const POLL_SECONDS = 1;

function partialSuffixOf(name) {
    return PARTIAL_SUFFIXES.find(suffix => name?.endsWith(suffix)) ?? null;
}

export function bytesText(bytes) {
    if (bytes >= 1073741824)
        return `${(bytes / 1073741824).toFixed(1)} GB`;
    if (bytes >= 1048576)
        return `${(bytes / 1048576).toFixed(1)} MB`;
    if (bytes >= 1024)
        return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
}

function sizeOf(file) {
    try {
        return file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size();
    } catch (sizeError) {
        // The partial file can vanish between the event and the read; the next event removes it.
        console.debug(`Notch Island: reading the size of ${file.get_path()} failed: ${sizeError.message}`);
        return 0;
    }
}

// File transfers from two places: apps that report progress on the launcher entry bus (Files, Chromium-based
// browsers), and partial downloads growing in the Downloads folder (Firefox and others), which carry no total.
export class TransferWatch {
    constructor({onChanged, onFinished}) {
        this._onChanged = onChanged;
        this._onFinished = onFinished;
        this._appTransfers = new Map();
        this._downloads = new Map();
        this._pollTimeoutId = 0;
        this._monitor = null;
        this._signalId = Gio.DBus.session.signal_subscribe(null, LAUNCHER_ENTRY_INTERFACE, 'Update', null, null,
            Gio.DBusSignalFlags.NONE, (_connection, _sender, _path, _interface, _signal, parameters) => this._onLauncherUpdate(parameters));
        this._watchDownloads();
    }

    get transfers() {
        const appTransfers = [...this._appTransfers.values()].map(transfer => ({
            name: transfer.name,
            gicon: transfer.gicon,
            progress: transfer.progress,
            detail: `${Math.round(transfer.progress * 100)}%`,
        }));
        const downloads = [...this._downloads.values()].map(download => ({
            name: download.name,
            gicon: null,
            progress: null,
            detail: download.rate > 0 ? `${bytesText(download.bytes)} · ${bytesText(download.rate)}/s` : bytesText(download.bytes),
        }));
        return [...appTransfers, ...downloads];
    }

    _onLauncherUpdate(parameters) {
        const [appUri, properties] = parameters.deepUnpack();
        const isVisible = properties['progress-visible']?.unpack();
        const progress = properties['progress']?.unpack();
        if (isVisible === undefined && progress === undefined)
            return;
        const transfer = this._appTransfers.get(appUri) ?? {isVisible: false, progress: 0, ...this._appOf(appUri)};
        if (isVisible !== undefined)
            transfer.isVisible = isVisible;
        if (typeof progress === 'number')
            transfer.progress = Math.min(Math.max(progress, 0), 1);
        if (transfer.isVisible)
            this._appTransfers.set(appUri, transfer);
        else
            this._appTransfers.delete(appUri);
        this._onChanged();
    }

    _appOf(appUri) {
        const appId = appUri.startsWith(APP_URI_PREFIX) ? appUri.slice(APP_URI_PREFIX.length) : appUri;
        const app = Shell.AppSystem.get_default().lookup_app(appId);
        return {name: app?.get_name() ?? appId.replace(/\.desktop$/, ''), gicon: app?.get_icon() ?? null};
    }

    _watchDownloads() {
        const downloadsPath = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD);
        if (!downloadsPath || !GLib.file_test(downloadsPath, GLib.FileTest.IS_DIR))
            return;
        const directory = Gio.File.new_for_path(downloadsPath);
        try {
            this._monitor = directory.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._monitor.connect('changed', (_monitor, file, otherFile, eventType) => this._onDownloadsEvent(file, otherFile, eventType));
            const children = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (let info = children.next_file(null); info; info = children.next_file(null)) {
                if (partialSuffixOf(info.get_name()))
                    this._addDownload(directory.get_child(info.get_name()));
            }
            children.close(null);
        } catch (watchError) {
            console.warn(`Notch Island: watching ${downloadsPath} failed: ${watchError.message}`);
        }
        this._syncPolling();
    }

    // Writes to a partial file are not followed here; its size is polled once a second instead.
    _onDownloadsEvent(file, otherFile, eventType) {
        const isPartial = partialSuffixOf(file.get_basename()) !== null;
        if ([Gio.FileMonitorEvent.CREATED, Gio.FileMonitorEvent.MOVED_IN].includes(eventType) && isPartial) {
            this._addDownload(file);
        } else if ([Gio.FileMonitorEvent.DELETED, Gio.FileMonitorEvent.MOVED_OUT].includes(eventType) && isPartial) {
            this._downloads.delete(file.get_path());
        } else if (eventType === Gio.FileMonitorEvent.RENAMED) {
            const wasTracked = this._downloads.delete(file.get_path());
            if (partialSuffixOf(otherFile.get_basename()))
                this._addDownload(otherFile);
            else if (wasTracked)
                this._onFinished({name: otherFile.get_basename(), path: otherFile.get_path()});
        } else {
            return;
        }
        this._syncPolling();
        this._onChanged();
    }

    _addDownload(file) {
        const name = file.get_basename();
        this._downloads.set(file.get_path(), {
            file,
            name: name.slice(0, -partialSuffixOf(name).length),
            bytes: sizeOf(file),
            rate: 0,
            sampledAt: GLib.get_monotonic_time(),
        });
    }

    _syncPolling() {
        if (this._downloads.size > 0 && !this._pollTimeoutId) {
            this._pollTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, POLL_SECONDS, () => {
                this._sampleDownloads();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (this._downloads.size === 0 && this._pollTimeoutId) {
            GLib.source_remove(this._pollTimeoutId);
            this._pollTimeoutId = 0;
        }
    }

    _sampleDownloads() {
        const now = GLib.get_monotonic_time();
        for (const download of this._downloads.values()) {
            const bytes = sizeOf(download.file);
            const elapsedSeconds = (now - download.sampledAt) / 1e6;
            download.rate = elapsedSeconds > 0 ? Math.max(bytes - download.bytes, 0) / elapsedSeconds : 0;
            download.bytes = bytes;
            download.sampledAt = now;
        }
        this._onChanged();
    }

    destroy() {
        Gio.DBus.session.signal_unsubscribe(this._signalId);
        this._monitor?.cancel();
        this._monitor = null;
        if (this._pollTimeoutId)
            GLib.source_remove(this._pollTimeoutId);
        this._pollTimeoutId = 0;
        this._appTransfers.clear();
        this._downloads.clear();
    }
}
