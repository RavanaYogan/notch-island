import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

import {VERTICAL} from './compat.js';

const MODES = [['timer', 'Timer'], ['stopwatch', 'Stopwatch'], ['pomodoro', 'Pomodoro']];
const TIMER_PRESET_MINUTES = [1, 5, 10, 15, 30, 60];
const DEFAULT_TIMER_MINUTES = 5;
const MAX_TIMER_MINUTES = 600;
const POMODORO_PHASES = Object.freeze({
    focus: {minutes: 25, title: 'Focus'},
    shortBreak: {minutes: 5, title: 'Short break'},
    longBreak: {minutes: 15, title: 'Long break'},
});
const POMODORO_ROUNDS = 4;
const PROGRESS_WIDTH = 300;
const MINUTE_MS = 60000;
const DIAL_SIZE = 14;
const DIAL_LINE_WIDTH = 1.6;
const DIAL_HAND_LENGTH = 5;
const DIAL_TICK_MS = 260;
const DIAL_TRACK_ALPHA = 0.28;

function pad(number) {
    return String(number).padStart(2, '0');
}

export function clockTextOf(milliseconds) {
    const totalSeconds = Math.max(Math.floor(milliseconds / 1000), 0);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const seconds = totalSeconds % 60;
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function rgbOf(hexColor) {
    const value = Number.parseInt(hexColor.slice(1), 16);
    return [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255];
}

// The running clock in the closed pill: a ring that drains as a countdown runs (or fills each minute on the
// stopwatch) and a second hand that ticks round once a second. The hand turns by transform, so a tick redraws
// nothing; the ring redraws once a second.
export const TimerDial = GObject.registerClass(
class TimerDial extends St.Widget {
    _init() {
        super._init({
            style_class: 'notch-timer-dial',
            width: DIAL_SIZE,
            height: DIAL_SIZE,
            layout_manager: new Clutter.BinLayout(),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._color = '#ff9f0a';
        this._remaining = 1;
        this._step = 0;
        this._ring = new St.DrawingArea({width: DIAL_SIZE, height: DIAL_SIZE});
        this._ring.connect('repaint', area => this._paintRing(area));
        this._hand = new St.Widget({
            style_class: 'notch-timer-dial-hand',
            width: 2,
            height: DIAL_HAND_LENGTH,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
            translation_y: DIAL_SIZE / 2 - DIAL_HAND_LENGTH,
        });
        this._hand.set_pivot_point(0.5, 1);
        this.add_child(this._ring);
        this.add_child(this._hand);
    }

    // `remaining` is the share of the countdown left, from 1 to 0.
    update({color, remaining, elapsedMs, isRunning}) {
        if (color !== this._color || remaining !== this._remaining) {
            this._color = color;
            this._remaining = remaining;
            this._hand.style = `background-color: ${color};`;
            this._ring.queue_repaint();
        }
        const step = Math.floor(elapsedMs / 1000);
        if (step === this._step)
            return;
        // The angle keeps growing so the hand never spins back through a full turn; a reset puts it straight up.
        const wentBack = step < this._step;
        this._step = step;
        this._hand.remove_all_transitions();
        if (wentBack || !isRunning || !this.mapped) {
            this._hand.rotation_angle_z = step * 6;
            return;
        }
        this._hand.ease({rotation_angle_z: step * 6, duration: DIAL_TICK_MS, mode: Clutter.AnimationMode.EASE_OUT_BACK});
    }

    _paintRing(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const radius = Math.min(width, height) / 2 - DIAL_LINE_WIDTH / 2;
        const [red, green, blue] = rgbOf(this._color);
        cr.setLineWidth(DIAL_LINE_WIDTH);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setSourceRGBA(red, green, blue, DIAL_TRACK_ALPHA);
        cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
        cr.stroke();
        if (this._remaining > 0) {
            const top = -Math.PI / 2;
            cr.setSourceRGBA(red, green, blue, 1);
            cr.arc(width / 2, height / 2, radius, top, top + 2 * Math.PI * this._remaining);
            cr.stroke();
        }
        cr.$dispose();
    }
});

// One clock for the timer, the stopwatch and Pomodoro; only one of them runs at a time. Wall time is used, so a
// countdown keeps going through suspend.
export class TimerClock extends Signals.EventEmitter {
    constructor() {
        super();
        this.mode = 'timer';
        this.timerMinutes = DEFAULT_TIMER_MINUTES;
        this.phase = 'focus';
        this.round = 1;
        this.isRunning = false;
        this._elapsedMs = 0;
        this._startedAt = 0;
        this._tickTimeoutId = 0;
    }

    get elapsedMs() {
        return this._elapsedMs + (this.isRunning ? (GLib.get_real_time() - this._startedAt) / 1000 : 0);
    }

    get durationMs() {
        if (this.mode === 'timer')
            return this.timerMinutes * MINUTE_MS;
        return this.mode === 'pomodoro' ? POMODORO_PHASES[this.phase].minutes * MINUTE_MS : null;
    }

    // Countdowns round up, so a fresh 5 minute timer reads 05:00 and reaches 00:00 only when it ends.
    get displayMs() {
        const durationMs = this.durationMs;
        if (durationMs === null)
            return this.elapsedMs;
        return Math.ceil(Math.max(durationMs - this.elapsedMs, 0) / 1000) * 1000;
    }

    get progress() {
        const durationMs = this.durationMs;
        return durationMs ? Math.min(this.elapsedMs / durationMs, 1) : null;
    }

    get isActive() {
        return this.isRunning || this._elapsedMs > 0;
    }

    get phaseTitle() {
        return POMODORO_PHASES[this.phase].title;
    }

    setMode(mode) {
        if (this.isActive || mode === this.mode)
            return;
        this.mode = mode;
        this.emit('changed');
    }

    setTimerMinutes(minutes) {
        if (this.isActive)
            return;
        this.timerMinutes = Math.min(Math.max(minutes, 1), MAX_TIMER_MINUTES);
        this.emit('changed');
    }

    setPhase(phase) {
        if (this.isActive)
            return;
        this.phase = phase;
        this.emit('changed');
    }

    toggle() {
        if (this.isRunning)
            this.pause();
        else
            this.start();
    }

    start() {
        if (this.isRunning)
            return;
        this.isRunning = true;
        this._startedAt = GLib.get_real_time();
        this._scheduleTick();
        this.emit('changed');
    }

    pause() {
        if (!this.isRunning)
            return;
        this._elapsedMs = this.elapsedMs;
        this.isRunning = false;
        this._stopTicking();
        this.emit('changed');
    }

    reset() {
        this._stopTicking();
        this.isRunning = false;
        this._elapsedMs = 0;
        if (this.mode === 'pomodoro') {
            this.phase = 'focus';
            this.round = 1;
        }
        this.emit('changed');
    }

    // Ends the current Pomodoro phase early and starts the next one.
    skipPhase() {
        if (this.mode === 'pomodoro')
            this._advancePhase(false);
    }

    // Ticks land on whole seconds of the shown time, so the digits change exactly once a second.
    _scheduleTick() {
        this._stopTicking();
        const delay = 1000 - Math.floor(this.elapsedMs) % 1000;
        this._tickTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._tickTimeoutId = 0;
            const durationMs = this.durationMs;
            if (durationMs !== null && this.elapsedMs >= durationMs - 1) {
                this._complete();
            } else {
                this._scheduleTick();
                this.emit('changed');
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopTicking() {
        if (this._tickTimeoutId) {
            GLib.source_remove(this._tickTimeoutId);
            this._tickTimeoutId = 0;
        }
    }

    _complete() {
        if (this.mode === 'pomodoro') {
            this._advancePhase(true);
            return;
        }
        const minutes = this.timerMinutes;
        this.reset();
        this.emit('finished', {title: 'Timer done', detail: `${minutes} min timer finished`});
    }

    // Four focus rounds with short breaks between them, then a long break, and round one again.
    _advancePhase(isFinished) {
        const endedPhase = this.phase;
        if (endedPhase === 'focus') {
            this.phase = this.round >= POMODORO_ROUNDS ? 'longBreak' : 'shortBreak';
        } else {
            this.phase = 'focus';
            this.round = endedPhase === 'longBreak' ? 1 : this.round + 1;
        }
        this._elapsedMs = 0;
        this.isRunning = false;
        this.start();
        if (isFinished) {
            const detail = this.phase === 'focus'
                ? `Round ${this.round} of ${POMODORO_ROUNDS}, ${POMODORO_PHASES.focus.minutes} min`
                : `${POMODORO_PHASES[this.phase].minutes} min, ${POMODORO_PHASES[endedPhase].title.toLowerCase()} done`;
            this.emit('finished', {title: this.phase === 'focus' ? 'Back to focus' : `${this.phaseTitle} time`, detail});
        }
    }

    destroy() {
        this._stopTicking();
        this.isRunning = false;
    }
}

function chipButtonOf(label, accessibleName = label) {
    return new St.Button({style_class: 'notch-cc-mode notch-custom-choice', label, accessible_name: accessibleName, can_focus: true, x_expand: true});
}

// The timer screen in the open notch: a tab for each mode, big digits, a progress line and the controls.
export const TimerView = GObject.registerClass({
    Signals: {'layout-changed': {}},
}, class TimerView extends St.BoxLayout {
    _init(clock) {
        super._init({style_class: 'notch-timer', ...VERTICAL, x_expand: true});
        this._clock = clock;

        const tabs = new St.BoxLayout({style_class: 'notch-custom-tabs'});
        this._tabButtons = new Map();
        for (const [mode, label] of MODES) {
            const tab = new St.Button({style_class: 'notch-custom-tab', label, can_focus: true});
            tab.connect('clicked', () => clock.setMode(mode));
            this._tabButtons.set(mode, tab);
            tabs.add_child(tab);
        }
        this.add_child(tabs);

        this._digits = new St.Label({style_class: 'notch-timer-digits', x_align: Clutter.ActorAlign.CENTER});
        this._caption = new St.Label({style_class: 'notch-timer-caption', x_align: Clutter.ActorAlign.CENTER});
        this._track = new St.Widget({style_class: 'notch-timer-track', width: PROGRESS_WIDTH, x_align: Clutter.ActorAlign.CENTER});
        this._fill = new St.Widget({style_class: 'notch-timer-fill', width: 0});
        this._track.add_child(this._fill);
        this.add_child(this._digits);
        this.add_child(this._caption);
        this.add_child(this._track);
        this.add_child(this._buildPresets());
        this.add_child(this._buildPhases());
        this.add_child(this._buildControls());

        clock.connectObject('changed', () => this._sync(), this);
        this.connect('destroy', () => clock.disconnectObject(this));
        this._sync();
    }

    _buildPresets() {
        this._presetRow = new St.BoxLayout({style_class: 'notch-cc-modes notch-timer-options'});
        this._presetRow.layout_manager.homogeneous = true;
        const lessButton = chipButtonOf('−', 'One minute less');
        lessButton.connect('clicked', () => this._clock.setTimerMinutes(this._clock.timerMinutes - 1));
        this._presetRow.add_child(lessButton);
        this._presetButtons = new Map();
        for (const minutes of TIMER_PRESET_MINUTES) {
            const button = chipButtonOf(minutes >= 60 ? `${minutes / 60}h` : `${minutes}m`, `${minutes} minutes`);
            button.connect('clicked', () => this._clock.setTimerMinutes(minutes));
            this._presetButtons.set(minutes, button);
            this._presetRow.add_child(button);
        }
        const moreButton = chipButtonOf('+', 'One minute more');
        moreButton.connect('clicked', () => this._clock.setTimerMinutes(this._clock.timerMinutes + 1));
        this._presetRow.add_child(moreButton);
        this._adjustButtons = [lessButton, moreButton, ...this._presetButtons.values()];
        return this._presetRow;
    }

    _buildPhases() {
        this._phaseRow = new St.BoxLayout({style_class: 'notch-cc-modes notch-timer-options'});
        this._phaseRow.layout_manager.homogeneous = true;
        this._phaseButtons = new Map();
        for (const [phase, {minutes, title}] of Object.entries(POMODORO_PHASES)) {
            const button = chipButtonOf(`${title}  ${minutes}m`, title);
            button.connect('clicked', () => this._clock.setPhase(phase));
            this._phaseButtons.set(phase, button);
            this._phaseRow.add_child(button);
        }
        return this._phaseRow;
    }

    _buildControls() {
        const row = new St.BoxLayout({style_class: 'notch-timer-controls', x_align: Clutter.ActorAlign.CENTER});
        this._resetButton = new St.Button({style_class: 'notch-text-button notch-timer-secondary', label: 'Reset', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        this._resetButton.connect('clicked', () => this._clock.reset());
        this._startIcon = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 14, y_align: Clutter.ActorAlign.CENTER});
        this._startLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        const startContent = new St.BoxLayout({style_class: 'notch-timer-start-content'});
        startContent.add_child(this._startIcon);
        startContent.add_child(this._startLabel);
        this._startButton = new St.Button({style_class: 'notch-timer-start', can_focus: true, child: startContent});
        this._startButton.connect('clicked', () => this._clock.toggle());
        this._skipButton = new St.Button({style_class: 'notch-text-button notch-timer-secondary', label: 'Skip', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        this._skipButton.connect('clicked', () => this._clock.skipPhase());
        row.add_child(this._resetButton);
        row.add_child(this._startButton);
        row.add_child(this._skipButton);
        return row;
    }

    _sync() {
        const clock = this._clock;
        const wasShowing = [this._presetRow.visible, this._phaseRow.visible, this._track.opacity].join();
        for (const [mode, tab] of this._tabButtons) {
            tab.checked = mode === clock.mode;
            tab.reactive = !clock.isActive || mode === clock.mode;
        }
        this._digits.text = clockTextOf(clock.displayMs);
        this._caption.text = this._captionText();
        const progress = clock.progress;
        this._track.opacity = progress === null ? 0 : 255;
        this._fill.width = Math.round(PROGRESS_WIDTH * (progress ?? 0));

        this._presetRow.visible = clock.mode === 'timer';
        for (const button of this._adjustButtons)
            button.reactive = !clock.isActive;
        for (const [minutes, button] of this._presetButtons)
            button.checked = minutes === clock.timerMinutes;
        this._phaseRow.visible = clock.mode === 'pomodoro';
        for (const [phase, button] of this._phaseButtons) {
            button.checked = phase === clock.phase;
            button.reactive = !clock.isActive;
        }

        this._startLabel.text = clock.isRunning ? 'Pause' : clock.isActive ? 'Resume' : 'Start';
        this._startIcon.icon_name = clock.isRunning ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._resetButton.reactive = clock.isActive;
        this._skipButton.visible = clock.mode === 'pomodoro';
        if ([this._presetRow.visible, this._phaseRow.visible, this._track.opacity].join() !== wasShowing)
            this.emit('layout-changed');
    }

    _captionText() {
        const clock = this._clock;
        if (clock.mode === 'pomodoro')
            return `${clock.phaseTitle}  ·  round ${clock.round} of ${POMODORO_ROUNDS}`;
        if (clock.mode === 'stopwatch')
            return clock.isRunning ? 'Running' : clock.isActive ? 'Paused' : 'Ready';
        return clock.isActive ? `${clock.timerMinutes} min timer` : 'Pick a time';
    }
});
