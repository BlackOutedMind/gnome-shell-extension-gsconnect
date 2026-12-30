// SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect
//
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import Config from '../../config.js';
import Plugin from '../plugin.js';


export const Metadata = {
    label: _('Screen Mirroring'),
    description: _('Show and control the screen of the paired device with scrcpy'),
    id: 'org.gnome.Shell.Extensions.GSConnect.Plugin.Scrcpy',

    // This plugin talks to the device with adb instead of KDE Connect packets,
    // so nothing is announced to it. Only Android offers its files over SFTP.
    incomingCapabilities: [],
    outgoingCapabilities: [],
    isSupported: identity => identity.outgoingCapabilities.includes('kdeconnect.sftp'),

    actions: {
        mirrorScreen: {
            label: _('Mirror Screen'),
            icon_name: 'video-display-symbolic',

            parameter_type: null,
            incoming: [],
            outgoing: [],
        },
    },
};


/** The port of `adb tcpip`, unless someone chose another. */
const ADB_PORT = 5555;

/** The exit status of scrcpy when the device went away while mirroring. */
const EXIT_DISCONNECTED = 2;


/**
 * Parse the output of `adb devices`.
 *
 * @param {string} output - The output
 * @returns {{serial: string, state: string}[]} The devices known to adb
 */
export function parseDevices(output) {
    return output.split('\n')
        .map(line => line.match(/^(\S.*?)\t(.+)$/))
        .filter(match => match !== null)
        .map(([, serial, state]) => ({serial, state: state.trim()}));
}


/**
 * Check whether the output of `ip -o addr show` lists an address.
 *
 * @param {string} output - The output
 * @param {string} host - An IPv4 or IPv6 address
 * @returns {boolean} %true if the address is listed
 */
export function hasAddress(output, host) {
    return Array.from(output.matchAll(/\binet6? ([^\s/]+)/g))
        .some(([, address]) => address === host);
}


/**
 * Format the address that adb connects to.
 *
 * @param {string} host - An IPv4 or IPv6 address
 * @returns {string} The host and port
 */
export function formatSerial(host) {
    return host.includes(':') ? `[${host}]:${ADB_PORT}` : `${host}:${ADB_PORT}`;
}


/**
 * Scrcpy Plugin
 * https://github.com/Genymobile/scrcpy
 */
const ScrcpyPlugin = GObject.registerClass({
    GTypeName: 'GSConnectScrcpyPlugin',
}, class ScrcpyPlugin extends Plugin {

    _init(device) {
        super._init(device, 'scrcpy');

        this._proc = null;
        this._starting = false;
    }

    /**
     * The IP address of the device, or %null when it is connected otherwise.
     *
     * @type {string|null}
     */
    get host() {
        const host = this.device.channel?.host;

        // An IPv6 address may name the interface of this computer
        return host ? host.split('%')[0] : null;
    }

    /**
     * Run adb and return its output.
     *
     * @param {string[]} args - The arguments
     * @returns {Promise<string>} The standard output
     */
    async _adb(...args) {
        const proc = Gio.Subprocess.new(
            [Config.ADB_PATH, ...args],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
        );

        try {
            const [stdout] = await proc.communicate_utf8_async(null,
                this.cancellable);
            return stdout;
        } catch (e) {
            proc.force_exit();
            throw e;
        }
    }

    /**
     * Find this device among those that adb knows, by its IP address. This
     * works for USB and for wireless debugging alike, and never picks
     * another phone.
     *
     * @param {string} host - The IP address of the device
     * @returns {Promise<{serial: string|null, unauthorized: boolean}>} The
     *   serial for adb, and whether some device still has to allow debugging
     */
    async _findSerial(host) {
        const devices = parseDevices(await this._adb('devices'));
        const unauthorized = devices.some(d => d.state === 'unauthorized');

        for (const {serial, state} of devices) {
            if (state !== 'device')
                continue;

            if (serial === formatSerial(host))
                return {serial, unauthorized};

            const addresses = await this._adb('-s', serial, 'shell',
                'ip', '-o', 'addr', 'show');

            if (hasAddress(addresses, host))
                return {serial, unauthorized};
        }

        return {serial: null, unauthorized};
    }

    /**
     * Tell why the screen can not be shown.
     *
     * @param {string} body - The explanation
     */
    _notifyFailure(body) {
        this.device.showNotification({
            id: 'scrcpy',
            // TRANSLATORS: eg. Can't mirror Google Pixel
            title: _('Can’t mirror %s').format(this.device.name),
            body: body,
            icon: new Gio.ThemedIcon({name: 'dialog-warning-symbolic'}),
        });
    }

    async _waitForExit(proc) {
        try {
            await proc.wait_check_async(null);
        } catch (e) {
            debug(e, this.device.name);

            // Closed by us, or replaced by a new window
            if (this._proc !== proc)
                return;

            if (proc.get_if_exited() &&
                proc.get_exit_status() !== EXIT_DISCONNECTED) {
                this._notifyFailure(
                    _('scrcpy stopped with an error. The system log has the details.'));
            }
        } finally {
            if (this._proc === proc)
                this._proc = null;
        }
    }

    _close() {
        const proc = this._proc;
        this._proc = null;

        if (proc !== null)
            proc.force_exit();
    }

    /**
     * Show the screen of the device in a window. A window that is already open
     * is replaced, because there is no way to bring it to the front.
     */
    async mirrorScreen() {
        if (this._starting)
            return;

        this._starting = true;

        try {
            const host = this.host;

            if (host === null) {
                this._notifyFailure(
                    _('Connect the device over the network instead of Bluetooth.'));
                return;
            }

            let found = await this._findSerial(host);

            if (found.serial === null) {
                // This also succeeds when it could not connect, so look again
                await this._adb('connect', formatSerial(host));
                found = await this._findSerial(host);
            }

            if (found.serial === null) {
                this._notifyFailure(found.unauthorized
                    ? _('Allow USB debugging on the device, then try again.')
                    : _('Turn on USB debugging in the developer options of the device and connect it with a cable, then try again.'));
                return;
            }

            this._close();
            this._proc = this.device.launchProcess([
                Config.SCRCPY_PATH,
                `--serial=${found.serial}`,
                `--window-title=${this.device.name}`,
                ...this.settings.get_strv('options'),
            ]);
            this._waitForExit(this._proc);
            this.device.hideNotification('scrcpy');
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;

            debug(e, this.device.name);
            this._notifyFailure(
                e.matches?.(GLib.SpawnError, GLib.SpawnError.NOENT)
                    ? _('Install scrcpy and adb, then try again.')
                    : e.message);
        } finally {
            this._starting = false;
        }
    }

    destroy() {
        this._close();

        super.destroy();
    }
});

export default ScrcpyPlugin;
