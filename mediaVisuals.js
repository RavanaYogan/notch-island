import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const LYRICS_SEARCH_URL = 'https://lrclib.net/api/search';
const LYRICS_USER_AGENT = 'Notch Island (https://github.com/RavanaYogan/notch-island)';
const LYRICS_TIMEOUT_SECONDS = 10;
const LYRICS_CACHE_SIZE = 50;
const LENGTH_TOLERANCE_SECONDS = 4;
const LYRIC_TIMESTAMP = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
const TITLE_NOISE = /\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|hd|4k|mv)[^)\]]*[)\]]/gi;
const FEATURING = /\s+(ft\.?|feat\.?|featuring)\s+.*$/i;
const PARTICLE_COUNT = 18;
const PARTICLE_MIN_MS = 5000;
const PARTICLE_MAX_MS = 9000;
const EQUALIZER_BAR_COUNT = 4;
const EQUALIZER_STEP_MS = 450;
const EQUALIZER_MIN_SCALE = 0.2;

function randomBetween(low, high) {
    return low + Math.random() * (high - low);
}

function rgbTextOf(tint) {
    return tint ? tint.map(channel => Math.round(channel * 255)).join(', ') : '255, 255, 255';
}

// LRC lines look like "[01:02.50] words"; a line may carry several timestamps.
function parseSyncedLyrics(lyricsText) {
    const lines = [];
    for (const rawLine of lyricsText.split('\n')) {
        const timestamps = [...rawLine.matchAll(LYRIC_TIMESTAMP)];
        const words = rawLine.replace(LYRIC_TIMESTAMP, '').trim();
        for (const [, minutes, seconds] of timestamps)
            lines.push({time: (Number(minutes) * 60 + Number(seconds)) * 1e6, text: words || '♪'});
    }
    return lines.sort((first, second) => first.time - second.time);
}

// Video titles such as "Artist - Song (Official Video) ft. X" are trimmed down to the song name.
function cleanTitleOf(title) {
    return title.replace(TITLE_NOISE, '').replace(FEATURING, '').trim();
}

// Synced lyrics from lrclib.net, looked up by title, artist and length and cached per track.
export class LyricsSource {
    constructor() {
        this._session = new Soup.Session({user_agent: LYRICS_USER_AGENT, timeout: LYRICS_TIMEOUT_SECONDS});
        this._cache = new Map();
    }

    async find({title, artist, length}, cancellable) {
        const cacheKey = `${artist}\n${title}`;
        if (this._cache.has(cacheKey))
            return this._cache.get(cacheKey);
        const songTitle = cleanTitleOf(title);
        const queries = [];
        if (artist)
            queries.push({track_name: songTitle, artist_name: artist});
        const [titleArtist, titleSong] = songTitle.split(/\s+[-–]\s+/);
        if (titleSong)
            queries.push({track_name: titleSong, artist_name: titleArtist});
        queries.push({q: titleSong ? `${titleArtist} ${titleSong}` : songTitle});

        let lines = null;
        for (const query of queries) {
            const match = this._bestMatchOf(await this._search(query, cancellable), length / 1e6);
            if (match) {
                lines = parseSyncedLyrics(match.syncedLyrics);
                break;
            }
        }
        this._cache.set(cacheKey, lines);
        if (this._cache.size > LYRICS_CACHE_SIZE)
            this._cache.delete(this._cache.keys().next().value);
        return lines;
    }

    async _search(query, cancellable) {
        const parameters = Object.entries(query).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&');
        const message = Soup.Message.new('GET', `${LYRICS_SEARCH_URL}?${parameters}`);
        const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
        if (message.get_status() !== Soup.Status.OK)
            return [];
        const results = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        return Array.isArray(results) ? results : [];
    }

    _bestMatchOf(results, lengthSeconds) {
        const synced = results.filter(result => result.syncedLyrics && !result.instrumental);
        const closeEnough = lengthSeconds > 0
            ? synced.filter(result => Math.abs(result.duration - lengthSeconds) <= LENGTH_TOLERANCE_SECONDS)
            : synced;
        return closeEnough.sort((first, second) =>
            Math.abs(first.duration - lengthSeconds) - Math.abs(second.duration - lengthSeconds))[0] ?? null;
    }

    destroy() {
        this._session.abort();
        this._cache.clear();
    }
}

// Small dots drifting up and fading behind the media card; moved by transforms only, so nothing is relaid out.
export const ParticleField = GObject.registerClass(
class ParticleField extends St.Widget {
    _init() {
        super._init({x_expand: true, y_expand: true, clip_to_allocation: true, visible: false});
        this._isRunning = false;
        this._dots = [];
        for (let index = 0; index < PARTICLE_COUNT; index++) {
            const size = 3 + index % 3;
            const dot = new St.Widget({style_class: 'notch-particle', width: size, height: size, opacity: 0});
            this.add_child(dot);
            this._dots.push(dot);
        }
        this.connect('destroy', () => this.stop());
    }

    setTint(tint) {
        for (const dot of this._dots)
            dot.style = `background-color: rgb(${rgbTextOf(tint)});`;
    }

    start() {
        if (this._isRunning)
            return;
        this._isRunning = true;
        for (const dot of this._dots)
            this._launch(dot, randomBetween(0, PARTICLE_MAX_MS));
    }

    stop() {
        this._isRunning = false;
        for (const dot of this._dots) {
            dot.remove_all_transitions();
            dot.opacity = 0;
        }
    }

    _launch(dot, delay = 0) {
        if (!this._isRunning)
            return;
        const duration = randomBetween(PARTICLE_MIN_MS, PARTICLE_MAX_MS);
        const startX = randomBetween(0, this.width);
        const startY = randomBetween(this.height * 0.3, this.height);
        dot.remove_all_transitions();
        dot.set({translation_x: startX, translation_y: startY, opacity: 0});
        dot.ease({
            translation_x: startX + randomBetween(-16, 16),
            translation_y: startY - randomBetween(25, 60),
            delay,
            duration,
            mode: Clutter.AnimationMode.LINEAR,
        });
        dot.ease({
            opacity: Math.round(randomBetween(90, 190)),
            delay,
            duration: duration * 0.3,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => dot.ease({
                opacity: 0,
                duration: duration * 0.7,
                mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete: () => this._launch(dot),
            }),
        });
    }
});

// The closed pill's equaliser: bars glide slowly to new heights while music plays and the pill is on screen.
export const PillEqualizer = GObject.registerClass(
class PillEqualizer extends St.BoxLayout {
    _init() {
        super._init({style_class: 'notch-equalizer', y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._isPlaying = false;
        this._isEnabled = true;
        this._stepTimeoutId = 0;
        this._bars = [];
        for (let index = 0; index < EQUALIZER_BAR_COUNT; index++) {
            const bar = new St.Widget({
                style_class: 'notch-equalizer-bar',
                pivot_point: new Graphene.Point({x: 0.5, y: 1}),
                scale_y: EQUALIZER_MIN_SCALE,
            });
            this.add_child(bar);
            this._bars.push(bar);
        }
        this.connect('notify::mapped', () => this._syncStepping());
        this.connect('destroy', () => this._stopStepping());
    }

    setPlaying(isPlaying) {
        this._isPlaying = isPlaying;
        this._syncVisibility();
    }

    setEnabled(isEnabled) {
        this._isEnabled = isEnabled;
        this._syncVisibility();
    }

    _syncVisibility() {
        this.visible = this._isPlaying && this._isEnabled;
        this._syncStepping();
    }

    setTint(tint) {
        for (const bar of this._bars)
            bar.style = `background-color: rgb(${rgbTextOf(tint)});`;
    }

    _syncStepping() {
        const shouldStep = this.visible && this.mapped;
        if (shouldStep && !this._stepTimeoutId) {
            this._stepTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, EQUALIZER_STEP_MS, () => {
                for (const bar of this._bars) {
                    bar.ease({
                        scale_y: randomBetween(EQUALIZER_MIN_SCALE, 1),
                        duration: EQUALIZER_STEP_MS,
                        mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                    });
                }
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!shouldStep) {
            this._stopStepping();
        }
    }

    _stopStepping() {
        if (this._stepTimeoutId) {
            GLib.source_remove(this._stepTimeoutId);
            this._stepTimeoutId = 0;
        }
        for (const bar of this._bars) {
            bar.remove_all_transitions();
            bar.scale_y = EQUALIZER_MIN_SCALE;
        }
    }
});
