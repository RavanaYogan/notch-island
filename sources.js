import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isMissingFile, readText} from './files.js';

const STATUS_FILE_NAME = 'telegram-approve-status.json';
const READ_DELAY_MS = 150;
const VIRTUAL_INTERFACE = /^(lo|docker|veth|br-|virbr|tun|tap|wg)/;
const USAGE_TIMEOUT_SECONDS = 30;
const USAGE_LINE = /^Current (session|week)(?: \(([^)]+)\))?:\s*(\d+(?:\.\d+)?)% used(?:\b.*?\bresets\s+(.+?))?\s*$/;
const CLI_NAME = 'claude';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

// AI agent sessions and rate-limit usage as the telegram-approve bot publishes them, re-read on every change.
export class ClaudeStatus {
    constructor(onChange) {
        this._onChange = onChange;
        this._readTimeoutId = 0;
        this._cancellable = null;
        this._file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_runtime_dir(), STATUS_FILE_NAME]));
        this._monitor = this._file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitorChangedId = this._monitor.connect('changed', () => this._scheduleRead());
    }

    // A newer read replaces one still under way, so an old status never arrives last.
    async read() {
        this._cancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const status = await this._load(cancellable);
        if (!cancellable.is_cancelled())
            this._onChange(status);
    }

    async _load(cancellable) {
        try {
            const status = JSON.parse(await readText(this._file.get_path(), cancellable));
            return {available: true, sessions: status.sessions ?? [], usage: status.usage ?? null};
        } catch (readError) {
            const isMissing = isMissingFile(readError);
            if (!isMissing && !cancellable.is_cancelled())
                console.warn(`Notch Island: reading ${this._file.get_path()} failed: ${readError.message}`);
            return {available: !isMissing, sessions: [], usage: null};
        }
    }

    destroy() {
        this._cancellable?.cancel();
        if (this._readTimeoutId)
            GLib.source_remove(this._readTimeoutId);
        this._monitor.disconnect(this._monitorChangedId);
        this._monitor.cancel();
    }

    _scheduleRead() {
        if (this._readTimeoutId)
            return;
        this._readTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, READ_DELAY_MS, () => {
            this._readTimeoutId = 0;
            this.read().catch(console.error);
            return GLib.SOURCE_REMOVE;
        });
    }
}

function labelOfUsageLine(windowName, scope) {
    if (windowName === 'session')
        return 'Session';
    return !scope || scope === 'all models' ? 'Weekly' : `Weekly ${scope}`;
}

// Where the AI CLI usually lives. The shell runs with the session's PATH, which often lacks these, so they are tried too.
function cliCandidatePaths() {
    const homeDir = GLib.get_home_dir();
    const paths = [
        GLib.build_filenamev([homeDir, '.local', 'bin', CLI_NAME]),
        GLib.build_filenamev([homeDir, '.claude', 'local', CLI_NAME]),
        GLib.build_filenamev([homeDir, '.npm-global', 'bin', CLI_NAME]),
        GLib.build_filenamev([homeDir, '.volta', 'bin', CLI_NAME]),
        GLib.build_filenamev([homeDir, '.bun', 'bin', CLI_NAME]),
        GLib.build_filenamev([homeDir, '.linuxbrew', 'bin', CLI_NAME]),
        GLib.build_filenamev(['/home/linuxbrew/.linuxbrew/bin', CLI_NAME]),
        GLib.build_filenamev(['/usr/local/bin', CLI_NAME]),
        GLib.build_filenamev(['/usr/bin', CLI_NAME]),
        GLib.build_filenamev(['/snap/bin', CLI_NAME]),
    ];
    // nvm installs one bin folder per Node version, newest last.
    const nvmVersionsPath = GLib.build_filenamev([homeDir, '.nvm', 'versions', 'node']);
    try {
        const versionsDir = Gio.File.new_for_path(nvmVersionsPath);
        const enumerator = versionsDir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        const versionNames = [];
        for (let info = enumerator.next_file(null); info; info = enumerator.next_file(null))
            versionNames.push(info.get_name());
        enumerator.close(null);
        for (const versionName of versionNames.sort().reverse())
            paths.push(GLib.build_filenamev([nvmVersionsPath, versionName, 'bin', CLI_NAME]));
    } catch (nvmError) {
        // No nvm folder: nothing to add.
    }
    return paths;
}

// The AI CLI when it is installed, on PATH or in a usual install folder; null on machines without it.
export function findCliPath() {
    return GLib.find_program_in_path(CLI_NAME) ??
        cliCandidatePaths().find(path => GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE)) ?? null;
}

// AI usage straight from the CLI's `-p /usage` (no tokens); --safe-mode skips plugins, so no session registers.
export async function fetchCliUsage(cliPath, cancellable) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    });
    launcher.set_cwd(GLib.get_tmp_dir());
    const usageProcess = launcher.spawnv([cliPath, '--safe-mode', '-p', '/usage']);
    // A CLI that hangs (no network, a login prompt) is stopped and the read abandoned, so the panel never
    // waits on it for good; a child still holding the pipe open would otherwise keep the read going.
    const readCancellable = new Gio.Cancellable();
    const parentCancelledId = cancellable?.connect(() => readCancellable.cancel()) ?? 0;
    let timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, USAGE_TIMEOUT_SECONDS, () => {
        timeoutId = 0;
        usageProcess.force_exit();
        readCancellable.cancel();
        return GLib.SOURCE_REMOVE;
    });
    let stdout;
    try {
        [stdout] = await usageProcess.communicate_utf8_async(null, readCancellable);
    } catch (readError) {
        if (timeoutId === 0 && !cancellable?.is_cancelled())
            throw new Error(`no answer from ${cliPath} within ${USAGE_TIMEOUT_SECONDS}s`);
        throw readError;
    } finally {
        if (timeoutId)
            GLib.source_remove(timeoutId);
        if (parentCancelledId)
            cancellable.disconnect(parentCancelledId);
    }
    const limits = [];
    for (const line of (stdout ?? '').split('\n')) {
        const match = USAGE_LINE.exec(line.trim());
        if (!match)
            continue;
        const [, windowName, scope, percentText, resetText] = match;
        limits.push({
            kind: windowName === 'session' ? 'five_hour' : 'seven_day',
            label: labelOfUsageLine(windowName, scope),
            percent_used: Number(percentText),
            resets_at: null,
            reset_text: resetText?.replace(/\s*\([^)]*\)$/, '') ?? null,
        });
    }
    if (limits.length === 0) {
        // Nothing parsed: a login prompt, an API-key account without limits, or a changed format. Leave a trace.
        const firstLine = (stdout ?? '').split('\n').find(line => line.trim()) ?? '(no output)';
        console.warn(`Notch Island: no usage limits found in the output of ${cliPath} -p /usage, first line: ${firstLine}`);
        return null;
    }
    // The CLI lists every window it tracks: no session line means no session window is running yet.
    if (!limits.some(limit => limit.kind === 'five_hour'))
        limits.unshift({kind: 'five_hour', label: 'Session', percent_used: 0, resets_at: null, reset_text: null, idle: true});
    return {limits, updated_at: Math.floor(Date.now() / 1000)};
}

// CPU, memory and network use from /proc; rates are measured between two samples.
export class SystemStats {
    constructor() {
        this._lastCpu = null;
        this._lastNetwork = null;
    }

    async sample(cancellable) {
        const [cpuText, memoryText, networkText] = await Promise.all(
            ['/proc/stat', '/proc/meminfo', '/proc/net/dev'].map(path => readText(path, cancellable)));
        return {
            cpuPercent: this._cpuPercent(cpuText),
            memoryPercent: this._memoryPercent(memoryText),
            ...this._networkRates(networkText),
        };
    }

    _cpuPercent(cpuText) {
        const ticks = cpuText.split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const idleTicks = ticks[3] + ticks[4];
        const totalTicks = ticks.reduce((sum, value) => sum + value, 0);
        const last = this._lastCpu;
        this._lastCpu = {idleTicks, totalTicks};
        if (!last || totalTicks === last.totalTicks)
            return 0;
        return Math.round(100 * (1 - (idleTicks - last.idleTicks) / (totalTicks - last.totalTicks)));
    }

    _memoryPercent(meminfo) {
        const kilobytesOf = name => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(meminfo)?.[1] ?? 0);
        const totalKilobytes = kilobytesOf('MemTotal');
        return totalKilobytes ? Math.round(100 * (1 - kilobytesOf('MemAvailable') / totalKilobytes)) : 0;
    }

    _networkRates(networkText) {
        let receivedBytes = 0;
        let sentBytes = 0;
        for (const line of networkText.split('\n').slice(2)) {
            const [interfaceName, counters] = line.split(':');
            if (!counters || VIRTUAL_INTERFACE.test(interfaceName.trim()))
                continue;
            const values = counters.trim().split(/\s+/).map(Number);
            receivedBytes += values[0];
            sentBytes += values[8];
        }
        const sampledAt = GLib.get_monotonic_time();
        const last = this._lastNetwork;
        this._lastNetwork = {receivedBytes, sentBytes, sampledAt};
        if (!last || sampledAt === last.sampledAt)
            return {downBytesPerSecond: 0, upBytesPerSecond: 0};
        const elapsedSeconds = (sampledAt - last.sampledAt) / 1e6;
        return {
            downBytesPerSecond: (receivedBytes - last.receivedBytes) / elapsedSeconds,
            upBytesPerSecond: (sentBytes - last.sentBytes) / elapsedSeconds,
        };
    }
}
