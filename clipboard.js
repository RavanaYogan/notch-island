import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {VERTICAL, defaultSeat} from './compat.js';
import {croppedPixbufOf, paintSurface, surfaceFromPixbuf, traceRoundedRectangle} from './drawing.js';
import {readBytes} from './files.js';

Gio._promisify(GdkPixbuf.Pixbuf, 'new_from_stream_at_scale_async', 'new_from_stream_finish');

const MAX_UNPINNED_ITEMS = 20;
const THUMBNAIL_WIDTH = 128;
const THUMBNAIL_HEIGHT = 88;
const THUMBNAIL_RADIUS = 8;
const PREVIEW_LENGTH = 200;
const SECRET_MIME_TYPE = 'x-kde-passwordManagerHint';
const LINK_PATTERN = /^(https?:\/\/|www\.)\S+$/i;
// Terminals paste with Ctrl+Shift+V; everything else with Ctrl+V.
const TERMINAL_PATTERN = /terminal|kgx|ptyxis|console|alacritty|kitty|konsole|tilix|wezterm|foot|xterm/i;
const PASTE_DELAY_MS = 250;
const IMAGE_EXTENSIONS = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp'};
const TABS = [
    {kind: 'text', title: 'Text', emptyText: 'No copied text yet'},
    {kind: 'link', title: 'Links', emptyText: 'No copied links yet'},
    {kind: 'image', title: 'Images', emptyText: 'No copied images yet'},
];

function previewOf(text) {
    return text.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_LENGTH);
}

function iconButtonOf(iconName, accessibleName) {
    return new St.Button({
        style_class: 'notch-clip-action',
        accessible_name: accessibleName,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({icon_name: iconName, icon_size: 14}),
    });
}

function deleteImageFile(path) {
    try {
        Gio.File.new_for_path(path).delete(null);
    } catch (deleteError) {
        if (!deleteError.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            console.warn(`Notch Island: removing clipboard image ${path} failed: ${deleteError.message}`);
    }
}

// The notch's clipboard button: recent copies kept in memory, split into text, link and image tabs.
export const ClipboardHistory = GObject.registerClass(
class ClipboardHistory extends PanelMenu.Button {
    _init() {
        super._init(1.0, 'Clipboard');
        this.add_child(new St.Icon({style_class: 'notch-cc-button-icon', icon_name: 'edit-paste-symbolic', icon_size: 16}));
        this.menu.actor.add_style_class_name('notch-cc-menu');
        this.menu.setSourceAlignment(1.0);
        this._clipboard = St.Clipboard.get_default();
        this._items = [];
        this._readSerial = 0;
        this._activeKind = 'text';
        this._pasteTimeoutId = 0;
        this._virtualKeyboard = null;
        this._cancellable = new Gio.Cancellable();
        this._imageDirectory = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'notch-island-clipboard']);
        GLib.mkdir_with_parents(this._imageDirectory, 0o700);

        const content = new St.BoxLayout({style_class: 'notch-clip', ...VERTICAL});
        this._searchEntry = new St.Entry({
            style_class: 'notch-clip-search',
            hint_text: 'Search copied items',
            can_focus: true,
            x_expand: true,
            primary_icon: new St.Icon({icon_name: 'edit-find-symbolic', icon_size: 14}),
        });
        this._searchEntry.clutter_text.connect('text-changed', () => this._render());
        content.add_child(this._searchEntry);
        content.add_child(this._buildTabs());
        this._listBox = new St.BoxLayout({style_class: 'notch-clip-list', ...VERTICAL});
        content.add_child(new St.ScrollView({
            style_class: 'notch-clip-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            child: this._listBox,
        }));
        this._clearButton = new St.Button({
            style_class: 'notch-text-button',
            label: 'Clear',
            x_align: Clutter.ActorAlign.END,
        });
        this._clearButton.connect('clicked', () => this._clearUnpinned());
        content.add_child(this._clearButton);
        this.menu.box.add_child(content);

        // Each opening starts with an empty search that already has the keyboard, so typing filters at once.
        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (!isOpen)
                return;
            this._searchEntry.text = '';
            this._render();
            // The menu manager takes the keyboard while the menu opens, so the entry asks for it just after.
            global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                if (this.menu.isOpen)
                    this._searchEntry.grab_key_focus();
                return GLib.SOURCE_REMOVE;
            });
        });
        global.display.get_selection().connectObject('owner-changed', (_selection, selectionType) => {
            if (selectionType === Meta.SelectionType.SELECTION_CLIPBOARD)
                this._readClipboard();
        }, this);
    }

    _buildTabs() {
        const tabsBox = new St.BoxLayout({style_class: 'notch-clip-tabs'});
        tabsBox.layout_manager.homogeneous = true;
        this._tabButtons = new Map();
        for (const tab of TABS) {
            const tabButton = new St.Button({style_class: 'notch-clip-tab', label: tab.title, can_focus: true, x_expand: true});
            tabButton.connect('clicked', () => {
                this._activeKind = tab.kind;
                this._render();
            });
            this._tabButtons.set(tab.kind, tabButton);
            tabsBox.add_child(tabButton);
        }
        return tabsBox;
    }

    _readClipboard() {
        const readSerial = ++this._readSerial;
        const mimeTypes = this._clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD);
        // Password managers flag secrets this way; they never enter the history.
        if (mimeTypes.includes(SECRET_MIME_TYPE))
            return;
        const imageMimeType = mimeTypes.includes('image/png')
            ? 'image/png'
            : mimeTypes.find(mimeType => IMAGE_EXTENSIONS[mimeType]);
        if (imageMimeType) {
            this._clipboard.get_content(St.ClipboardType.CLIPBOARD, imageMimeType, (_clipboard, bytes) => {
                if (readSerial === this._readSerial && bytes && bytes.get_size() > 0)
                    this._addImage(bytes, imageMimeType);
            });
            return;
        }
        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clipboard, text) => {
            if (readSerial === this._readSerial && text?.trim())
                this._addText(text);
        });
    }

    _addText(text) {
        const kind = LINK_PATTERN.test(text.trim()) ? 'link' : 'text';
        const existingItem = this._items.find(item => item.kind === kind && item.text === text);
        this._pushItem(existingItem ?? {kind, text, pinned: false});
    }

    _addImage(bytes, mimeType) {
        const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes);
        const existingItem = this._items.find(item => item.checksum === checksum);
        if (existingItem) {
            this._pushItem(existingItem);
            return;
        }
        const path = GLib.build_filenamev([this._imageDirectory, `${checksum}.${IMAGE_EXTENSIONS[mimeType]}`]);
        try {
            GLib.file_set_contents(path, bytes.get_data());
        } catch (writeError) {
            console.warn(`Notch Island: saving clipboard image ${path} failed: ${writeError.message}`);
            return;
        }
        const [, width, height] = GdkPixbuf.Pixbuf.get_file_info(path);
        const item = {kind: 'image', path, mimeType, checksum, width, height, pinned: false, thumbnail: null};
        this._pushItem(item);
        this._loadThumbnail(item, bytes).catch(thumbnailError => {
            if (!thumbnailError.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`Notch Island: making a thumbnail of ${path} failed: ${thumbnailError.message}`);
        });
    }

    // Rows draw a small private thumbnail; a CSS background image would keep the full-size picture cached in the shell forever.
    async _loadThumbnail(item, bytes) {
        const decodeScale = item.width > 0 && item.height > 0
            ? Math.min(Math.max(THUMBNAIL_WIDTH / item.width, THUMBNAIL_HEIGHT / item.height), 1)
            : 0;
        const decodeWidth = decodeScale ? Math.ceil(item.width * decodeScale) : THUMBNAIL_WIDTH * 2;
        const decodeHeight = decodeScale ? Math.ceil(item.height * decodeScale) : THUMBNAIL_HEIGHT * 2;
        const pixbuf = await GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
            Gio.MemoryInputStream.new_from_bytes(bytes), decodeWidth, decodeHeight, decodeScale === 0, this._cancellable);
        if (!this._items.includes(item))
            return;
        item.thumbnail = surfaceFromPixbuf(croppedPixbufOf(pixbuf, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT));
        if (this.menu.isOpen)
            this._render();
    }

    _pushItem(item) {
        this._items = [item, ...this._items.filter(otherItem => otherItem !== item)];
        this._dropOverflow();
        if (this.menu.isOpen)
            this._render();
    }

    _dropOverflow() {
        const unpinnedItems = this._items.filter(item => !item.pinned);
        for (const item of unpinnedItems.slice(MAX_UNPINNED_ITEMS))
            this._removeItem(item);
    }

    _removeItem(item) {
        this._items = this._items.filter(otherItem => otherItem !== item);
        item.thumbnail = null;
        if (item.path)
            deleteImageFile(item.path);
    }

    _clearUnpinned() {
        for (const item of this._items.filter(otherItem => !otherItem.pinned))
            this._removeItem(item);
        this._render();
    }

    async _copy(item) {
        this.menu.close();
        if (item.kind !== 'image') {
            this._clipboard.set_text(St.ClipboardType.CLIPBOARD, item.text);
            return;
        }
        try {
            const contents = await readBytes(item.path, this._cancellable);
            this._clipboard.set_content(St.ClipboardType.CLIPBOARD, item.mimeType, new GLib.Bytes(contents));
        } catch (copyError) {
            if (!this._cancellable.is_cancelled())
                console.warn(`Notch Island: copying clipboard image ${item.path} failed: ${copyError.message}`);
        }
    }

    _matchesSearch(item) {
        const query = this._searchEntry.text.trim().toLowerCase();
        if (!query)
            return true;
        return item.kind === 'image' ? 'image'.includes(query) : item.text.toLowerCase().includes(query);
    }

    _render() {
        const shownItems = this._items.filter(item => this._matchesSearch(item));
        for (const tab of TABS) {
            const count = shownItems.filter(item => item.kind === tab.kind).length;
            const tabButton = this._tabButtons.get(tab.kind);
            tabButton.label = count > 0 ? `${tab.title}  ${count}` : tab.title;
            tabButton.checked = tab.kind === this._activeKind;
        }
        this._clearButton.visible = this._items.some(item => !item.pinned);

        this._listBox.destroy_all_children();
        const tabItems = shownItems.filter(item => item.kind === this._activeKind);
        const orderedItems = [...tabItems.filter(item => item.pinned), ...tabItems.filter(item => !item.pinned)];
        if (orderedItems.length === 0) {
            const query = this._searchEntry.text.trim();
            const emptyText = query ? `Nothing here matches "${query}"` : TABS.find(tab => tab.kind === this._activeKind).emptyText;
            this._listBox.add_child(new St.Label({style_class: 'notch-clip-empty', text: emptyText}));
        }
        for (const item of orderedItems)
            this._listBox.add_child(this._rowOf(item));
    }

    _rowOf(item) {
        const preview = new St.BoxLayout({style_class: 'notch-clip-preview', x_expand: true, x_align: Clutter.ActorAlign.START});
        if (item.kind === 'image') {
            const thumbnail = new St.DrawingArea({style_class: 'notch-clip-thumbnail'});
            thumbnail.connect('repaint', area => this._paintThumbnail(area, item));
            preview.add_child(thumbnail);
        } else if (item.kind === 'link') {
            preview.add_child(new St.Icon({icon_name: 'insert-link-symbolic', icon_size: 14, y_align: Clutter.ActorAlign.CENTER}));
        }
        preview.add_child(new St.Label({
            style_class: 'notch-clip-text',
            text: item.kind !== 'image' ? previewOf(item.text) : item.width > 0 ? `Image  ·  ${item.width} × ${item.height}` : 'Image',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        const copyButton = new St.Button({style_class: 'notch-clip-copy', accessible_name: 'Copy', can_focus: true, x_expand: true, child: preview});
        copyButton.connect('clicked', () => this._copy(item));

        const pinButton = iconButtonOf('view-pin-symbolic', item.pinned ? 'Unpin' : 'Pin');
        pinButton.checked = item.pinned;
        pinButton.connect('clicked', () => {
            item.pinned = !item.pinned;
            this._dropOverflow();
            this._render();
        });
        const deleteButton = iconButtonOf('window-close-symbolic', 'Delete');
        deleteButton.connect('clicked', () => {
            this._removeItem(item);
            this._render();
        });

        const row = new St.BoxLayout({style_class: 'notch-clip-row'});
        row.add_child(copyButton);
        if (item.kind !== 'image') {
            const pasteButton = iconButtonOf('edit-paste-symbolic', 'Paste as plain text');
            pasteButton.connect('clicked', () => this._pastePlainText(item));
            row.add_child(pasteButton);
        }
        row.add_child(pinButton);
        row.add_child(deleteButton);
        return row;
    }

    // Puts only the text on the clipboard, so no formatting comes along, and presses paste in the app that had
    // the keyboard once the menu has closed and handed it back.
    _pastePlainText(item) {
        this.menu.close();
        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, item.text);
        if (this._pasteTimeoutId)
            GLib.source_remove(this._pasteTimeoutId);
        this._pasteTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PASTE_DELAY_MS, () => {
            this._pasteTimeoutId = 0;
            this._pressPasteKeys();
            return GLib.SOURCE_REMOVE;
        });
    }

    _pressPasteKeys() {
        this._virtualKeyboard ??= defaultSeat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const isTerminal = TERMINAL_PATTERN.test(global.display.focus_window?.get_wm_class() ?? '');
        const keys = isTerminal ? [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_v] : [Clutter.KEY_Control_L, Clutter.KEY_v];
        const time = GLib.get_monotonic_time();
        for (const key of keys)
            this._virtualKeyboard.notify_keyval(time, key, Clutter.KeyState.PRESSED);
        for (const key of [...keys].reverse())
            this._virtualKeyboard.notify_keyval(time, key, Clutter.KeyState.RELEASED);
    }

    _paintThumbnail(area, item) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        traceRoundedRectangle(cr, width, height, THUMBNAIL_RADIUS, THUMBNAIL_RADIUS);
        cr.clip();
        if (item.thumbnail) {
            paintSurface(cr, item.thumbnail, width, height);
        } else {
            cr.setSourceRGBA(1, 1, 1, 0.12);
            cr.paint();
        }
        cr.$dispose();
    }

    _onDestroy() {
        this._cancellable.cancel();
        this._readSerial++;
        if (this._pasteTimeoutId)
            GLib.source_remove(this._pasteTimeoutId);
        this._pasteTimeoutId = 0;
        // A virtual input device has no destroy(); disposing it now removes it from the seat instead of waiting for GC.
        this._virtualKeyboard?.run_dispose();
        this._virtualKeyboard = null;
        global.display.get_selection().disconnectObject(this);
        for (const item of this._items)
            this._removeItem(item);
        try {
            Gio.File.new_for_path(this._imageDirectory).delete(null);
        } catch (deleteError) {
            console.warn(`Notch Island: removing ${this._imageDirectory} failed: ${deleteError.message}`);
        }
        super._onDestroy();
    }
});
