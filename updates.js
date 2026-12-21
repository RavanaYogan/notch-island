import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const LATEST_RELEASE_URL = 'https://api.github.com/repos/RavanaYogan/notch-island/releases/latest';
const RELEASES_PAGE_URL = 'https://github.com/RavanaYogan/notch-island/releases/latest';
const USER_AGENT = 'Notch Island (https://github.com/RavanaYogan/notch-island)';
const TIMEOUT_SECONDS = 10;
const CHECK_INTERVAL_SECONDS = 24 * 3600;
const FIRST_CHECK_DELAY_SECONDS = 60;
const DOWNLOAD_TIMEOUT_SECONDS = 60;
// The release's extension zip, and the only place it may be downloaded from.
const ZIP_NAME = 'notch-island@ravanayogan.github.io.shell-extension.zip';
const DOWNLOAD_PREFIX = 'https://github.com/RavanaYogan/notch-island/releases/download/';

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

// GNOME Shell loads an updated extension when it starts again: on X11 it can restart in place, on Wayland only a new
// login starts it.
export function finishUpdateText() {
    return GLib.getenv('XDG_SESSION_TYPE') === 'x11'
        ? 'Press Alt+F2, type r and press Enter to finish'
        : 'Log out and back in to finish';
}

// The zip of a release, with the SHA-256 GitHub lists for it, or null when the release has no such zip or checksum.
function zipOf(release) {
    const asset = (release.assets ?? []).find(candidate => candidate.name === ZIP_NAME);
    const url = asset?.browser_download_url ?? '';
    const digest = asset?.digest ?? '';
    if (!url.startsWith(DOWNLOAD_PREFIX) || !/^sha256:[0-9a-f]{64}$/i.test(digest))
        return null;
    return {url, sha256: digest.slice('sha256:'.length).toLowerCase()};
}

// Asks GitHub once a day, when the setting is on, whether a newer release is out. Nothing is downloaded until the
// user presses Update; then install() fetches the release's zip, checks it against the SHA-256 GitHub lists for it
// and installs it the way `gnome-extensions install --force` does. GNOME Shell loads the new code the next time it
// starts (log out and back in on Wayland).
//
// state: idle, checking, current, failed, available, installing, installed or install-failed.
export class UpdateChecker extends Signals.EventEmitter {
    constructor(settings, currentVersion, onAvailable) {
        super();
        this._settings = settings;
        this._onAvailable = onAvailable;
        this.currentVersion = currentVersion;
        this.state = 'idle';
        this.latest = null;
        this._zip = null;
        this._session = new Soup.Session({user_agent: USER_AGENT, timeout: TIMEOUT_SECONDS});
        this._cancellable = new Gio.Cancellable();
        this._timeoutId = 0;
        this._schedule(FIRST_CHECK_DELAY_SECONDS);
    }

    // False in the extensions.gnome.org build (ego/updates.js), where the extensions site does the updating.
    get enabled() {
        return true;
    }

    openReleasePage() {
        Gio.AppInfo.launch_default_for_uri(RELEASES_PAGE_URL, null);
    }

    // Whether the newer release can be installed in place; otherwise its page is offered.
    get canInstall() {
        return this.state === 'available' && this._zip !== null && GLib.find_program_in_path('gnome-extensions') !== null;
    }

    // True once the new version is in place; GNOME Shell runs it after the next login.
    async install() {
        if (!this.canInstall)
            return false;
        const {url, sha256} = this._zip;
        this._setState('installing');
        try {
            const message = Soup.Message.new('GET', url);
            const session = new Soup.Session({user_agent: USER_AGENT, timeout: DOWNLOAD_TIMEOUT_SECONDS});
            const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, this._cancellable);
            if (message.get_status() !== Soup.Status.OK)
                throw new Error(`GitHub answered ${message.get_status()}`);
            if (GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes) !== sha256)
                throw new Error('the download does not match the checksum GitHub lists for it');
            const folder = GLib.build_filenamev([GLib.get_user_cache_dir(), 'notch-island']);
            GLib.mkdir_with_parents(folder, 0o700);
            const zipPath = GLib.build_filenamev([folder, ZIP_NAME]);
            GLib.file_set_contents(zipPath, bytes.get_data());
            const installer = Gio.Subprocess.new(['gnome-extensions', 'install', '--force', zipPath],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [, , errors] = await installer.communicate_utf8_async(null, this._cancellable);
            Gio.File.new_for_path(zipPath).delete(null);
            if (!installer.get_successful())
                throw new Error(errors?.trim() || 'gnome-extensions install failed');
            this._setState('installed');
            return true;
        } catch (installError) {
            if (installError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return false;
            console.warn(`Notch Island: installing the update failed: ${installError.message}`);
            this._setState('install-failed');
            return false;
        }
    }

    async check() {
        if (['checking', 'installing', 'installed'].includes(this.state))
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
            this._zip = isNewer ? zipOf(release) : null;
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
