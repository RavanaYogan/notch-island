import Cairo from 'cairo';

export const PROGRESS_LOOKS = [
    ['wave', 'Wave'],
    ['pixels', 'Pixels'],
    ['comet', 'Comet'],
    ['shape', 'Song shape'],
    ['simple', 'Simple'],
    ['hearts', 'Hearts'],
];

const HEAD_SIZE = 10;
const REST_ALPHA = 0.27;

// A smooth, repeatable waveform for a song: random levels from its title, averaged with their neighbours.
const shapeCache = new Map();

function shapeOf(seed, count) {
    const key = `${seed}:${count}`;
    if (shapeCache.has(key))
        return shapeCache.get(key);
    let hash = 17;
    for (const character of seed)
        hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
    let state = hash >>> 0;
    const next = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
    };
    const raw = Array.from({length: count}, () => 0.25 + next() * 0.75);
    const smooth = raw.map((level, index) => (raw[Math.max(0, index - 1)] + 2 * level + raw[Math.min(count - 1, index + 1)]) / 4);
    if (shapeCache.size > 8)
        shapeCache.clear();
    shapeCache.set(key, smooth);
    return smooth;
}

function roundedRectangle(cr, x, y, width, height, radius) {
    const corner = Math.min(radius, width / 2, height / 2);
    cr.newSubPath();
    cr.arc(x + width - corner, y + corner, corner, -Math.PI / 2, 0);
    cr.arc(x + width - corner, y + height - corner, corner, 0, Math.PI / 2);
    cr.arc(x + corner, y + height - corner, corner, Math.PI / 2, Math.PI);
    cr.arc(x + corner, y + corner, corner, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

function drawHeart(cr, x, y, size) {
    cr.save();
    cr.translate(x - size / 2, y - size / 2);
    cr.scale(size, size);
    cr.newPath();
    cr.moveTo(0.5, 0.92);
    cr.curveTo(0.12, 0.66, 0, 0.44, 0.06, 0.27);
    cr.curveTo(0.13, 0.08, 0.4, 0.04, 0.5, 0.26);
    cr.curveTo(0.6, 0.04, 0.87, 0.08, 0.94, 0.27);
    cr.curveTo(1, 0.44, 0.88, 0.66, 0.5, 0.92);
    cr.closePath();
    cr.restore();
    cr.fill();
}

// Draws the track's progress in one of the looks, as on the Windows version:
// - wave: the played part is a gently moving wave, what remains a straight line, and the play head an upright bar
// - pixels: a row of small squares, lit in the tint up to the play head
// - comet: a tail that brightens toward a glowing head, with sparks trailing behind it while music plays
// - shape: the song drawn as a waveform of bars, played bars in the tint
// - simple: a plain filled line with a round head
// - hearts: little hearts along the played part and a beating heart for the head
// While music plays the looks move (`phase` in seconds); paused, they rest.
export function paintProgressLook(cr, width, height, {look, fraction, tint, phase, isPlaying, hasPlayer, seed}) {
    const start = HEAD_SIZE / 2;
    const end = width - HEAD_SIZE / 2;
    if (end <= start)
        return;
    const middle = height / 2;
    const head = hasPlayer ? start + fraction * (end - start) : start;
    const [red, green, blue] = tint;
    const span = {start, end, head, middle, red, green, blue, phase, isPlaying, hasPlayer, height};
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    switch (look) {
    case 'pixels': drawPixels(cr, span); break;
    case 'comet': drawComet(cr, span); break;
    case 'shape': drawShape(cr, span, seed); break;
    case 'simple': drawSimple(cr, span); break;
    case 'hearts': drawHearts(cr, span); break;
    default: drawWave(cr, span); break;
    }
}

function tintOf(cr, span, alpha = 1) {
    cr.setSourceRGBA(span.red, span.green, span.blue, alpha);
}

function rest(cr, span, from, thickness) {
    if (span.end + thickness / 2 <= from)
        return;
    cr.setSourceRGBA(1, 1, 1, REST_ALPHA);
    roundedRectangle(cr, from, span.middle - thickness / 2, span.end + thickness / 2 - from, thickness, thickness / 2);
    cr.fill();
}

function roundHead(cr, span, size, glow) {
    if (!span.hasPlayer)
        return;
    const pulse = span.isPlaying ? 1 + 0.08 * Math.sin(span.phase * 2 * Math.PI * 1.2) : 1;
    const radius = size / 2 * pulse;
    if (glow) {
        tintOf(cr, span, 0.24);
        cr.arc(span.head, span.middle, radius + 3, 0, 2 * Math.PI);
        cr.fill();
    }
    cr.setSourceRGBA(1, 1, 1, 1);
    cr.arc(span.head, span.middle, radius, 0, 2 * Math.PI);
    cr.fill();
}

function drawWave(cr, span) {
    rest(cr, span, span.hasPlayer ? span.head : span.start - 1.5, 3);
    if (span.hasPlayer && span.head > span.start + 2) {
        // The wave settles flat when paused and swells back when music plays.
        const amplitude = span.isPlaying ? 3.2 : 1.2;
        tintOf(cr, span);
        cr.setLineWidth(2.6);
        let isFirst = true;
        for (let x = span.start; x <= span.head; x += 1) {
            const taper = Math.min(1, Math.min(x - span.start, span.head - x) / 8);
            const y = span.middle + amplitude * taper * Math.sin(2 * Math.PI * ((x - span.start) / 16 - span.phase * 0.9));
            if (isFirst)
                cr.moveTo(x, y);
            else
                cr.lineTo(x, y);
            isFirst = false;
        }
        cr.stroke();
    }
    if (span.hasPlayer) {
        cr.setSourceRGBA(1, 1, 1, 1);
        roundedRectangle(cr, span.head - 2, span.middle - 7, 4, 14, 2);
        cr.fill();
    }
}

function drawPixels(cr, span) {
    const size = 4;
    const gap = 2;
    const shine = span.isPlaying ? span.phase * 30 : 0;
    for (let x = span.start - size / 2; x + size <= span.end + size / 2; x += size + gap) {
        const isPlayed = span.hasPlayer && x + size / 2 <= span.head;
        if (isPlayed) {
            // A brighter band sweeps along the played squares.
            const wave = span.isPlaying ? 0.5 + 0.5 * Math.sin((x - shine) / 18) : 0.7;
            tintOf(cr, span, 0.55 + 0.45 * wave);
        } else {
            cr.setSourceRGBA(1, 1, 1, REST_ALPHA);
        }
        roundedRectangle(cr, x, span.middle - size / 2, size, size, 1);
        cr.fill();
    }
    if (span.hasPlayer) {
        cr.setSourceRGBA(1, 1, 1, 1);
        roundedRectangle(cr, span.head - 3.5, span.middle - 3.5, 7, 7, 1.5);
        cr.fill();
    }
}

function drawComet(cr, span) {
    rest(cr, span, span.start - 1, 2);
    if (!span.hasPlayer)
        return;
    if (span.head - span.start > 1) {
        // A tail that widens and brightens toward the head.
        const gradient = new Cairo.LinearGradient(Math.max(span.start, span.head - 140), 0, span.head, 0);
        gradient.addColorStopRGBA(0, span.red, span.green, span.blue, 0);
        gradient.addColorStopRGBA(1, span.red, span.green, span.blue, 1);
        cr.setSource(gradient);
        cr.moveTo(span.start, span.middle);
        cr.lineTo(span.head, span.middle - 3);
        cr.lineTo(span.head, span.middle + 3);
        cr.closePath();
        cr.fill();
    }
    if (span.isPlaying) {
        // Sparks drift back from the head and fade.
        for (let index = 0; index < 6; index++) {
            const age = (span.phase * 0.9 + index / 6) % 1;
            const x = span.head - age * 46;
            if (x < span.start)
                continue;
            tintOf(cr, span, 1 - age);
            cr.arc(x, span.middle + Math.sin(index * 2.3 + span.phase * 3) * 4 * age, 1.3, 0, 2 * Math.PI);
            cr.fill();
        }
    }
    tintOf(cr, span, 0.2);
    cr.arc(span.head, span.middle, 9, 0, 2 * Math.PI);
    cr.fill();
    tintOf(cr, span, 0.43);
    cr.arc(span.head, span.middle, 6.5, 0, 2 * Math.PI);
    cr.fill();
    roundHead(cr, span, 8, false);
}

function drawShape(cr, span, seed) {
    const step = 4;
    const barWidth = 2.4;
    const count = Math.max(1, Math.floor((span.end - span.start) / step) + 1);
    const levels = shapeOf(seed, count);
    const maxHeight = Math.max(4, span.height - 2);
    for (let index = 0; index < count; index++) {
        const x = span.start + index * step;
        const isPlayed = span.hasPlayer && x <= span.head;
        let level = levels[index];
        // Bars just behind the head breathe while music plays.
        if (isPlayed && span.isPlaying && span.head - x < 24)
            level = Math.min(1, level * (0.85 + 0.25 * Math.sin(span.phase * 8 + index)));
        const barHeight = Math.max(barWidth, level * maxHeight);
        if (isPlayed)
            tintOf(cr, span);
        else
            cr.setSourceRGBA(1, 1, 1, REST_ALPHA);
        roundedRectangle(cr, x - barWidth / 2, span.middle - barHeight / 2, barWidth, barHeight, barWidth / 2);
        cr.fill();
    }
    if (span.hasPlayer) {
        cr.setSourceRGBA(1, 1, 1, 1);
        roundedRectangle(cr, span.head - 1, span.middle - maxHeight / 2, 2, maxHeight, 1);
        cr.fill();
    }
}

function drawSimple(cr, span) {
    const thickness = 4;
    rest(cr, span, span.start - thickness / 2, thickness);
    if (span.hasPlayer && span.head > span.start) {
        tintOf(cr, span);
        roundedRectangle(cr, span.start - thickness / 2, span.middle - thickness / 2, span.head - span.start + thickness, thickness, thickness / 2);
        cr.fill();
    }
    if (span.hasPlayer) {
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.arc(span.head, span.middle, 4.5, 0, 2 * Math.PI);
        cr.fill();
    }
}

function drawHearts(cr, span) {
    rest(cr, span, span.hasPlayer ? span.head : span.start - 1, 2);
    if (!span.hasPlayer)
        return;
    const step = 11;
    const size = 6;
    const flow = span.isPlaying ? span.phase * 10 % step : 0;
    for (let x = span.start + flow; x < span.head - 7; x += step) {
        const wave = span.isPlaying ? 0.5 + 0.5 * Math.sin((x - span.start) / 30 - span.phase * 2) : 0.6;
        const edge = Math.min(Math.max((x - span.start) / step, 0), 1);
        tintOf(cr, span, (0.5 + 0.5 * wave) * edge);
        drawHeart(cr, x, span.middle, size * (0.85 + 0.25 * wave));
    }
    // The head beats, a quick double pulse.
    let beat = 0;
    if (span.isPlaying) {
        const t = span.phase % 1;
        if (t < 0.12)
            beat = Math.sin(t / 0.12 * Math.PI);
        else if (t > 0.2 && t < 0.32)
            beat = 0.6 * Math.sin((t - 0.2) / 0.12 * Math.PI);
    }
    tintOf(cr, span, 0.27);
    drawHeart(cr, span.head, span.middle, 15 + 2 * beat);
    cr.setSourceRGBA(1, 1, 1, 1);
    drawHeart(cr, span.head, span.middle, 11 + 2 * beat);
}
