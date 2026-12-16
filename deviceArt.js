import Cairo from 'cairo';

// Small three-dimensional drawings of an audio device for the connected pop-up, on a 56 x 50 canvas: a pair of
// white earbuds, silver over-ear headphones, or a graphite portable speaker. Each is lit from the top left.
export const ART_WIDTH = 56;
export const ART_HEIGHT = 50;

const SPEAKER_WORDS = ['speaker', 'soundbar', 'sound bar', 'boombox', 'sonos', 'homepod', 'echo', 'soundlink',
    'soundcore motion', 'jbl flip', 'jbl go', 'jbl clip', 'jbl charge', 'jbl xtreme', 'partybox', 'boom'];
const HEADPHONE_WORDS = ['headphone', 'airpods max', 'over-ear', 'on-ear', 'wh-', 'quietcomfort', 'qc45', 'qc35', 'momentum'];
const EARBUD_WORDS = ['bud', 'pod', 'earbud', 'earphone', 'tws', 'in-ear', 'airdopes', 'freebuds', 'elite'];

// The name decides first, since earbuds often call themselves a headset; then the kind BlueZ gives the device
// through its icon name. Null when it is not an audio device at all.
export function audioKindOf(name, iconName) {
    const text = (name ?? '').toLowerCase();
    const has = words => words.some(word => text.includes(word));
    const icon = iconName ?? '';
    const isAudio = icon.startsWith('audio-') || has(SPEAKER_WORDS) || has(HEADPHONE_WORDS) || has(EARBUD_WORDS);
    if (!isAudio)
        return null;
    if (has(SPEAKER_WORDS))
        return 'speaker';
    if (has(HEADPHONE_WORDS))
        return 'headphones';
    if (has(EARBUD_WORDS))
        return 'earbuds';
    if (icon.startsWith('audio-speakers') || icon.startsWith('audio-card'))
        return 'speaker';
    if (icon.startsWith('audio-headset'))
        return 'earbuds';
    return 'headphones';
}

function rgb(hex, alpha = 1) {
    return [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255).concat(alpha);
}

function stops(gradient, list) {
    for (const [at, hex, alpha] of list)
        gradient.addColorStopRGBA(at, ...rgb(hex, alpha ?? 1));
    return gradient;
}

function roundedRect(cr, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    cr.newSubPath();
    cr.arc(x + width - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + width - r, y + height - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + height - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

// Fills an ellipse in its bounding box; a gradient is given in the box's own 0..1 space.
function ellipse(cr, x, y, width, height, source) {
    cr.save();
    cr.translate(x, y);
    cr.scale(width, height);
    cr.arc(0.5, 0.5, 0.5, 0, 2 * Math.PI);
    cr.setSource(source);
    cr.fill();
    cr.restore();
}

function flat(cr, hex, alpha = 1) {
    cr.setSourceRGBA(...rgb(hex, alpha));
}

// A glossy ball of colour: bright where the light hits, darker towards the far edge.
function glossy(light, mid, dark) {
    return stops(new Cairo.RadialGradient(0.32, 0.28, 0, 0.4, 0.38, 0.75), [[0, light], [0.55, mid], [1, dark]]);
}

function across(x, width, list) {
    return stops(new Cairo.LinearGradient(x, 0, x + width, 0), list);
}

function down(y, height, list) {
    return stops(new Cairo.LinearGradient(0, y, 0, y + height), list);
}

function fillEllipse(cr, x, y, width, height, hex, alpha) {
    cr.save();
    cr.translate(x, y);
    cr.scale(width, height);
    cr.arc(0.5, 0.5, 0.5, 0, 2 * Math.PI);
    flat(cr, hex, alpha);
    cr.fill();
    cr.restore();
}

// A soft dark pool under the drawing, so it seems to float a little above the notch.
function shadow(cr, x, y, width, height) {
    for (let step = 3; step >= 0; step--)
        fillEllipse(cr, x - step, y - step / 2, width + 2 * step, height + step, '#000000', 0.12);
}

function earbud(cr) {
    roundedRect(cr, 15.5, 16, 7.5, 29, 3.75);
    cr.setSource(across(15.5, 7.5, [[0, '#b4b4bb'], [0.42, '#ffffff'], [0.62, '#e6e6ea'], [1, '#9e9ea6']]));
    cr.fill();
    roundedRect(cr, 15.5, 40.5, 7.5, 4.5, 2.25);
    cr.setSource(across(15.5, 7.5, [[0, '#8a8a92'], [0.5, '#d8d8dd'], [1, '#7c7c84']]));
    cr.fill();
    ellipse(cr, 0, 7, 12, 11, glossy('#c8c8cd', '#929299', '#5c5c63'));
    ellipse(cr, 5, 2, 20, 19, glossy('#ffffff', '#e4e4e8', '#a2a2aa'));
    fillEllipse(cr, 15.5, 4, 5.5, 2.2, '#48484e', 0.67);
    fillEllipse(cr, 8.5, 4.5, 6, 3.5, '#ffffff', 0.82);
}

export function paintEarbuds(cr) {
    shadow(cr, 6, 44, 44, 4);
    earbud(cr);
    cr.save();
    cr.translate(ART_WIDTH, 0);
    cr.scale(-1, 1);
    earbud(cr);
    cr.restore();
}

function curve(cr, points, width, source) {
    const [x0, y0, x1, y1, x2, y2, x3, y3] = points;
    cr.newPath();
    cr.moveTo(x0, y0);
    cr.curveTo(x1, y1, x2, y2, x3, y3);
    cr.setLineWidth(width);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setSource(source);
    cr.stroke();
}

export function paintHeadphones(cr) {
    shadow(cr, 4, 45, 48, 4);
    curve(cr, [14, 20, 17, 10, 39, 10, 42, 20], 3, down(10, 10, [[0, '#48484c'], [1, '#1c1c1e']]));
    curve(cr, [9, 31, 9, 4, 47, 4, 47, 31], 5.5, down(4, 27, [[0, '#f4f4f7'], [0.5, '#c4c4ca'], [1, '#8c8c94']]));
    curve(cr, [13, 17, 17, 8, 30, 7, 36, 8.5], 1.2, down(0, 1, [[0, '#ffffff', 0.78], [1, '#ffffff', 0.78]]));
    for (const isLeft of [true, false]) {
        const x = isLeft ? 2.5 : 38.5;
        roundedRect(cr, isLeft ? 15 : 35, 25.5, 6, 21, 3);
        cr.setSource(across(isLeft ? 15 : 35, 6, [[0, '#3c3c40'], [1, '#18181a']]));
        cr.fill();
        roundedRect(cr, x, 24, 15, 24, 7.5);
        cr.setSource(across(x, 15, isLeft
            ? [[0, '#ffffff'], [0.45, '#d2d2d8'], [1, '#86868e']]
            : [[0, '#86868e'], [0.55, '#d2d2d8'], [1, '#ffffff']]));
        cr.fill();
        fillEllipse(cr, x + (isLeft ? 3 : 7), 27, 5, 8, '#ffffff', 0.59);
    }
}

export function paintSpeaker(cr) {
    shadow(cr, 6, 40, 42, 5);
    roundedRect(cr, 3, 14, 44, 26, 13);
    cr.setSource(down(14, 26, [[0, '#6a6a72'], [0.32, '#3a3a40'], [0.7, '#222226'], [1, '#101012']]));
    cr.fillPreserve();
    // The fabric: a fine grid of darker dots inside the body.
    cr.save();
    cr.clip();
    flat(cr, '#000000', 0.27);
    for (let y = 15.2; y < 40; y += 2.4) {
        for (let x = 4.2; x < 47; x += 2.4) {
            cr.newSubPath();
            cr.arc(x, y, 0.55, 0, 2 * Math.PI);
        }
    }
    cr.fill();
    cr.restore();
    cr.newPath();
    roundedRect(cr, 9, 16.5, 30, 2, 1);
    flat(cr, '#ffffff', 0.27);
    cr.fill();
    roundedRect(cr, 16, 25, 9, 4.5, 2.25);
    cr.setSource(down(25, 4.5, [[0, '#ff9a3c'], [1, '#e05a00']]));
    cr.fill();
    // The end cap and its passive radiator, seen a little from the side.
    ellipse(cr, 37, 14, 14, 26, glossy('#5c5c64', '#2a2a2f', '#121214'));
    cr.save();
    cr.translate(37, 14);
    cr.scale(14, 26);
    cr.arc(0.5, 0.5, 0.5, 0, 2 * Math.PI);
    cr.restore();
    cr.setLineWidth(0.8);
    flat(cr, '#787880');
    cr.stroke();
    ellipse(cr, 40.5, 20, 7, 14, glossy('#7a7a82', '#34343a', '#18181b'));
    fillEllipse(cr, 41.5, 21.5, 2.5, 4, '#ffffff', 0.67);
}

export function paintDevice(cr, kind) {
    if (kind === 'speaker')
        paintSpeaker(cr);
    else if (kind === 'earbuds')
        paintEarbuds(cr);
    else
        paintHeadphones(cr);
}
