import Cairo from 'cairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const TEMPORARY_PNG_PATH = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'notch-island-image.png']);

// Images drawn this way are owned by the widget and freed with it; CSS background images stay cached by the shell forever.
export function surfaceFromPixbuf(pixbuf) {
    // GJS cairo can only build an image surface from a PNG, so the pixbuf passes through a short-lived file.
    try {
        pixbuf.savev(TEMPORARY_PNG_PATH, 'png', [], []);
        return Cairo.ImageSurface.createFromPNG(TEMPORARY_PNG_PATH);
    } finally {
        try {
            Gio.File.new_for_path(TEMPORARY_PNG_PATH).delete(null);
        } catch (deleteError) {
            if (!deleteError.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                console.warn(`Notch Island: removing ${TEMPORARY_PNG_PATH} failed: ${deleteError.message}`);
        }
    }
}

// Crops the middle of the image to the target shape, then scales it to the target size.
export function croppedPixbufOf(pixbuf, width, height) {
    const scale = Math.max(width / pixbuf.width, height / pixbuf.height);
    const cropWidth = Math.min(pixbuf.width, Math.round(width / scale));
    const cropHeight = Math.min(pixbuf.height, Math.round(height / scale));
    return pixbuf
        .new_subpixbuf(Math.floor((pixbuf.width - cropWidth) / 2), Math.floor((pixbuf.height - cropHeight) / 2), cropWidth, cropHeight)
        .scale_simple(width, height, GdkPixbuf.InterpType.BILINEAR);
}

export function traceRoundedRectangle(cr, width, height, topRadius, bottomRadius) {
    cr.newPath();
    cr.arc(topRadius, topRadius, topRadius, Math.PI, 1.5 * Math.PI);
    cr.arc(width - topRadius, topRadius, topRadius, 1.5 * Math.PI, 2 * Math.PI);
    cr.arc(width - bottomRadius, height - bottomRadius, bottomRadius, 0, 0.5 * Math.PI);
    cr.arc(bottomRadius, height - bottomRadius, bottomRadius, 0.5 * Math.PI, Math.PI);
    cr.closePath();
}

// Stretches the surface over the area, smoothly and without darkened edges.
export function paintSurface(cr, surface, width, height) {
    cr.save();
    cr.scale(width / surface.getWidth(), height / surface.getHeight());
    cr.setSourceSurface(surface, 0, 0);
    const pattern = cr.getSource();
    pattern.setFilter(Cairo.Filter.GOOD);
    pattern.setExtend(Cairo.Extend.PAD);
    cr.paint();
    cr.restore();
}
