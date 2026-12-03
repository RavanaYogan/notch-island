import Cairo from 'cairo';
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

import {clampLevel, volumeIconOf} from './controlCentre.js';
import {croppedPixbufOf, paintSurface, surfaceFromPixbuf, traceRoundedRectangle} from './drawing.js';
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
const COVER_HEIGHT = 104;
const MAX_COVER_ASPECT = 16 / 9;
const COVER_RADIUS = 16;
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
const LINE_WIDTH = 3;
const WAVE_AMPLITUDE = 3;
const WAVE_LENGTH = 18;
const REMAINING_GAP = 8;
const THUMB_HALF_HEIGHT = 7;
const POSITION_POLL_MS = 1000;
const LYRIC_TICK_MS = 250;
const LYRIC_LEAD_MICROSECONDS = 200000;
const LYRIC_SLIDE_MS = 220;
const SWIPE_THRESHOLD = 4;
const SWIPE_RESET_MS = 400;
const SWITCH_SLIDE_DISTANCE = 40;
const SWITCH_SLIDE_MS = 240;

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

    playPause() {
        this._playerProxy?.PlayPauseAsync().catch(playError => warnUnlessCancelled(`play/pause on ${this.busName}`, playError));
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

// The notch's media card: cover or video thumbnail, track, synced lyrics, controls, wavy progress and volume.
export const MediaView = GObject.registerClass({
    Signals: {'layout-changed': {}},
}, class MediaView extends St.BoxLayout {
    _init() {
        super._init({style_class: 'notch-media', vertical: true, x_expand: true, reactive: true});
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
        this._lyricsSource = new LyricsSource();
        this._lyricsEnabled = true;
        this._particlesEnabled = true;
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
        this._fallbackBadgeIcon = Gio.ThemedIcon.new(MUSIC_ICON);
        this._cancellable = new Gio.Cancellable();

        // The notch places this under its panel: the cover smeared into soft streaks of its colours.
        this.backdrop = new St.DrawingArea({x_expand: true, y_expand: true, visible: false});
        this.backdrop.connect('repaint', area => this._paintBackdrop(area));
        // Also placed by the notch: drifting dots over the backdrop, and the closed pill's equaliser.
        this.particles = new ParticleField();
        this.equalizer = new PillEqualizer();

        this.add_child(this._buildTrackRow());
        this.add_child(this._texts);
        this._progress = new St.DrawingArea({style_class: 'notch-media-progress', reactive: true, x_expand: true});
        this._progress.connect('repaint', area => this._paintProgress(area));
        this._progress.connect('button-press-event', (_actor, event) => this._seekToPointer(event));
        this.add_child(this._progress);
        this.add_child(this._buildBottomRow());
        this._playerTabs = new St.BoxLayout({style_class: 'notch-media-players', x_align: Clutter.ActorAlign.CENTER, visible: false});
        this.add_child(this._playerTabs);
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

    // Feature switches from the notch's settings.
    setFeatures({lyrics, particles, equalizer}) {
        this._particlesEnabled = particles;
        this.equalizer.setEnabled(equalizer);
        if (this._lyricsEnabled !== lyrics) {
            this._lyricsEnabled = lyrics;
            this._lyricsCancellable?.cancel();
            this._lyricsKey = null;
            this._setLyrics(null);
        }
        this._syncParticles();
        this._requestLyrics();
    }

    _buildLyrics() {
        this._lyricsBox = new St.BoxLayout({style_class: 'notch-media-lyrics', vertical: true, x_expand: true, visible: false});
        this._previousLyric = new St.Label({style_class: 'notch-media-lyric', x_align: Clutter.ActorAlign.CENTER});
        this._currentLyric = new St.Label({style_class: 'notch-media-lyric notch-media-lyric-current', x_align: Clutter.ActorAlign.CENTER});
        // A long current line wraps instead of being cut off.
        this._currentLyric.clutter_text.set({line_wrap: true, ellipsize: 0});
        this._nextLyric = new St.Label({style_class: 'notch-media-lyric', x_align: Clutter.ActorAlign.CENTER});
        this._lyricsBox.add_child(this._previousLyric);
        this._lyricsBox.add_child(this._currentLyric);
        this._lyricsBox.add_child(this._nextLyric);
        return this._lyricsBox;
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
            translation_x: 6,
            translation_y: 6,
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

        // The title and artist sit in their own row under the cover; lyrics take the middle of the top row.
        this._texts = new St.BoxLayout({style_class: 'notch-media-texts', vertical: true, x_expand: true});
        this._titleLabel = new St.Label({style_class: 'notch-media-title'});
        this._artistLabel = new St.Label({style_class: 'notch-media-artist'});
        this._texts.add_child(this._titleLabel);
        this._texts.add_child(this._artistLabel);
        const middle = new St.BoxLayout({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        middle.add_child(this._buildLyrics());

        const controls = new St.BoxLayout({style_class: 'notch-media-controls', y_align: Clutter.ActorAlign.CENTER});
        this._previousButton = controlButtonOf('media-seek-backward-symbolic', 'Previous', 24);
        this._previousButton.connect('clicked', () => this._skip(-1));
        this._playPauseButton = controlButtonOf('media-playback-start-symbolic', 'Play', 32);
        this._playPauseButton.connect('clicked', () => this._player?.playPause());
        this._nextButton = controlButtonOf('media-seek-forward-symbolic', 'Next', 24);
        this._nextButton.connect('clicked', () => this._skip(1));
        controls.add_child(this._previousButton);
        controls.add_child(this._playPauseButton);
        controls.add_child(this._nextButton);

        const row = new St.BoxLayout({style_class: 'notch-media-track'});
        row.add_child(coverButton);
        row.add_child(middle);
        row.add_child(controls);
        return row;
    }

    _buildBottomRow() {
        this._elapsedLabel = new St.Label({style_class: 'notch-media-time', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._remainingLabel = new St.Label({
            style_class: 'notch-media-time notch-media-remaining',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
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
        this._volumeBox = new St.BoxLayout({style_class: 'notch-media-volume-box'});
        this._volumeBox.add_child(muteButton);
        this._volumeBox.add_child(this._volumeSlider);

        const row = new St.BoxLayout({style_class: 'notch-media-bottom'});
        row.add_child(this._elapsedLabel);
        row.add_child(this._volumeBox);
        row.add_child(this._remainingLabel);
        return row;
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
        this.equalizer.setPlaying(isPlaying);
        const trackKey = player?.title ? `${player.artist}\n${player.title}` : null;
        if (trackKey !== this._lyricsKey) {
            this._lyricsCancellable?.cancel();
            this._lyricsKey = null;
            this._setLyrics(null);
        }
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
        this._requestLyrics();
        this._syncLyricTicking();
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
        if (!this._lyricsEnabled || !this._isActive || !player?.title || this._lyricsKey !== null)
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
        const hasLyrics = this._lyrics !== null;
        if (this._lyricsBox.visible !== hasLyrics) {
            this._lyricsBox.visible = hasLyrics;
            this.emit('layout-changed');
        }
        this._syncLyricTicking();
        this._syncLyricLine();
    }

    _syncLyricTicking() {
        const shouldTick = this._isActive && this._lyrics !== null && this._player?.status === 'Playing';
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
        if (!this._lyrics)
            return;
        const position = this._estimatedPosition() + LYRIC_LEAD_MICROSECONDS;
        const lineIndex = this._lyrics.findLastIndex(line => line.time <= position);
        if (lineIndex === this._lyricIndex)
            return;
        const movesForward = this._lyricIndex !== null && lineIndex > this._lyricIndex;
        this._lyricIndex = lineIndex;
        this._previousLyric.text = this._lyrics[lineIndex - 1]?.text ?? '';
        this._currentLyric.text = this._lyrics[lineIndex]?.text ?? '♪';
        this._nextLyric.text = this._lyrics[lineIndex + 1]?.text ?? '';
        if (movesForward) {
            this._lyricsBox.remove_all_transitions();
            this._lyricsBox.set({translation_y: 8, opacity: 120});
            this._lyricsBox.ease({translation_y: 0, opacity: 255, duration: LYRIC_SLIDE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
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
        // Bright covers are dimmed further so the white text on top stays readable.
        const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        return {
            coverSurface: surfaceFromPixbuf(coverPixbuf),
            coverAspect,
            backdropSurface: surfaceFromPixbuf(smeared),
            backdropBrightness: Math.min(BACKDROP_BRIGHTNESS, BACKDROP_MAX_LUMINANCE / Math.max(luminance, 0.01)),
            tint: [red, green, blue].map(channel => channel * (1 - TINT_WHITE_SHARE) + TINT_WHITE_SHARE),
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
        this.equalizer.setTint(tint);
        this._cover.queue_repaint();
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

    // Clipped to the notch's own rounded corners after smoothing, so the corners stay crisp.
    _paintBackdrop(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        if (this._backdropSurface) {
            traceRoundedRectangle(cr, width, height, 0, BACKDROP_RADIUS);
            cr.clip();
            paintSurface(cr, this._backdropSurface, width, height);
            cr.setSourceRGBA(0, 0, 0, 1 - this._backdropBrightness);
            cr.paint();
        }
        cr.$dispose();
    }

    // Played part is a wave in the cover's tint, the rest a straight faint line, with a bar at the play head.
    _paintProgress(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const middle = height / 2;
        const start = LINE_WIDTH;
        const end = width - LINE_WIDTH;
        const length = this._player?.length ?? 0;
        const fraction = length > 0 ? clampLevel(this._position / length) : 0;
        const headX = start + fraction * (end - start);
        const [red, green, blue] = this._tint ?? [1, 1, 1];
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineWidth(LINE_WIDTH);

        if (headX + REMAINING_GAP < end) {
            cr.setSourceRGBA(1, 1, 1, 0.25);
            cr.moveTo(headX + REMAINING_GAP, middle);
            cr.lineTo(end, middle);
            cr.stroke();
        }
        if (headX > start) {
            cr.setSourceRGBA(red, green, blue, 1);
            cr.moveTo(start, middle);
            for (let waveX = start + 1; waveX <= headX; waveX++)
                cr.lineTo(waveX, middle + WAVE_AMPLITUDE * Math.sin(2 * Math.PI * (waveX - start) / WAVE_LENGTH));
            cr.stroke();
        }
        if (this._player) {
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.moveTo(headX, middle - THUMB_HALF_HEIGHT);
            cr.lineTo(headX, middle + THUMB_HALF_HEIGHT);
            cr.stroke();
        }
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
        this._lyricsCancellable?.cancel();
        if (this._swipeResetId)
            GLib.source_remove(this._swipeResetId);
        this._swipeResetId = 0;
        this._coverSerial++;
        this._isActive = false;
        this._lyrics = null;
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
