import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import St from 'gi://St';

import {EQUALIZER_SIZES, MOTION_SPEEDS, PARTICLE_AMOUNTS} from './settings.js';

const PARTICLE_MIN_MS = 5000;
const PARTICLE_MAX_MS = 9000;
// Fields shorter than this, such as the settings preview, scale the rise down so dots stay in view.
const FULL_RISE_HEIGHT = 120;
const EQUALIZER_BAR_COUNT = 4;
const EQUALIZER_STEP_MS = 450;
const EQUALIZER_MIN_SCALE = 0.2;
const EQUALIZER_PIXEL_ROWS = 4;
const EQUALIZER_PIXEL_GAP = 1;
const EQUALIZER_DIM_OPACITY = 50;
const ISLAND_BAR_COUNT = 6;
const ISLAND_EXTRA_HEIGHT = 4;
const ISLAND_MIN_SCALE = 0.3;
const ISLAND_STEP_SHARE = 0.5;
const DEFAULT_PARTICLE_LOOK = {amount: 'normal', speed: 'normal'};
const DEFAULT_EQUALIZER_LOOK = {style: 'island', size: 'medium', speed: 'normal'};

function randomBetween(low, high) {
    return low + Math.random() * (high - low);
}

function rgbTextOf(tint) {
    return tint ? tint.map(channel => Math.round(channel * 255)).join(', ') : '255, 255, 255';
}

// Small dots drifting up and fading behind the media card; moved by transforms only, so nothing is relaid out.
export const ParticleField = GObject.registerClass(
class ParticleField extends St.Widget {
    _init() {
        super._init({x_expand: true, y_expand: true, clip_to_allocation: true, visible: false});
        this._isRunning = false;
        this._launchIdleId = 0;
        this._tint = null;
        this._dots = [];
        this.setLook(DEFAULT_PARTICLE_LOOK);
        this.connect('notify::mapped', () => {
            if (this.mapped)
                this._scheduleLaunch();
            else
                this._haltDots();
        });
        this.connect('destroy', () => this.stop());
    }

    // How many dots drift and how fast; a running field restarts with the new dots.
    setLook({amount, speed}) {
        const wasRunning = this._isRunning;
        this.stop();
        this._speed = MOTION_SPEEDS[speed];
        this.destroy_all_children();
        this._dots = [];
        for (let index = 0; index < PARTICLE_AMOUNTS[amount]; index++) {
            const size = 3 + index % 3;
            const dot = new St.Widget({style_class: 'notch-particle', width: size, height: size, opacity: 0});
            this.add_child(dot);
            this._dots.push(dot);
        }
        this.setTint(this._tint);
        if (wasRunning)
            this.start();
    }

    setTint(tint) {
        this._tint = tint;
        for (const dot of this._dots)
            dot.style = tint ? `background-color: rgb(${rgbTextOf(tint)});` : null;
    }

    start() {
        if (this._isRunning)
            return;
        this._isRunning = true;
        this._scheduleLaunch();
    }

    stop() {
        this._isRunning = false;
        if (this._launchIdleId) {
            GLib.source_remove(this._launchIdleId);
            this._launchIdleId = 0;
        }
        this._haltDots();
    }

    // GNOME finishes eases on hidden actors at once, so dots launched off screen would relaunch each other
    // endlessly. They start only once the field is on screen; its dots are shown a moment after it.
    _scheduleLaunch() {
        if (this._launchIdleId || !this._isRunning || !this.mapped)
            return;
        this._launchIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._launchIdleId = 0;
            for (const dot of this._dots)
                this._launch(dot, randomBetween(0, PARTICLE_MAX_MS * this._speed));
            return GLib.SOURCE_REMOVE;
        });
    }

    _haltDots() {
        for (const dot of this._dots) {
            dot.remove_all_transitions();
            dot.opacity = 0;
        }
    }

    _launch(dot, delay = 0) {
        if (!this._isRunning || !dot.mapped)
            return;
        const duration = randomBetween(PARTICLE_MIN_MS, PARTICLE_MAX_MS) * this._speed;
        const startX = randomBetween(0, this.width);
        const startY = randomBetween(this.height * 0.3, this.height);
        dot.remove_all_transitions();
        dot.set({translation_x: startX, translation_y: startY, opacity: 0});
        dot.ease({
            translation_x: startX + randomBetween(-16, 16),
            translation_y: startY - randomBetween(25, 60) * Math.min(1, this.height / FULL_RISE_HEIGHT),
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

// The closed pill's equaliser: columns glide slowly to new levels while music plays and the pill is on screen.
// Island bars pulse from their middle in a gradient of the cover's colours, bars stretch, pixels light up from
// the bottom and dots bounce.
export const PillEqualizer = GObject.registerClass(
class PillEqualizer extends St.BoxLayout {
    _init() {
        super._init({style_class: 'notch-equalizer', y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._isPlaying = false;
        this._isEnabled = true;
        this._stepTimeoutId = 0;
        this._tint = null;
        this._gradient = null;
        this._style = DEFAULT_EQUALIZER_LOOK.style;
        this._marks = [];
        this._columns = [];
        this.setLook(DEFAULT_EQUALIZER_LOOK);
        this.connect('notify::mapped', () => this._syncStepping());
        this.connect('destroy', () => this._stopStepping());
    }

    setLook({style, size, speed}) {
        this._stopStepping();
        this._style = style;
        const stepShare = style === 'island' ? ISLAND_STEP_SHARE : 1;
        this._stepMs = Math.round(EQUALIZER_STEP_MS * MOTION_SPEEDS[speed] * stepShare);
        const geometry = EQUALIZER_SIZES[size];
        this.style = `spacing: ${geometry.gap}px;`;
        this.destroy_all_children();
        this._marks = [];
        this._columns = [];
        const columnOf = {island: this._islandBarOf, bars: this._barOf, pixels: this._pixelsOf, dots: this._dotOf}[style];
        const columnCount = style === 'island' ? ISLAND_BAR_COUNT : EQUALIZER_BAR_COUNT;
        for (let index = 0; index < columnCount; index++)
            this._columns.push(columnOf.call(this, geometry));
        this._paintMarks();
        this._syncStepping();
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
        this._tint = tint;
        this._paintMarks();
    }

    // Two colours from the cover's left and right halves, blended across the island bars.
    setGradient(gradient) {
        this._gradient = gradient;
        this._paintMarks();
    }

    _paintMarks() {
        const lastIndex = Math.max(this._marks.length - 1, 1);
        this._marks.forEach((mark, index) => {
            let color = this._tint;
            if (this._style === 'island' && this._gradient) {
                const [from, to] = this._gradient;
                color = from.map((channel, channelIndex) => channel + (to[channelIndex] - channel) * index / lastIndex);
            }
            mark.style = color ? `background-color: rgb(${rgbTextOf(color)});` : null;
        });
    }

    _markOf(extraClass, width, height) {
        const mark = new St.Widget({style_class: `notch-equalizer-bar ${extraClass}`, width, height});
        this._marks.push(mark);
        return mark;
    }

    _islandBarOf({width, height}) {
        const bar = this._markOf('notch-equalizer-island', width, height + ISLAND_EXTRA_HEIGHT);
        bar.set({pivot_point: new Graphene.Point({x: 0.5, y: 0.5}), scale_y: ISLAND_MIN_SCALE, y_align: Clutter.ActorAlign.CENTER});
        this.add_child(bar);
        return {
            step: duration => bar.ease({
                scale_y: randomBetween(ISLAND_MIN_SCALE, 1),
                duration,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
            }),
            rest: () => {
                bar.scale_y = ISLAND_MIN_SCALE;
            },
        };
    }

    _barOf({width, height}) {
        const bar = this._markOf('notch-equalizer-stretch', width, height);
        bar.set({pivot_point: new Graphene.Point({x: 0.5, y: 1}), scale_y: EQUALIZER_MIN_SCALE});
        this.add_child(bar);
        return {
            step: duration => bar.ease({
                scale_y: randomBetween(EQUALIZER_MIN_SCALE, 1),
                duration,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
            }),
            rest: () => {
                bar.scale_y = EQUALIZER_MIN_SCALE;
            },
        };
    }

    // Pixels are listed bottom first, so a level of n lights the n lowest.
    _pixelsOf({pixel}) {
        const column = new St.BoxLayout({vertical: true, style: `spacing: ${EQUALIZER_PIXEL_GAP}px;`, y_align: Clutter.ActorAlign.END});
        const pixels = [];
        for (let row = 0; row < EQUALIZER_PIXEL_ROWS; row++) {
            const square = this._markOf('notch-equalizer-pixel', pixel, pixel);
            column.insert_child_at_index(square, 0);
            pixels.push(square);
        }
        this.add_child(column);
        const opacityOf = (row, level) => row < level ? 255 : EQUALIZER_DIM_OPACITY;
        const rest = () => pixels.forEach((square, row) => {
            square.opacity = opacityOf(row, 1);
        });
        rest();
        return {
            step: duration => {
                const level = 1 + Math.floor(Math.random() * EQUALIZER_PIXEL_ROWS);
                pixels.forEach((square, row) => square.ease({
                    opacity: opacityOf(row, level),
                    duration,
                    mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                }));
            },
            rest,
        };
    }

    _dotOf({width, height}) {
        const dotSize = width + 2;
        const lowest = height - dotSize;
        const column = new St.Widget({width: dotSize, height});
        const dot = this._markOf('notch-equalizer-dot', dotSize, dotSize);
        dot.translation_y = lowest;
        column.add_child(dot);
        this.add_child(column);
        return {
            step: duration => dot.ease({
                translation_y: Math.round(randomBetween(0, lowest)),
                duration,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
            }),
            rest: () => {
                dot.translation_y = lowest;
            },
        };
    }

    _syncStepping() {
        const shouldStep = this.visible && this.mapped;
        if (shouldStep && !this._stepTimeoutId) {
            this._stepTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._stepMs, () => {
                for (const column of this._columns)
                    column.step(this._stepMs);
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
        for (const mark of this._marks)
            mark.remove_all_transitions();
        for (const column of this._columns)
            column.rest();
    }
});
