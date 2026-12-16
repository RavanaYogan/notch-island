import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const LATEST_RELEASE_URL = 'https://api.github.com/repos/RavanaYogan/notch-island/releases/latest';
const RELEASES_PAGE_URL = 'https://github.com/RavanaYogan/notch-island/releases/latest';
const USER_AGENT = 'Notch Island (https://github.com/RavanaYogan/notch-island)';
const TIMEOUT_SECONDS = 10;
const CHECK_INTERVAL_SECONDS = 24 * 3600;
const FIRST_CHECK_DELAY_SECONDS = 60;

function partsOf(version) {
    return String(version).replace(/^v/i, '').split('.').map(part => parseInt(part, 10) || 0);
}

// True when the first version is newer than the second, comparing dotted numbers part by part.
export function isNewerVersion(candidate, current) {
    const candidateParts = partsOf(candidate);
    const currentParts = partsOf(current);
    for (let index = 0; index < Math.max(candidateParts.length, currentParts.length); index++) {
        const difference = (candidateParts[index] ?? 0) - (currentParts[index] ?? 0);
        if (difference !== 0)
            return difference > 0;
    }
    return false;
}

// Asks GitHub once a day, when the setting is on, whether a newer release is out. It only reports; nothing is
// downloaded or installed.
export class UpdateChecker extends Signals.EventEmitter {
    constructor(settings, currentVersion, onAvailable) {
        super();
        this._settings = settings;
        this._onAvailable = onAvailable;
        this.currentVersion = currentVersion;
        this.state = 'idle';
        this.latest = null;
        this._session = new Soup.Session({user_agent: USER_AGENT, timeout: TIMEOUT_SECONDS});
        this._cancellable = new Gio.Cancellable();
        this._timeoutId = 0;
        this._schedule(FIRST_CHECK_DELAY_SECONDS);
    }

    openReleasePage() {
        Gio.AppInfo.launch_default_for_uri(RELEASES_PAGE_URL, null);
    }

    async check() {
        if (this.state === 'checking')
            return;
        this._setState('checking');
        try {
            const message = Soup.Message.new('GET', LATEST_RELEASE_URL);
            message.get_request_headers().append('Accept', 'application/vnd.github+json');
            const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this._cancellable);
            if (message.get_status() !== Soup.Status.OK)
                throw new Error(`GitHub answered ${message.get_status()}`);
            const release = JSON.parse(new TextDecoder().decode(bytes.get_data()));
            this._settings.set('updateCheckedAt', Math.floor(Date.now() / 1000));
            const isNewer = isNewerVersion(release.tag_name, this.currentVersion);
            this.latest = isNewer ? String(release.tag_name).replace(/^v/i, '') : null;
            this._setState(isNewer ? 'available' : 'current');
            if (isNewer)
                this._onAvailable(this.latest);
        } catch (checkError) {
            if (checkError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            console.warn(`Notch Island: checking for updates failed: ${checkError.message}`);
            this._setState('failed');
        }
    }

    _setState(state) {
        this.state = state;
        this.emit('changed');
    }

    _schedule(seconds) {
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timeoutId = 0;
            const sinceCheck = Math.floor(Date.now() / 1000) - this._settings.get('updateCheckedAt');
            if (this._settings.get('checkUpdates') && sinceCheck >= CHECK_INTERVAL_SECONDS)
                this.check();
            this._schedule(CHECK_INTERVAL_SECONDS / 24);
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._cancellable.cancel();
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        this._session.abort();
    }
}
