// SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect
//
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import Plugin from '../plugin.js';


export const Metadata = {
    label: _('Multi Control'),
    description: _('Use the keyboard and mouse of this PC on the paired device with galaxy-control'),
    id: 'org.gnome.Shell.Extensions.GSConnect.Plugin.MultiControl',

    // This plugin only talks to galaxy-control on this PC, so nothing is
    // announced to the device. Only Android offers its files over SFTP.
    incomingCapabilities: [],
    outgoingCapabilities: [],
    isSupported: identity => identity.outgoingCapabilities.includes('kdeconnect.sftp'),

    actions: {
        // The submenu
        multiControl: {
            label: _('Keyboard and Mouse'),
            icon_name: 'input-keyboard-symbolic',

            parameter_type: new GLib.VariantType('s'),
            incoming: [],
            outgoing: [],
        },
        toggleSharing: {
            label: _('Share Keyboard and Mouse'),
            icon_name: 'input-keyboard-symbolic',

            parameter_type: null,
            incoming: [],
            outgoing: [],
        },
        controlDevice: {
            label: _('Control This Device'),
            icon_name: 'input-mouse-symbolic',

            parameter_type: null,
            incoming: [],
            outgoing: [],
        },
        placeDevice: {
            label: _('Place This Device'),
            icon_name: 'video-joined-displays-symbolic',

            parameter_type: new GLib.VariantType('s'),
            incoming: [],
            outgoing: [],
        },
        chooseDevice: {
            label: _('Choose This Device'),
            icon_name: 'smartphone-symbolic',

            parameter_type: new GLib.VariantType('s'),
            incoming: [],
            outgoing: [],
        },
    },
};


const SERVICE_NAME = 'io.github.BlackOutedMind.GalaxyControl';
const SERVICE_PATH = '/io/github/BlackOutedMind/GalaxyControl';

const SIDES = {
    left: _('Left of This PC'),
    right: _('Right of This PC'),
    above: _('Above This PC'),
    below: _('Below This PC'),
};


/**
 * Find the name that galaxy-control has for a device. KDE Connect does not
 * allow some characters in names, so only letters and digits are compared.
 *
 * @param {string[]} names - The names that galaxy-control knows
 * @param {string} name - The name of the device in KDE Connect
 * @returns {string|null} One of {@link names}, or %null if none clearly fits
 */
export function matchName(names, name) {
    const simplify = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const wanted = simplify(name);

    if (wanted === '')
        return null;

    const same = names.filter(n => simplify(n) === wanted);

    if (same.length > 0)
        return same.length === 1 ? same[0] : null;

    // eg. "Galaxy Z Fold7" and "Z Fold7"
    const similar = names.filter(n => {
        const other = simplify(n);
        return other !== '' && (other.includes(wanted) || wanted.includes(other));
    });

    return similar.length === 1 ? similar[0] : null;
}


/**
 * Multi Control Plugin
 * https://github.com/BlackOutedMind/galaxy-control
 *
 * galaxy-control shares the keyboard and mouse with all devices at once, so
 * turning it on or off shows in the menu of every device.
 */
const MultiControlPlugin = GObject.registerClass({
    GTypeName: 'GSConnectMultiControlPlugin',
}, class MultiControlPlugin extends Plugin {

    _init(device) {
        super._init(device, 'multicontrol');

        this._activatable = false;
        this._proxy = null;

        // Whether sharing was started here, so that only one device reports
        // when it fails
        this._started = false;

        this._settingsId = this.settings.connect('changed::device',
            this._update.bind(this));

        this._update();
        this._initProxy();
    }

    /**
     * Whether galaxy-control runs or can be started.
     *
     * @type {boolean}
     */
    get available() {
        return this._proxy !== null &&
            (this._activatable || this._proxy.g_name_owner !== null);
    }

    /**
     * "stopped", "starting" or "running".
     *
     * @type {string}
     */
    get state() {
        return this._getProperty('State', 'stopped');
    }

    /**
     * What galaxy-control knows about this device, or %null.
     *
     * @type {{name: string, side: string, connection: string}|null}
     */
    get target() {
        const devices = this._getProperty('Devices', []);
        const names = devices.map(([name]) => name);
        const chosen = this.settings.get_string('device');
        const name = names.includes(chosen)
            ? chosen
            : matchName(names, this.device.name);
        const found = devices.find(device => device[0] === name);

        if (found === undefined)
            return null;

        return {name: found[0], side: found[1], connection: found[2]};
    }

    _getProperty(name, fallback) {
        const value = this._proxy?.get_cached_property(name);

        return value ? value.deepUnpack() : fallback;
    }

    async _initProxy() {
        try {
            const proxy = new Gio.DBusProxy({
                g_bus_type: Gio.BusType.SESSION,
                g_name: SERVICE_NAME,
                g_object_path: SERVICE_PATH,
                g_interface_name: SERVICE_NAME,
                g_flags: Gio.DBusProxyFlags.DO_NOT_AUTO_START_AT_CONSTRUCTION,
            });
            await proxy.init_async(GLib.PRIORITY_DEFAULT, this.cancellable);

            const reply = await proxy.g_connection.call(
                'org.freedesktop.DBus',
                '/org/freedesktop/DBus',
                'org.freedesktop.DBus',
                'ListActivatableNames',
                null,
                null,
                Gio.DBusCallFlags.NONE,
                -1,
                this.cancellable);

            this._activatable = reply.deepUnpack()[0].includes(SERVICE_NAME);
            this._proxy = proxy;
            this._propertiesId = proxy.connect('g-properties-changed',
                this._onPropertiesChanged.bind(this));
            this._ownerId = proxy.connect('notify::g-name-owner',
                this._update.bind(this));
            this._update();
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                debug(e, this.device.name);
        }
    }

    _onPropertiesChanged(proxy, changed) {
        const error = changed.lookup_value('LastError', null)?.unpack();

        if (error && this._started) {
            this._started = false;
            this._notifyFailure(error);
        }

        this._update();
    }

    _notifyFailure(body) {
        this.device.showNotification({
            id: 'multicontrol',
            title: _('Can’t share the keyboard and mouse'),
            body: body,
            icon: new Gio.ThemedIcon({name: 'dialog-warning-symbolic'}),
        });
    }

    async _call(method, ...args) {
        try {
            await this._proxy.call(
                method,
                new GLib.Variant(`(${'s'.repeat(args.length)})`, args),
                Gio.DBusCallFlags.NONE,
                -1,
                this.cancellable);
            this.device.hideNotification('multicontrol');
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;

            debug(e, this.device.name);
            Gio.DBusError.strip_remote_error(e);
            this._notifyFailure(e.message);
        }
    }

    _buildMenu(target) {
        const menu = new Gio.Menu();
        const append = (label, action) => menu.append(label, `device.${action}`);

        append(this.state === 'stopped'
            ? _('Share Keyboard and Mouse')
            : _('Stop Sharing'), 'toggleSharing');
        append(_('Control This Device'), 'controlDevice');

        if (target !== null) {
            for (const [side, label] of Object.entries(SIDES)) {
                append(side === target.side ? `✓ ${label}` : label,
                    `placeDevice::${side}`);
            }
        } else {
            for (const [name] of this._getProperty('Devices', [])) {
                const item = new Gio.MenuItem();
                // TRANSLATORS: eg. This Is Galaxy Z Fold7
                item.set_label(_('This Is %s').format(name));
                item.set_action_and_target_value('device.chooseDevice',
                    new GLib.Variant('s', name));
                menu.append_item(item);
            }
        }

        return menu;
    }

    /**
     * Show the state of galaxy-control in the menu.
     */
    _update() {
        const usable = this.device.connected && this.available;
        const target = this.target;

        const enable = (name, enabled) => {
            this.device.lookup_action(name).enabled = enabled;
        };
        enable('multiControl', usable);
        enable('toggleSharing', usable);
        enable('placeDevice', usable && target !== null);
        enable('chooseDevice', usable && target === null);

        // The desktop only hands over the mouse at the edges of the screen,
        // unless galaxy-control was told to use nothing but keys
        enable('controlDevice', usable && target !== null &&
            target.connection !== '' && this._getProperty('KeysOnly', false));

        const index = this.device.settings.get_strv('menu-actions')
            .indexOf('multiControl');

        if (index < 0)
            return;

        const item = new Gio.MenuItem();
        item.set_detailed_action('device.multiControl::menu');
        item.set_attribute_value('hidden-when',
            new GLib.Variant('s', 'action-disabled'));
        item.set_icon(new Gio.ThemedIcon({name: 'input-keyboard-symbolic'}));
        item.set_label(_('Keyboard and Mouse'));
        item.set_submenu(this._buildMenu(target));

        this.device.removeMenuAction('device.multiControl');
        this.device.addMenuItem(item, index);
    }

    connected() {
        super.connected();

        this._update();
    }

    /**
     * Placeholder function for the submenu action
     */
    multiControl() {}

    /**
     * Start sharing the keyboard and mouse, or stop it
     */
    async toggleSharing() {
        if (this.state === 'stopped') {
            this._started = true;
            await this._call('Start', '');
        } else {
            this._started = false;
            await this._call('Stop');
        }
    }

    /**
     * Go to this device
     */
    async controlDevice() {
        const target = this.target;

        if (target !== null)
            await this._call('SwitchTo', target.name);
    }

    /**
     * Tell where this device is
     *
     * @param {string} side - "left", "right", "above" or "below"
     */
    async placeDevice(side) {
        const target = this.target;

        if (target !== null)
            await this._call('Place', target.name, side);
    }

    /**
     * Remember which device of galaxy-control this is
     *
     * @param {string} name - The name that galaxy-control has for it
     */
    chooseDevice(name) {
        this.settings.set_string('device', name);
    }

    destroy() {
        this.settings.disconnect(this._settingsId);

        if (this._proxy !== null) {
            this._proxy.disconnect(this._propertiesId);
            this._proxy.disconnect(this._ownerId);
            this._proxy = null;
        }

        super.destroy();
    }
});

export default MultiControlPlugin;
