import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {VERTICAL} from './compat.js';

const URI_LIST_TYPE = 'text/uri-list';
const FALLBACK_FILE_ICON = 'text-x-generic-symbolic';

function actionButtonOf(iconName, accessibleName) {
    return new St.Button({
        style_class: 'notch-clip-action',
        accessible_name: accessibleName,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, icon_size: 14}),
    });
}

function urisOf(uriListText) {
    return uriListText.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

function fileInfoOf(file) {
    try {
        return file.query_info('standard::display-name,standard::symbolic-icon,standard::size,standard::type', Gio.FileQueryInfoFlags.NONE, null);
    } catch (infoError) {
        console.warn(`Notch Island: reading ${file.get_uri()} for the shelf failed: ${infoError.message}`);
        return null;
    }
}

function sizeTextOf(info) {
    if (info.get_file_type() === Gio.FileType.DIRECTORY)
        return 'Folder';
    return GLib.format_size(info.get_size());
}

// Reads the files of the drag in progress. Mutter keeps them as the drag-and-drop selection only while the drag
// lasts, so they are read as soon as the drag reaches the notch.
export function readDraggedUris(cancellable) {
    const selection = global.display.get_selection();
    if (!selection.get_mimetypes(Meta.SelectionType.SELECTION_DND).includes(URI_LIST_TYPE))
        return Promise.resolve([]);
    const stream = Gio.MemoryOutputStream.new_resizable();
    return new Promise((resolve, reject) => {
        selection.transfer_async(Meta.SelectionType.SELECTION_DND, URI_LIST_TYPE, -1, stream, cancellable, (_selection, result) => {
            try {
                selection.transfer_finish(result);
                stream.close(null);
                resolve(urisOf(new TextDecoder().decode(stream.steal_as_bytes().get_data())));
            } catch (transferError) {
                reject(transferError);
            }
        });
    });
}

// The file shelf in the open notch: files dropped on the notch wait here to be copied, opened or shown in their
// folder. Only the paths are kept; the files themselves never move.
export const FileShelf = GObject.registerClass({
    Signals: {'layout-changed': {}, 'items-changed': {}, 'copied': {param_types: [GObject.TYPE_INT]}},
}, class FileShelf extends St.BoxLayout {
    _init() {
        super._init({style_class: 'notch-shelf', ...VERTICAL, x_expand: true});
        this._items = [];
        this._clipboard = St.Clipboard.get_default();

        const header = new St.BoxLayout({style_class: 'notch-shelf-header'});
        this._title = new St.Label({style_class: 'notch-section-title', text: 'SHELF', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._copyAllButton = new St.Button({style_class: 'notch-text-button', label: 'Copy all', y_align: Clutter.ActorAlign.CENTER});
        this._copyAllButton.connect('clicked', () => this._copyFiles(this._items));
        this._clearButton = new St.Button({style_class: 'notch-text-button', label: 'Clear', y_align: Clutter.ActorAlign.CENTER});
        this._clearButton.connect('clicked', () => this._setItems([]));
        header.add_child(this._title);
        header.add_child(this._copyAllButton);
        header.add_child(this._clearButton);
        this.add_child(header);

        this._listBox = new St.BoxLayout({style_class: 'notch-shelf-list', ...VERTICAL});
        this._scroll = new St.ScrollView({
            style_class: 'notch-shelf-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            child: this._listBox,
        });
        this.add_child(this._scroll);

        const dropContent = new St.BoxLayout({...VERTICAL, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        dropContent.add_child(new St.Icon({style_class: 'notch-shelf-drop-icon', icon_name: 'folder-download-symbolic', x_align: Clutter.ActorAlign.CENTER}));
        this._dropLabel = new St.Label({style_class: 'notch-shelf-drop-label', x_align: Clutter.ActorAlign.CENTER});
        dropContent.add_child(this._dropLabel);
        this._dropZone = new St.Bin({style_class: 'notch-shelf-drop', x_expand: true, child: dropContent});
        this.add_child(this._dropZone);
        this._render();
    }

    get count() {
        return this._items.length;
    }

    // While files are dragged over the notch the drop zone shows and lights up.
    setDropActive(isActive) {
        const wasShowing = this._dropZone.visible;
        this._dropZone.visible = isActive || this._items.length === 0;
        if (isActive)
            this._dropZone.add_style_pseudo_class('drop');
        else
            this._dropZone.remove_style_pseudo_class('drop');
        this._dropLabel.text = isActive ? 'Drop to keep these files here' : 'Drag files onto the notch to keep them here';
        if (wasShowing !== this._dropZone.visible)
            this.emit('layout-changed');
    }

    addUris(uris) {
        const known = new Set(this._items.map(item => item.file.get_uri()));
        const added = [];
        for (const uri of uris) {
            if (known.has(uri))
                continue;
            known.add(uri);
            const file = Gio.File.new_for_uri(uri);
            const info = fileInfoOf(file);
            if (info)
                added.push({file, name: info.get_display_name(), gicon: info.get_symbolic_icon(), detail: sizeTextOf(info)});
        }
        if (added.length > 0)
            this._setItems([...added, ...this._items]);
        return added.length;
    }

    _setItems(items) {
        this._items = items;
        this._render();
        this.emit('items-changed');
    }

    _render() {
        this._listBox.destroy_all_children();
        for (const item of this._items)
            this._listBox.add_child(this._rowOf(item));
        const hasItems = this._items.length > 0;
        this._scroll.visible = hasItems;
        this._copyAllButton.visible = this._items.length > 1;
        this._clearButton.visible = hasItems;
        this._title.text = hasItems ? `SHELF  ·  ${this._items.length}` : 'SHELF';
        this.setDropActive(this._dropZone.has_style_pseudo_class('drop'));
        this.emit('layout-changed');
    }

    _rowOf(item) {
        const content = new St.BoxLayout({style_class: 'notch-clip-preview', x_expand: true});
        content.add_child(new St.Icon({gicon: item.gicon ?? Gio.ThemedIcon.new(FALLBACK_FILE_ICON), icon_size: 20, y_align: Clutter.ActorAlign.CENTER}));
        const texts = new St.BoxLayout({...VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        texts.add_child(new St.Label({style_class: 'notch-clip-text', text: item.name}));
        texts.add_child(new St.Label({style_class: 'notch-shelf-detail', text: item.detail}));
        content.add_child(texts);
        const openButton = new St.Button({style_class: 'notch-clip-copy', accessible_name: `Open ${item.name}`, can_focus: true, x_expand: true, child: content});
        openButton.connect('clicked', () => this._open(item.file.get_uri()));

        const copyButton = actionButtonOf('edit-copy-symbolic', 'Copy, then paste it into a folder or an app');
        copyButton.connect('clicked', () => this._copyFiles([item]));
        const folderButton = actionButtonOf('folder-open-symbolic', 'Show in folder');
        folderButton.connect('clicked', () => this._open(item.file.get_parent()?.get_uri()));
        const removeButton = actionButtonOf('window-close-symbolic', 'Remove from shelf');
        removeButton.connect('clicked', () => this._setItems(this._items.filter(otherItem => otherItem !== item)));

        const row = new St.BoxLayout({style_class: 'notch-clip-row notch-shelf-row'});
        row.add_child(openButton);
        row.add_child(copyButton);
        row.add_child(folderButton);
        row.add_child(removeButton);
        return row;
    }

    // Files on the clipboard as a URI list paste into Files, chats, mail and upload fields.
    _copyFiles(items) {
        const uriList = items.map(item => item.file.get_uri()).join('\r\n');
        this._clipboard.set_content(St.ClipboardType.CLIPBOARD, URI_LIST_TYPE, new GLib.Bytes(new TextEncoder().encode(`${uriList}\r\n`)));
        this.emit('copied', items.length);
    }

    _open(uri) {
        if (!uri)
            return;
        try {
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        } catch (openError) {
            console.warn(`Notch Island: opening ${uri} failed: ${openError.message}`);
        }
    }
});
