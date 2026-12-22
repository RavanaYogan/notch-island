import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gvc from 'gi://Gvc';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

import {VERTICAL} from './compat.js';
import {clampLevel, volumeIconOf} from './controlCentre.js';
import {croppedPixbufOf, paintSurface, surfaceFromPixbuf, traceRoundedRectangle} from './drawing.js';
import {paintProgressLook} from './progressLooks.js';
import {LyricsSource, ParticleField, PillEqualizer} from './mediaVisuals.js';

Gio._promisify(Gio.DBusProxy.prototype, 'call');
Gio._promisify(Gio.File.prototype, 'load_bytes_async');
Gio._promisify(GdkPixbuf.Pixbuf, 'new_from_stream_at_scale_async', 'new_from_stream_finish');

const BUS_INTERFACE_XML = `<node>
  <interface name="org.freedesktop.DBus">
    <method name="ListNames"><arg type="as" direction="out"/></method>
    <signal name="NameOwnerChanged"><arg type="s"/><arg type="s"/><arg type="s"/></signal>
  </interface>
</node>`;
const MPRIS_INTERFACE_XML = `<node>
  <interface name="org.mpris.MediaPlayer2">
    <method name="Raise"/>
    <property name="CanRaise" type="b" access="read"/>
    <property name="Identity" type="s" access="read"/>
    <property name="DesktopEntry" type="s" access="read"/>
  </interface>
</node>`;
const PLAYER_INTERFACE_XML = `<node>
  <interface name="org.mpris.MediaPlayer2.Player">
    <method name="PlayPause"/>
    <method name="Play"/>
    <method name="Pause"/>
    <method name="Next"/>
    <method name="Previous"/>
    <method name="Seek"><arg type="x" direction="in"/></method>
    <method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
    <signal name="Seeked"><arg type="x"/></signal>
    <property name="PlaybackStatus" type="s" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="CanGoNext" type="b" access="read"/>
    <property name="CanGoPrevious" type="b" access="read"/>
    <property name="CanSeek" type="b" access="read"/>
    <property name="CanPlay" type="b" access="read"/>
    <property name="CanPause" type="b" access="read"/>
    <property name="LoopStatus" type="s" access="readwrite"/>
    <property name="Shuffle" type="b" access="readwrite"/>
  </interface>
</node>`;
const BusProxy = Gio.DBusProxy.makeProxyWrapper(BUS_INTERFACE_XML);
const MprisProxy = Gio.DBusProxy.makeProxyWrapper(MPRIS_INTERFACE_XML);
const PlayerProxy = Gio.DBusProxy.makeProxyWrapper(PLAYER_INTERFACE_XML);

const PLAYER_BUS_PREFIX = 'org.mpris.MediaPlayer2.';
// playerctld only mirrors another player, so it would show that player's track without its app.
const MIRROR_BUS_NAME = 'org.mpris.MediaPlayer2.playerctld';
const MPRIS_OBJECT_PATH = '/org/mpris/MediaPlayer2';
const PLAYER_INTERFACE = 'org.mpris.MediaPlayer2.Player';
const MUSIC_ICON = 'audio-x-generic-symbolic';
const DECODE_PIXELS = 512;
const COVER_PIXELS = 256;
const COVER_HEIGHT = 56;
const MAX_COVER_ASPECT = 16 / 9;
const COVER_RADIUS = 12;
const BACKDROP_RADIUS = 26;
const BACKDROP_BAND_SHARE = 0.5;
const BACKDROP_COLUMNS = 4;
const BACKDROP_ROWS = 24;
const BACKDROP_SMOOTH_WIDTH = 96;
const BACKDROP_SMOOTH_HEIGHT = 72;
const BACKDROP_BRIGHTNESS = 0.6;
const BACKDROP_MAX_LUMINANCE = 0.3;
const SKIP_MICROSECONDS = 10000000;
const TINT_WHITE_SHARE = 0.55;
const POSITION_POLL_MS = 1000;
const STATUS_REFRESH_MS = 400;
const PROGRESS_FRAME_MS = 40;
const LYRIC_TICK_MS = 250;
const LYRIC_LEAD_MICROSECONDS = 200000;
const LYRIC_SLIDE_MS = 220;
const LYRICS_ICON = 'media-view-subtitles-symbolic';
const SWIPE_THRESHOLD = 4;
const SWIPE_RESET_MS = 400;
const SWITCH_SLIDE_DISTANCE = 40;
const SWITCH_SLIDE_MS = 240;
// Repeat steps through MPRIS loop states the way music apps do: off, the whole list, then the one song.
const NEXT_LOOP_STATUS = {None: 'Playlist', Playlist: 'Track', Track: 'None'};
const LOOP_ICONS = {None: 'media-playlist-repeat-symbolic', Playlist: 'media-playlist-repeat-symbolic', Track: 'media-playlist-repeat-song-symbolic'};
const LOOP_NAMES = {None: 'Repeat off', Playlist: 'Repeat all', Track: 'Repeat this song'};
const COLOR_SAMPLE_PIXELS = 16;
const CHROMA_FLOOR = 0.04;
const NOTCH_COLOR_PEAK = 0.32;
const NOTCH_COLOR_ALPHA = 0.82;
const GRADIENT_WHITE_SHARE = 0.2;
const PILL_COVER_SIZE = 24;
const PILL_COVER_RADIUS = 6;

function isCancelled(error) {
    return error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) ?? false;
}

function warnUnlessCancelled(action, error) {
    if (!isCancelled(error))
        console.warn(`Notch Island: ${action} failed: ${error.message}`);
}

function timeTextOf(microseconds) {
    const totalSeconds = Math.max(Math.floor(microseconds / 1e6), 0);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

// Browsers such as Brave name no desktop entry, so the app is also searched by the player's name.
function appOf(desktopEntry, identity, busName) {
    const appSystem = Shell.AppSystem.get_default();
    const entryApp = desktopEntry ? appSystem.lookup_app(`${desktopEntry.replace(/\.desktop$/, '')}.desktop`) : null;
    if (entryApp)
        return entryApp;
    for (const name of [identity, busName.slice(PLAYER_BUS_PREFIX.length).split('.')[0]].filter(Boolean)) {
        const desktopId = Shell.AppSystem.search(name)[0]?.[0];
        const app = desktopId ? appSystem.lookup_app(desktopId) : null;
        if (app)
            return app;
    }
    return null;
}

// Average colours of the cover's left and right halves, with colourful pixels counting more than
// greys, so a bright detail on a dull cover still sets the colour.
function paletteOf(coverPixbuf) {
    const sample = coverPixbuf.scale_simple(COLOR_SAMPLE_PIXELS, COLOR_SAMPLE_PIXELS, GdkPixbuf.InterpType.BILINEAR);
    const pixels = sample.get_pixels();
    const averageOf = (fromColumn, toColumn) => {
        const sum = [0, 0, 0];
        let totalWeight = 0;
        for (let row = 0; row < COLOR_SAMPLE_PIXELS; row++) {
            for (let column = fromColumn; column < toColumn; column++) {
                const offset = row * sample.rowstride + column * sample.n_channels;
                const color = [pixels[offset], pixels[offset + 1], pixels[offset + 2]].map(channel => channel / 255);
                const weight = Math.max(...color) - Math.min(...color) + CHROMA_FLOOR;
                color.forEach((channel, index) => {
                    sum[index] += channel * weight;
                });
                totalWeight += weight;
            }
        }
        return sum.map(channel => channel / totalWeight);
    };
    const half = COLOR_SAMPLE_PIXELS / 2;
    return {left: averageOf(0, half), right: averageOf(half, COLOR_SAMPLE_PIXELS)};
}

// The same hue with its brightest channel at the given level.
function withPeakOf(color, peak) {
    const top = Math.max(...color, 0.01);
    return color.map(channel => channel * peak / top);
}

function vividOf(color) {
    return withPeakOf(color, 1).map(channel => channel * (1 - GRADIENT_WHITE_SHARE) + GRADIENT_WHITE_SHARE);
}

function cssColorOf(color, alpha) {
    return `rgba(${color.map(channel => Math.round(channel * 255)).join(', ')}, ${alpha})`;
}

function controlButtonOf(iconName, accessibleName, iconSize) {
    return new St.Button({
        style_class: 'notch-media-control',
        accessible_name: accessibleName,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, icon_size: iconSize}),
    });
}

// One MPRIS player on the session bus and its current track.
class MprisPlayer {
    constructor(busName, onChanged) {
        this.busName = busName;
        this.app = null;
        this.title = '';
        this.artist = '';
        this.artUrl = '';
        this.trackId = null;
        this.length = 0;
        this.status = 'Stopped';
        this.lastPlayedAt = 0;
        this.startedPlayingAt = 0;
        this._statusRefreshId = 0;
        this._onChanged = onChanged;
        this._cancellable = new Gio.Cancellable();
        this._connect().catch(connectError => warnUnlessCancelled(`connecting to ${busName}`, connectError));
    }

    get canGoPrevious() {
        return this._playerProxy?.CanGoPrevious ?? false;
    }

    get canGoNext() {
        return this._playerProxy?.CanGoNext ?? false;
    }

    get canSeek() {
        return Boolean(this._playerProxy?.CanSeek && this.trackId && this.length > 0);
    }

    get canSeekBy() {
        return this._playerProxy?.CanSeek ?? false;
    }

    // Null when the player does not offer repeat or shuffle, as most browsers do not.
    get loopStatus() {
        const loopStatus = this._playerProxy?.LoopStatus;
        return loopStatus in NEXT_LOOP_STATUS ? loopStatus : null;
    }

    get shuffle() {
        return typeof this._playerProxy?.Shuffle === 'boolean' ? this._playerProxy.Shuffle : null;
    }

    cycleLoopStatus() {
        if (this.loopStatus !== null)
            this._setProperty('LoopStatus', new GLib.Variant('s', NEXT_LOOP_STATUS[this.loopStatus]));
    }

    toggleShuffle() {
        if (this.shuffle !== null)
            this._setProperty('Shuffle', new GLib.Variant('b', !this.shuffle));
    }

    _setProperty(name, value) {
        this._playerProxy.call('org.freedesktop.DBus.Properties.Set',
            new GLib.Variant('(ssv)', [PLAYER_INTERFACE, name, value]), Gio.DBusCallFlags.NONE, -1, this._cancellable)
            .catch(setError => warnUnlessCancelled(`setting ${name} on ${this.busName}`, setError));
    }

    async _connect() {
        const [mprisProxy, playerProxy] = await Promise.all([
            MprisProxy.newAsync(Gio.DBus.session, this.busName, MPRIS_OBJECT_PATH, this._cancellable),
            PlayerProxy.newAsync(Gio.DBus.session, this.busName, MPRIS_OBJECT_PATH, this._cancellable),
        ]);
        if (this._cancellable.is_cancelled())
            return;
        this._mprisProxy = mprisProxy;
        this._playerProxy = playerProxy;
        this.app = appOf(mprisProxy.DesktopEntry, mprisProxy.Identity, this.busName);
        playerProxy.connectObject('g-properties-changed', () => this._readState(), this);
        this._seekedId = playerProxy.connectSignal('Seeked', () => this._onChanged());
        this._readState();
    }

    // Players send loosely typed metadata, so every field is checked before use.
    _readState() {
        const metadata = {};
        for (const [key, value] of Object.entries(this._playerProxy.Metadata ?? {}))
            metadata[key] = value.deepUnpack();
        const artists = [metadata['xesam:artist']].flat();
        this.title = typeof metadata['xesam:title'] === 'string' ? metadata['xesam:title'] : '';
        this.artist = artists.filter(artist => typeof artist === 'string').join(', ');
        this.artUrl = typeof metadata['mpris:artUrl'] === 'string' ? metadata['mpris:artUrl'] : '';
        this.trackId = typeof metadata['mpris:trackid'] === 'string' ? metadata['mpris:trackid'] : null;
        this.length = Number(metadata['mpris:length']) || 0;
        const wasPlaying = this.status === 'Playing';
        this.status = this._playerProxy.PlaybackStatus ?? 'Stopped';
        if (this.status === 'Playing')
            this.lastPlayedAt = GLib.get_monotonic_time();
        if (this.status === 'Playing' && !wasPlaying)
            this.startedPlayingAt = this.lastPlayedAt;
        this._onChanged();
    }

    // Position is never announced by players, so it is read on demand.
    async fetchPosition() {
        const reply = await this._playerProxy.call('org.freedesktop.DBus.Properties.Get',
            new GLib.Variant('(ss)', [PLAYER_INTERFACE, 'Position']), Gio.DBusCallFlags.NONE, -1, this._cancellable);
        const [position] = reply.deepUnpack();
        return Number(position.deepUnpack());
    }

    // Asks for the state wanted rather than a toggle, since some players (Chromium-based browsers among them) miss
    // a PlayPause, and shows it at once. The player's real state is read back shortly after, because those players
    // do not always announce the change.
    playPause() {
        const proxy = this._playerProxy;
        if (!proxy)
            return;
        const wantsPlaying = this.status !== 'Playing';
        const canAskDirectly = wantsPlaying ? proxy.CanPlay !== false : proxy.CanPause !== false;
        const request = canAskDirectly ? (wantsPlaying ? proxy.PlayAsync() : proxy.PauseAsync()) : proxy.PlayPauseAsync();
        request
            .catch(directError => {
                if (!canAskDirectly)
                    throw directError;
                return proxy.PlayPauseAsync();
            })
            .catch(playError => warnUnlessCancelled(`play/pause on ${this.busName}`, playError))
            .finally(() => this._refreshStatus());
        this.status = wantsPlaying ? 'Playing' : 'Paused';
        if (wantsPlaying)
            this.lastPlayedAt = this.startedPlayingAt = GLib.get_monotonic_time();
        this._onChanged();
    }

    // Reads PlaybackStatus from the player itself instead of the proxy's cache, after a moment for it to act.
    _refreshStatus() {
        if (this._cancellable.is_cancelled())
            return;
        if (this._statusRefreshId)
            GLib.source_remove(this._statusRefreshId);
        this._statusRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STATUS_REFRESH_MS, () => {
            this._statusRefreshId = 0;
            this._playerProxy?.call('org.freedesktop.DBus.Properties.Get',
                new GLib.Variant('(ss)', [PLAYER_INTERFACE, 'PlaybackStatus']), Gio.DBusCallFlags.NONE, -1, this._cancellable)
                .then(reply => {
                    const [status] = reply.deepUnpack();
                    this._playerProxy?.set_cached_property('PlaybackStatus', status);
                    if (this._playerProxy)
                        this._readState();
                })
                .catch(statusError => warnUnlessCancelled(`reading the state of ${this.busName}`, statusError));
            return GLib.SOURCE_REMOVE;
        });
    }

    previous() {
        this._playerProxy?.PreviousAsync().catch(previousError => warnUnlessCancelled(`previous on ${this.busName}`, previousError));
    }

    next() {
        this._playerProxy?.NextAsync().catch(nextError => warnUnlessCancelled(`next on ${this.busName}`, nextError));
    }

    seekTo(position) {
        if (!this.canSeek)
            return;
        this._playerProxy.SetPositionAsync(this.trackId, Math.round(position))
            .catch(seekError => warnUnlessCancelled(`seeking on ${this.busName}`, seekError));
    }

    seekBy(offset) {
        if (this.canSeekBy)
            this._playerProxy.SeekAsync(offset).catch(seekError => warnUnlessCancelled(`seeking on ${this.busName}`, seekError));
    }

    raise() {
        if (this.app)
            this.app.activate();
        else if (this._mprisProxy?.CanRaise)
            this._mprisProxy.RaiseAsync().catch(raiseError => warnUnlessCancelled(`raising ${this.busName}`, raiseError));
    }

    destroy() {
        this._cancellable.cancel();
        if (this._statusRefreshId)
            GLib.source_remove(this._statusRefreshId);
        this._statusRefreshId = 0;
        if (this._seekedId)
            this._playerProxy.disconnectSignal(this._seekedId);
        this._playerProxy?.disconnectObject(this);
        this._playerProxy = null;
        this._mprisProxy = null;
    }
}

// Every MPRIS player on the session bus; the active one is the latest that played.
class MediaPlayers {
    constructor(onChanged) {
        this._players = new Map();
        this._onChanged = onChanged;
        this._cancellable = new Gio.Cancellable();
        this._watch().catch(watchError => warnUnlessCancelled('watching media players', watchError));
    }

    // Players with a track, in the order they appeared, so swiping always walks them the same way.
    get players() {
        return [...this._players.values()].filter(player => player.title);
    }

    get activePlayer() {
        const players = this.players;
        players.sort((first, second) =>
            (second.status === 'Playing') - (first.status === 'Playing') || second.lastPlayedAt - first.lastPlayedAt);
        return players[0] ?? null;
    }

    async _watch() {
        const busProxy = await BusProxy.newAsync(Gio.DBus.session, 'org.freedesktop.DBus', '/org/freedesktop/DBus', this._cancellable);
        if (this._cancellable.is_cancelled())
            return;
        this._busProxy = busProxy;
        this._nameOwnerChangedId = busProxy.connectSignal('NameOwnerChanged', (_proxy, _sender, [busName, , newOwner]) => {
            if (!this._isPlayerBusName(busName))
                return;
            this._removePlayer(busName);
            if (newOwner)
                this._addPlayer(busName);
            this._onChanged();
        });
        const [busNames] = await busProxy.ListNamesAsync();
        if (this._cancellable.is_cancelled())
            return;
        for (const busName of busNames.filter(name => this._isPlayerBusName(name)))
            this._addPlayer(busName);
    }

    _isPlayerBusName(busName) {
        return busName.startsWith(PLAYER_BUS_PREFIX) && busName !== MIRROR_BUS_NAME;
    }

    _addPlayer(busName) {
        if (!this._players.has(busName))
            this._players.set(busName, new MprisPlayer(busName, () => this._onChanged()));
    }

    _removePlayer(busName) {
        this._players.get(busName)?.destroy();
        this._players.delete(busName);
    }

    destroy() {
        this._cancellable.cancel();
        if (this._nameOwnerChangedId)
            this._busProxy.disconnectSignal(this._nameOwnerChangedId);
        for (const player of this._players.values())
            player.destroy();
        this._players.clear();
    }
}

// The notch's media card: cover, track and equaliser on top, an optional lyric line, the progress bar, the controls,
// then volume.
export const MediaView = GObject.registerClass({
    Signals: {'layout-changed': {}, 'look-changed': {}, 'lyrics-toggled': {param_types: [GObject.TYPE_BOOLEAN]}},
}, class MediaView extends St.BoxLayout {
    _init() {
        super._init({style_class: 'notch-media', ...VERTICAL, x_expand: true, reactive: true});
        this._player = null;
        this._chosenPlayer = null;
        this._chosenAt = 0;
        this._swipeDelta = 0;
        this._isSwipeUsed = false;
        this._swipeResetId = 0;
        this._position = 0;
        this._positionTime = 0;
        this._isActive = false;
        this._pollTimeoutId = 0;
        this._particlesEnabled = true;
        this._lyricsSource = new LyricsSource();
        this._isLyricsShown = false;
        this._lyrics = null;
        this._lyricsKey = null;
        this._lyricsCancellable = null;
        this._lyricIndex = null;
        this._lyricTimeoutId = 0;
        this._coverUrl = null;
        this._coverSerial = 0;
        this._coverSurface = null;
        this._backdropSurface = null;
        this._backdropBrightness = BACKDROP_BRIGHTNESS;
        this._tint = null;
        this._progressLook = 'wave';
        this._isBackdropOn = true;
        this._progressPhase = 0;
        this._progressTickId = 0;
        // Deep, slightly see-through shades of the cover's left and right colours for the closed pill; null
        // without a cover.
        this.notchGradient = null;
        this.isPlaying = false;
        this._isPillCoverAllowed = true;
        this._fallbackBadgeIcon = Gio.ThemedIcon.new(MUSIC_ICON);
        this._cancellable = new Gio.Cancellable();

        // The notch places this under its panel: the cover smeared into soft streaks of its colours.
        this.backdrop = new St.DrawingArea({x_expand: true, y_expand: true, visible: false});
        this.backdrop.connect('repaint', area => this._paintBackdrop(area));
        // Also placed by the notch: drifting dots over the backdrop, and the closed pill's equaliser.
        this.particles = new ParticleField();
        this.equalizer = new PillEqualizer();
        this.pillCover = this._buildPillCover();
        // The card shows the same equaliser beside the track.
        this._cardEqualizer = new PillEqualizer();
        this._cardEqualizer.y_align = Clutter.ActorAlign.CENTER;

        this.add_child(this._buildTrackRow());
        this.add_child(this._buildLyricLine());
        this.add_child(this._buildProgressRow());
        this.add_child(this._buildControls());
        this.add_child(this._buildBottomRow());
        this.connect('scroll-event', (_actor, event) => this._onScroll(event));

        this._players = new MediaPlayers(() => this._sync());
        this._mixer = getMixerControl();
        this._mixer.connectObject(
            'state-changed', () => this._readSink(),
            'default-sink-changed', () => this._readSink(),
            this);
        this._readSink();
        this._sync();
        this.connect('destroy', () => this._onDestroy());
    }

    // Position is polled only while the card is on screen and playing.
    setActive(isActive) {
        this._isActive = isActive;
        this._syncPolling();
        this._fetchPosition();
        this._syncParticles();
        this._requestLyrics();
        this._syncLyricTicking();
    }

    // How the progress bar is drawn and whether the card shows the cover's colours behind it.
    setLook({progressStyle, backdrop}) {
        this._progressLook = progressStyle;
        this._isBackdropOn = backdrop === 'cover';
        this.backdrop.queue_repaint();
        this._progress.queue_repaint();
        this._syncProgressTicking();
    }

    // The looks move only while the card is on screen and music plays: about 25 frames a second.
    _syncProgressTicking() {
        const shouldTick = this._isActive && this._player?.status === 'Playing' && this._progressLook !== 'simple';
        if (shouldTick && !this._progressTickId) {
            this._progressTickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PROGRESS_FRAME_MS, () => {
                this._progressPhase += PROGRESS_FRAME_MS / 1000;
                this._progress.queue_repaint();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldTick && this._progressTickId) {
            GLib.source_remove(this._progressTickId);
            this._progressTickId = 0;
            this._progress.queue_repaint();
        }
    }

    // Feature switches from the notch's settings.
    setFeatures({particles, equalizer: isEqualizerOn, lyrics}) {
        this._particlesEnabled = particles;
        this._isLyricsShown = lyrics;
        this._syncLyrics();
        for (const equalizer of this._equalizers())
            equalizer.setEnabled(isEqualizerOn);
        this._syncParticles();
    }

    setEqualizerLook(look) {
        for (const equalizer of this._equalizers())
            equalizer.setLook(look);
    }

    _equalizers() {
        return [this.equalizer, this._cardEqualizer];
    }

    // The closed pill's small cover, or the player's app icon when the track has no art.
    _buildPillCover() {
        this._pillCoverArt = new St.DrawingArea({style_class: 'notch-pill-cover'});
        this._pillCoverArt.connect('repaint', area => this._paintPillCover(area));
        this._pillCoverIcon = new St.Icon({style_class: 'notch-pill-cover-icon', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        const stack = new St.Widget({layout_manager: new Clutter.BinLayout(), y_align: Clutter.ActorAlign.CENTER, visible: false});
        stack.add_child(this._pillCoverArt);
        stack.add_child(this._pillCoverIcon);
        return stack;
    }

    // The notch hides the pill cover while a timer or transfer takes that side of the pill.
    setPillCoverAllowed(isAllowed) {
        this._isPillCoverAllowed = isAllowed;
        this._syncPillCover();
    }

    _syncPillCover() {
        this.pillCover.visible = this.isPlaying && this._isPillCoverAllowed;
        this._pillCoverArt.visible = this._coverSurface !== null;
        this._pillCoverIcon.visible = this._coverSurface === null;
        this._pillCoverIcon.gicon = this._player?.app?.get_icon() ?? this._fallbackBadgeIcon;
    }

    _buildTrackRow() {
        this._cover = new St.DrawingArea({style_class: 'notch-media-cover'});
        this._cover.connect('repaint', area => this._paintCover(area));
        this._coverIcon = new St.Icon({
            style_class: 'notch-media-cover-icon',
            icon_name: MUSIC_ICON,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._badge = new St.Icon({
            style_class: 'notch-media-badge',
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.END,
            translation_x: 4,
            translation_y: 4,
        });
        const coverStack = new St.Widget({layout_manager: new Clutter.BinLayout()});
        coverStack.add_child(this._cover);
        coverStack.add_child(this._coverIcon);
        coverStack.add_child(this._badge);
        const coverButton = new St.Button({
            style_class: 'notch-media-cover-button',
            accessible_name: 'Open player',
            y_align: Clutter.ActorAlign.CENTER,
            child: coverStack,
        });
        coverButton.connect('clicked', () => this._player?.raise());

        const texts = new St.BoxLayout({style_class: 'notch-media-texts', ...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._titleLabel = new St.Label({style_class: 'notch-media-title'});
        this._artistLabel = new St.Label({style_class: 'notch-media-artist'});
        texts.add_child(this._titleLabel);
        texts.add_child(this._artistLabel);

        const row = new St.BoxLayout({style_class: 'notch-media-track'});
        row.add_child(coverButton);
        row.add_child(texts);
        row.add_child(this._cardEqualizer);
        return row;
    }

    // One lyric line at a time, shown while the lyrics button is on and the song has synced lyrics.
    _buildLyricLine() {
        this._lyricLabel = new St.Label({style_class: 'notch-media-lyric', x_align: Clutter.ActorAlign.CENTER, visible: false});
        return this._lyricLabel;
    }

    _buildProgressRow() {
        this._elapsedLabel = new St.Label({style_class: 'notch-media-time', y_align: Clutter.ActorAlign.CENTER});
        this._remainingLabel = new St.Label({style_class: 'notch-media-time notch-media-remaining', y_align: Clutter.ActorAlign.CENTER});
        this._progress = new St.DrawingArea({style_class: 'notch-media-progress', reactive: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._progress.connect('repaint', area => this._paintProgress(area));
        this._progress.connect('button-press-event', (_actor, event) => this._seekToPointer(event));
        const row = new St.BoxLayout({style_class: 'notch-media-progress-row'});
        row.add_child(this._elapsedLabel);
        row.add_child(this._progress);
        row.add_child(this._remainingLabel);
        return row;
    }

    // Shuffle at the left edge, repeat at the right and the playback buttons in the exact middle, whichever
    // of the edge buttons the player offers.
    _buildControls() {
        this._shuffleButton = controlButtonOf('media-playlist-shuffle-symbolic', 'Shuffle', 16);
        this._shuffleButton.add_style_class_name('notch-media-mode');
        this._shuffleButton.connect('clicked', () => this._player?.toggleShuffle());
        this._repeatButton = controlButtonOf(LOOP_ICONS.None, LOOP_NAMES.None, 16);
        this._repeatButton.add_style_class_name('notch-media-mode');
        this._repeatButton.set({x_expand: true, x_align: Clutter.ActorAlign.END});
        this._repeatButton.connect('clicked', () => this._player?.cycleLoopStatus());
        // Lit when the song has synced lyrics; on, it shows them one line at a time.
        this._lyricsButton = controlButtonOf(LYRICS_ICON, 'Lyrics', 16);
        this._lyricsButton.add_style_class_name('notch-media-mode');
        this._lyricsButton.add_style_class_name('notch-media-lyrics-button');
        this._lyricsButton.reactive = false;
        this._lyricsButton.connect('clicked', () => {
            this._isLyricsShown = !this._isLyricsShown;
            this._syncLyrics();
            this.emit('lyrics-toggled', this._isLyricsShown);
        });
        const leftButtons = new St.BoxLayout({style_class: 'notch-media-edge', x_expand: true, x_align: Clutter.ActorAlign.START});
        leftButtons.add_child(this._lyricsButton);
        leftButtons.add_child(this._shuffleButton);
        this._previousButton = controlButtonOf('media-seek-backward-symbolic', 'Previous', 22);
        this._previousButton.connect('clicked', () => this._skip(-1));
        this._playPauseButton = controlButtonOf('media-playback-start-symbolic', 'Play', 28);
        this._playPauseButton.connect('clicked', () => this._player?.playPause());
        this._nextButton = controlButtonOf('media-seek-forward-symbolic', 'Next', 22);
        this._nextButton.connect('clicked', () => this._skip(1));
        const playback = new St.BoxLayout({style_class: 'notch-media-controls', x_expand: true, x_align: Clutter.ActorAlign.CENTER});
        playback.add_child(this._previousButton);
        playback.add_child(this._playPauseButton);
        playback.add_child(this._nextButton);

        const row = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true});
        row.add_child(leftButtons);
        row.add_child(playback);
        row.add_child(this._repeatButton);
        return row;
    }

    // A short volume slider in the middle, with the player switcher at the end when more than one player has a track.
    _buildBottomRow() {
        this._volumeIcon = new St.Icon({icon_name: 'audio-volume-high-symbolic', icon_size: 14});
        const muteButton = new St.Button({
            style_class: 'notch-media-mute',
            accessible_name: 'Mute',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._volumeIcon,
        });
        muteButton.connect('clicked', () => this._sink?.change_is_muted(!this._sink.is_muted));
        this._volumeSlider = new Slider(0);
        this._volumeSlider.add_style_class_name('notch-media-volume');
        this._volumeSlider.accessible_name = 'Volume';
        this._volumeSlider.y_align = Clutter.ActorAlign.CENTER;
        this._volumeSliderId = this._volumeSlider.connect('notify::value', () => this._setVolume(this._volumeSlider.value));
        this._volumeBox = new St.BoxLayout({style_class: 'notch-media-volume-box', x_expand: true, x_align: Clutter.ActorAlign.CENTER});
        this._volumeBox.add_child(muteButton);
        this._volumeBox.add_child(this._volumeSlider);
        this._playerTabs = new St.BoxLayout({style_class: 'notch-media-players', x_align: Clutter.ActorAlign.CENTER, visible: false});

        this._bottomRow = new St.BoxLayout({style_class: 'notch-media-bottom'});
        this._bottomRow.add_child(this._volumeBox);
        this._bottomRow.add_child(this._playerTabs);
        return this._bottomRow;
    }

    _syncBottomRow() {
        this._bottomRow.visible = this._volumeBox.visible || this._playerTabs.visible;
        this._playerTabs.x_expand = !this._volumeBox.visible;
    }

    // A player picked by swiping stays on the card until another player starts playing.
    _sync() {
        const players = this._players.players;
        const chosen = this._chosenPlayer;
        const keepsChoice = chosen !== null && players.includes(chosen) &&
            !players.some(other => other !== chosen && other.startedPlayingAt > this._chosenAt);
        if (!keepsChoice)
            this._chosenPlayer = null;
        const player = keepsChoice ? chosen : this._players.activePlayer;
        this._syncPlayerTabs(players, player);
        if (player !== this._player) {
            this._player = player;
            this._position = 0;
            this._positionTime = GLib.get_monotonic_time();
        }
        const isPlaying = player?.status === 'Playing';
        for (const equalizer of this._equalizers())
            equalizer.setPlaying(isPlaying);
        if (isPlaying !== this.isPlaying) {
            this.isPlaying = isPlaying;
            this.emit('look-changed');
        }
        this._syncPillCover();
        this._syncPlayModes(player);
        this._titleLabel.text = player?.title ?? 'Nothing playing';
        this._artistLabel.text = player ? player.artist || player.app?.get_name() || '' : 'Play a song or a video to see it here';
        this._badge.visible = player !== null;
        this._badge.gicon = player?.app?.get_icon() ?? this._fallbackBadgeIcon;
        this._playPauseButton.child.icon_name = isPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._playPauseButton.accessible_name = isPlaying ? 'Pause' : 'Play';
        this._playPauseButton.reactive = player !== null;
        // Without a previous or next track, as on most web videos, the arrows jump 10 seconds instead.
        this._previousButton.reactive = Boolean(player?.canGoPrevious || player?.canSeekBy);
        this._previousButton.accessible_name = player?.canGoPrevious ? 'Previous' : 'Back 10 seconds';
        this._nextButton.reactive = Boolean(player?.canGoNext || player?.canSeekBy);
        this._nextButton.accessible_name = player?.canGoNext ? 'Next' : 'Forward 10 seconds';
        this._loadCover(player?.artUrl ?? '');
        this._syncPolling();
        this._fetchPosition();
        this._syncProgress();
        this._syncParticles();
        const trackKey = player?.title ? `${player.artist}\n${player.title}` : null;
        if (trackKey !== this._lyricsKey) {
            this._lyricsCancellable?.cancel();
            this._lyricsKey = null;
            this._setLyrics(null);
        }
        this._requestLyrics();
        this._syncLyricTicking();
    }

    // Shuffle and repeat show only for players that offer them, lit while on.
    _syncPlayModes(player) {
        const shuffle = player?.shuffle ?? null;
        this._shuffleButton.visible = shuffle !== null;
        this._shuffleButton.checked = shuffle === true;
        this._shuffleButton.accessible_name = shuffle ? 'Shuffle on' : 'Shuffle off';
        const loopStatus = player?.loopStatus ?? null;
        this._repeatButton.visible = loopStatus !== null;
        this._repeatButton.checked = loopStatus === 'Playlist' || loopStatus === 'Track';
        this._repeatButton.child.icon_name = LOOP_ICONS[loopStatus ?? 'None'];
        this._repeatButton.accessible_name = LOOP_NAMES[loopStatus ?? 'None'];
    }

    _syncPlayerTabs(players, shownPlayer) {
        const wasVisible = this._playerTabs.visible;
        this._playerTabs.destroy_all_children();
        this._playerTabs.visible = players.length > 1;
        for (const player of players) {
            const tab = new St.Button({
                style_class: 'notch-media-player-tab',
                accessible_name: player.app?.get_name() ?? player.title,
                can_focus: true,
                checked: player === shownPlayer,
                child: new St.Icon({gicon: player.app?.get_icon() ?? this._fallbackBadgeIcon, icon_size: 14}),
            });
            tab.connect('clicked', () => {
                const currentIndex = this._players.players.indexOf(this._player);
                if (player !== this._player)
                    this._choosePlayer(player, this._players.players.indexOf(player) > currentIndex ? 1 : -1);
            });
            this._playerTabs.add_child(tab);
        }
        this._syncBottomRow();
        if (wasVisible !== this._playerTabs.visible)
            this.emit('layout-changed');
    }

    _switchPlayer(step) {
        const players = this._players.players;
        if (players.length < 2)
            return;
        const index = players.indexOf(this._player);
        this._choosePlayer(players[(index + step + players.length) % players.length], step);
    }

    _choosePlayer(player, step) {
        this._chosenPlayer = player;
        this._chosenAt = GLib.get_monotonic_time();
        this._sync();
        this.remove_all_transitions();
        this.set({translation_x: SWITCH_SLIDE_DISTANCE * step, opacity: 0});
        this.ease({translation_x: 0, opacity: 255, duration: SWITCH_SLIDE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    // A sideways two-finger swipe, or a sideways wheel, moves to the next or previous player once per gesture.
    _onScroll(event) {
        // A touchpad swipe also arrives as emulated wheel clicks; only the smooth part counts.
        if (event.is_pointer_emulated())
            return Clutter.EVENT_STOP;
        const direction = event.get_scroll_direction();
        if (direction === Clutter.ScrollDirection.LEFT || direction === Clutter.ScrollDirection.RIGHT) {
            this._switchPlayer(direction === Clutter.ScrollDirection.RIGHT ? 1 : -1);
            return Clutter.EVENT_STOP;
        }
        if (direction !== Clutter.ScrollDirection.SMOOTH)
            return Clutter.EVENT_PROPAGATE;
        if (event.get_scroll_finish_flags() !== Clutter.ScrollFinishFlags.NONE) {
            this._endSwipe();
            return Clutter.EVENT_STOP;
        }
        const [deltaX, deltaY] = event.get_scroll_delta();
        if (Math.abs(deltaX) <= Math.abs(deltaY))
            return Clutter.EVENT_PROPAGATE;
        this._swipeDelta += deltaX;
        if (this._swipeResetId)
            GLib.source_remove(this._swipeResetId);
        this._swipeResetId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SWIPE_RESET_MS, () => {
            this._swipeResetId = 0;
            this._endSwipe();
            return GLib.SOURCE_REMOVE;
        });
        if (!this._isSwipeUsed && Math.abs(this._swipeDelta) >= SWIPE_THRESHOLD) {
            this._isSwipeUsed = true;
            this._switchPlayer(Math.sign(this._swipeDelta));
        }
        return Clutter.EVENT_STOP;
    }

    _endSwipe() {
        this._swipeDelta = 0;
        this._isSwipeUsed = false;
    }

    _syncParticles() {
        if (this._particlesEnabled && this._isActive && this._player?.status === 'Playing')
            this.particles.start();
        else
            this.particles.stop();
    }

    // Lyrics are looked up only once the card is open, so closed-notch listening sends nothing anywhere.
    _requestLyrics() {
        const player = this._player;
        if (!this._isActive || !player?.title || this._lyricsKey !== null)
            return;
        const lyricsKey = `${player.artist}\n${player.title}`;
        this._lyricsKey = lyricsKey;
        this._lyricsCancellable = new Gio.Cancellable();
        this._lyricsSource.find(player, this._lyricsCancellable).then(lines => {
            if (lyricsKey === this._lyricsKey)
                this._setLyrics(lines);
        }).catch(lyricsError => {
            if (isCancelled(lyricsError))
                return;
            console.debug(`Notch Island: looking up lyrics failed: ${lyricsError.message}`);
            if (lyricsKey === this._lyricsKey)
                this._lyricsKey = null;
        });
    }

    _setLyrics(lines) {
        this._lyrics = lines?.length ? lines : null;
        this._lyricIndex = null;
        this._syncLyrics();
    }

    _syncLyrics() {
        const hasLyrics = this._lyrics !== null;
        this._lyricsButton.reactive = hasLyrics;
        this._lyricsButton.checked = hasLyrics && this._isLyricsShown;
        this._lyricsButton.accessible_name = hasLyrics ? 'Lyrics' : 'No lyrics for this song';
        const showsLine = hasLyrics && this._isLyricsShown;
        if (this._lyricLabel.visible !== showsLine) {
            this._lyricLabel.visible = showsLine;
            this.emit('layout-changed');
        }
        this._lyricIndex = null;
        this._syncLyricTicking();
        this._syncLyricLine();
    }

    _syncLyricTicking() {
        const shouldTick = this._isActive && this._lyricLabel.visible && this._player?.status === 'Playing';
        if (shouldTick && !this._lyricTimeoutId) {
            this._lyricTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LYRIC_TICK_MS, () => {
                this._syncLyricLine();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldTick && this._lyricTimeoutId) {
            GLib.source_remove(this._lyricTimeoutId);
            this._lyricTimeoutId = 0;
        }
    }

    // Between the once-a-second position reads, playback time is counted forward locally.
    _estimatedPosition() {
        const elapsed = this._player?.status === 'Playing' ? GLib.get_monotonic_time() - this._positionTime : 0;
        return this._position + elapsed;
    }

    _syncLyricLine() {
        if (!this._lyricLabel.visible)
            return;
        const position = this._estimatedPosition() + LYRIC_LEAD_MICROSECONDS;
        const lineIndex = this._lyrics.findLastIndex(line => line.time <= position);
        if (lineIndex === this._lyricIndex)
            return;
        const movesForward = this._lyricIndex !== null && lineIndex > this._lyricIndex;
        this._lyricIndex = lineIndex;
        this._lyricLabel.text = this._lyrics[lineIndex]?.text ?? '♪';
        if (movesForward) {
            this._lyricLabel.remove_all_transitions();
            this._lyricLabel.set({translation_y: 6, opacity: 100});
            this._lyricLabel.ease({translation_y: 0, opacity: 255, duration: LYRIC_SLIDE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
    }

    _skip(direction) {
        const player = this._player;
        if (!player)
            return;
        if (direction < 0 && player.canGoPrevious)
            player.previous();
        else if (direction > 0 && player.canGoNext)
            player.next();
        else
            player.seekBy(direction * SKIP_MICROSECONDS);
    }

    _syncPolling() {
        this._syncProgressTicking();
        const shouldPoll = this._isActive && this._player?.status === 'Playing';
        if (shouldPoll && !this._pollTimeoutId) {
            this._pollTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POSITION_POLL_MS, () => {
                this._fetchPosition();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldPoll && this._pollTimeoutId) {
            GLib.source_remove(this._pollTimeoutId);
            this._pollTimeoutId = 0;
        }
    }

    _fetchPosition() {
        const player = this._player;
        if (!this._isActive || !player)
            return;
        player.fetchPosition().then(position => {
            if (player !== this._player)
                return;
            this._position = position;
            this._positionTime = GLib.get_monotonic_time();
            this._syncProgress();
            this._syncLyricLine();
        }).catch(positionError => {
            // Some players never report a position; the bar then stays at the start.
            if (!isCancelled(positionError))
                console.debug(`Notch Island: reading the position of ${player.busName} failed: ${positionError.message}`);
        });
    }

    _syncProgress() {
        const length = this._player?.length ?? 0;
        const position = length > 0 ? Math.min(Math.max(this._position, 0), length) : Math.max(this._position, 0);
        this._elapsedLabel.text = this._player ? timeTextOf(position) : '';
        this._remainingLabel.text = length > 0 ? `-${timeTextOf(length - position)}` : '';
        this._progress.queue_repaint();
    }

    _seekToPointer(event) {
        const player = this._player;
        if (!player?.canSeek)
            return Clutter.EVENT_PROPAGATE;
        const [pointerX, pointerY] = event.get_coords();
        const [, localX] = this._progress.transform_stage_point(pointerX, pointerY);
        this._position = clampLevel(localX / this._progress.width) * player.length;
        this._positionTime = GLib.get_monotonic_time();
        player.seekTo(this._position);
        this._syncLyricLine();
        this._syncProgress();
        return Clutter.EVENT_STOP;
    }

    _loadCover(artUrl) {
        if (artUrl === this._coverUrl)
            return;
        this._coverUrl = artUrl;
        const coverSerial = ++this._coverSerial;
        if (!artUrl) {
            this._setCover(null);
            return;
        }
        this._readCover(artUrl).then(cover => {
            if (coverSerial === this._coverSerial)
                this._setCover(cover);
        }).catch(coverError => {
            if (isCancelled(coverError))
                return;
            console.warn(`Notch Island: loading cover art ${artUrl} failed: ${coverError.message}`);
            if (coverSerial === this._coverSerial)
                this._setCover(null);
        });
    }

    // Covers keep their shape, from square up to a 16:9 video thumbnail; the backdrop is a tiny smeared copy.
    async _readCover(artUrl) {
        const file = GLib.uri_peek_scheme(artUrl) ? Gio.File.new_for_uri(artUrl) : Gio.File.new_for_path(artUrl);
        const [bytes] = await file.load_bytes_async(this._cancellable);
        const pixbuf = await GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
            Gio.MemoryInputStream.new_from_bytes(bytes), DECODE_PIXELS, DECODE_PIXELS, true, this._cancellable);
        const coverAspect = Math.min(Math.max(pixbuf.width / pixbuf.height, 1), MAX_COVER_ASPECT);
        const coverPixbuf = croppedPixbufOf(pixbuf, Math.round(COVER_PIXELS * coverAspect), COVER_PIXELS);
        // Only the middle band is smeared, so dark edges and letterbox bars never darken the card's bottom corners.
        const bandHeight = Math.round(coverPixbuf.height * BACKDROP_BAND_SHARE);
        const smeared = coverPixbuf
            .new_subpixbuf(0, Math.round((coverPixbuf.height - bandHeight) / 2), coverPixbuf.width, bandHeight)
            .scale_simple(BACKDROP_COLUMNS, BACKDROP_ROWS, GdkPixbuf.InterpType.BILINEAR)
            .scale_simple(BACKDROP_SMOOTH_WIDTH, BACKDROP_SMOOTH_HEIGHT, GdkPixbuf.InterpType.BILINEAR);
        const [red, green, blue] = [...coverPixbuf.scale_simple(1, 1, GdkPixbuf.InterpType.BILINEAR).get_pixels()].map(channel => channel / 255);
        const palette = paletteOf(coverPixbuf);
        // Bright covers are dimmed further so the white text on top stays readable.
        const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        return {
            coverSurface: surfaceFromPixbuf(coverPixbuf),
            coverAspect,
            backdropSurface: surfaceFromPixbuf(smeared),
            backdropBrightness: Math.min(BACKDROP_BRIGHTNESS, BACKDROP_MAX_LUMINANCE / Math.max(luminance, 0.01)),
            tint: [red, green, blue].map(channel => channel * (1 - TINT_WHITE_SHARE) + TINT_WHITE_SHARE),
            notchGradient: [palette.left, palette.right].map(color => cssColorOf(withPeakOf(color, NOTCH_COLOR_PEAK), NOTCH_COLOR_ALPHA)),
            gradient: [vividOf(palette.left), vividOf(palette.right)],
        };
    }

    _setCover(cover) {
        this._coverSurface = cover?.coverSurface ?? null;
        this._backdropSurface = cover?.backdropSurface ?? null;
        this._backdropBrightness = cover?.backdropBrightness ?? BACKDROP_BRIGHTNESS;
        const tint = cover?.tint ?? null;
        this._tint = tint;
        this._coverIcon.visible = cover === null;
        this._cover.style = cover ? `width: ${Math.round(COVER_HEIGHT * cover.coverAspect)}px;` : null;
        this._artistLabel.style = tint ? `color: rgb(${tint.map(channel => Math.round(channel * 255)).join(', ')});` : null;
        this.particles.setTint(tint);
        for (const equalizer of this._equalizers()) {
            equalizer.setTint(tint);
            equalizer.setGradient(cover?.gradient ?? null);
        }
        this._cover.queue_repaint();
        this._pillCoverArt.style = cover ? `width: ${Math.round(PILL_COVER_SIZE * cover.coverAspect)}px;` : null;
        this._pillCoverArt.queue_repaint();
        this._syncPillCover();
        this.notchGradient = cover?.notchGradient ?? null;
        this.emit('look-changed');
        this.backdrop.queue_repaint();
        this._progress.queue_repaint();
    }

    _paintCover(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        traceRoundedRectangle(cr, width, height, COVER_RADIUS, COVER_RADIUS);
        if (this._coverSurface) {
            cr.clip();
            paintSurface(cr, this._coverSurface, width, height);
        } else {
            cr.setSourceRGBA(1, 1, 1, 0.12);
            cr.fill();
        }
        cr.$dispose();
    }

    _paintPillCover(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        if (this._coverSurface) {
            traceRoundedRectangle(cr, width, height, PILL_COVER_RADIUS, PILL_COVER_RADIUS);
            cr.clip();
            paintSurface(cr, this._coverSurface, width, height);
        }
        cr.$dispose();
    }

    // Clipped to the notch's own rounded corners after smoothing, so the corners stay crisp.
    _paintBackdrop(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        if (this._backdropSurface && this._isBackdropOn) {
            traceRoundedRectangle(cr, width, height, 0, BACKDROP_RADIUS);
            cr.clip();
            paintSurface(cr, this._backdropSurface, width, height);
            cr.setSourceRGBA(0, 0, 0, 1 - this._backdropBrightness);
            cr.paint();
        }
        cr.$dispose();
    }

    // The played part in the cover's tint over a faint track, in the look chosen in the settings.
    _paintProgress(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const length = this._player?.length ?? 0;
        paintProgressLook(cr, width, height, {
            look: this._progressLook,
            fraction: length > 0 ? clampLevel(this._position / length) : 0,
            tint: this._tint ?? [1, 1, 1],
            phase: this._progressPhase,
            isPlaying: this._player?.status === 'Playing',
            hasPlayer: this._player !== null,
            seed: this._player?.title ?? '',
        });
        cr.$dispose();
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
        this._volumeBox.visible = this._sink !== null;
        this._syncBottomRow();
        if (!this._sink)
            return;
        const level = this._sink.is_muted ? 0 : clampLevel(this._sink.volume / this._mixer.get_vol_max_norm());
        this._volumeSlider.block_signal_handler(this._volumeSliderId);
        this._volumeSlider.value = level;
        this._volumeSlider.unblock_signal_handler(this._volumeSliderId);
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

    _onDestroy() {
        this._cancellable.cancel();
        if (this._swipeResetId)
            GLib.source_remove(this._swipeResetId);
        this._swipeResetId = 0;
        this._coverSerial++;
        this._isActive = false;
        this._lyricsCancellable?.cancel();
        this._syncPolling();
        this._syncLyricTicking();
        this._lyricsSource.destroy();
        this._players.destroy();
        this._mixer.disconnectObject(this);
        this._sink?.disconnectObject(this);
        this._sink = null;
        this._coverSurface = null;
        this._backdropSurface = null;
    }
});
