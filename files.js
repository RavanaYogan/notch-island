import Gio from 'gi://Gio';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');

const textDecoder = new TextDecoder();

// Reads off the main loop, so a slow disk never holds up the shell.
export async function readBytes(path, cancellable = null) {
    const [contents] = await Gio.File.new_for_path(path).load_contents_async(cancellable);
    return contents;
}

export async function readText(path, cancellable = null) {
    return textDecoder.decode(await readBytes(path, cancellable));
}

export function isMissingFile(error) {
    return error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ?? false;
}
