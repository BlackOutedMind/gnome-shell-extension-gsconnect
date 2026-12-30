// SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect
//
// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';

import * as Utils from '../fixtures/utils.js';
import Config from '../config.js';

const {formatSerial, hasAddress, parseDevices} = await import(
    `file://${Config.PACKAGE_DATADIR}/service/plugins/scrcpy.js`);


/*
 * A stand-in for adb. `devices` and `addresses-<serial>` hold what it answers,
 * and `connectable` holds the line that `adb connect` adds to `devices`.
 */
const ADB = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
echo "$*" >> adb.log
case "$1" in
  devices) printf 'List of devices attached\\n'; cat devices; echo ;;
  connect) cat connectable >> devices 2>/dev/null; echo 'failed to connect' ;;
  -s) cat "addresses-$2" ;;
esac
`;

const SCRCPY = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
for arg in "$@"; do echo "$arg"; done > scrcpy.tmp
mv scrcpy.tmp scrcpy.log
[ -e fail ] && exit 1
exec sleep 30
`;

const ADDRESSES = '1: lo    inet 127.0.0.2/8 scope host lo\n' +
    '30: wlan0    inet 127.0.0.1/24 brd 127.0.0.255 scope global wlan0\n';


describe('The scrcpy plugin', function () {
    let testRig, tmpdir;
    let localPlugin;

    const write = (name, contents) => GLib.file_set_contents(
        GLib.build_filenamev([tmpdir, name]), contents);

    const read = name => {
        const [, bytes] = GLib.file_get_contents(
            GLib.build_filenamev([tmpdir, name]));
        return new TextDecoder().decode(bytes);
    };

    const remove = name => GLib.unlink(GLib.build_filenamev([tmpdir, name]));

    const until = async condition => {
        while (!condition())
            await Promise.idle(GLib.PRIORITY_DEFAULT_IDLE);
    };

    const exists = name => GLib.file_test(
        GLib.build_filenamev([tmpdir, name]), GLib.FileTest.EXISTS);

    beforeAll(async function () {
        await Utils.mockComponents();

        tmpdir = GLib.Dir.make_tmp('gsconnect-scrcpy.XXXXXX');
        write('adb', ADB);
        write('scrcpy', SCRCPY);

        for (const name of ['adb', 'scrcpy'])
            GLib.chmod(GLib.build_filenamev([tmpdir, name]), 0o755);

        Config.ADB_PATH = GLib.build_filenamev([tmpdir, 'adb']);
        Config.SCRCPY_PATH = GLib.build_filenamev([tmpdir, 'scrcpy']);

        testRig = new Utils.TestRig();
        await testRig.prepare({
            localDevice: {
                // An Android device, which offers its files
                incomingCapabilities: ['kdeconnect.sftp.request'],
                outgoingCapabilities: ['kdeconnect.sftp'],
            },
            remoteDevice: {
                incomingCapabilities: ['kdeconnect.sftp'],
                outgoingCapabilities: ['kdeconnect.sftp.request'],
            },
        });
        testRig.setPaired(true);
    });

    afterAll(function () {
        testRig.destroy();

        for (const name of ['adb', 'scrcpy', 'adb.log', 'scrcpy.log', 'devices',
            'connectable', 'addresses-USB1', 'addresses-USB2', 'fail'])
            remove(name);

        GLib.rmdir(tmpdir);
    });

    beforeEach(function () {
        for (const name of ['adb.log', 'scrcpy.log', 'connectable', 'fail'])
            remove(name);

        write('devices', '');

        if (localPlugin) {
            spyOn(localPlugin.device, 'showNotification');
            spyOn(localPlugin.device, 'hideNotification');
        }
    });

    it('understands the output of adb', function () {
        expect(parseDevices('List of devices attached\nUSB1\tdevice\n1.2.3.4:5555\toffline\n\n')).toEqual([
            {serial: 'USB1', state: 'device'},
            {serial: '1.2.3.4:5555', state: 'offline'},
        ]);
        expect(hasAddress(ADDRESSES, '127.0.0.1')).toBeTrue();
        expect(hasAddress(ADDRESSES, '127.0.0.255')).toBeFalse();
        expect(hasAddress(ADDRESSES, '27.0.0.1')).toBeFalse();
        expect(formatSerial('1.2.3.4')).toBe('1.2.3.4:5555');
        expect(formatSerial('fe80::1')).toBe('[fe80::1]:5555');
    });

    it('is only loaded for Android devices', async function () {
        await testRig.loadPlugins();

        localPlugin = testRig.localDevice._plugins.get('scrcpy');

        expect(localPlugin).toBeDefined();
        expect(testRig.remoteDevice._plugins.get('scrcpy')).toBeUndefined();
    });

    it('enables its GActions when connected', async function () {
        await testRig.setConnected(true);

        expect(localPlugin.device.get_action_enabled('mirrorScreen')).toBeTrue();
        expect(localPlugin.host).toBe('127.0.0.1');
    });

    it('picks the device with the right address', async function () {
        write('devices', 'USB1\tdevice\nUSB2\tdevice\n');
        write('addresses-USB1', '30: wlan0    inet 127.0.0.77/24 scope global\n');
        write('addresses-USB2', ADDRESSES);
        localPlugin.settings.set_strv('options', ['--max-size=1600']);

        await localPlugin.mirrorScreen();
        await until(() => exists('scrcpy.log'));

        expect(read('scrcpy.log').trim().split('\n')).toEqual([
            '--serial=USB2',
            `--window-title=${localPlugin.device.name}`,
            '--max-size=1600',
        ]);
        expect(localPlugin.device.showNotification).not.toHaveBeenCalled();
    });

    it('replaces a window that is open', async function () {
        const before = localPlugin._proc;
        expect(before).not.toBeNull();

        write('devices', 'USB2\tdevice\n');
        await localPlugin.mirrorScreen();
        await until(() => !before.get_identifier());
        await until(() => exists('scrcpy.log'));

        expect(localPlugin._proc).not.toBeNull();
        expect(localPlugin._proc).not.toBe(before);
        expect(localPlugin.device.showNotification).not.toHaveBeenCalled();
    });

    it('connects over the network when no device is known', async function () {
        write('connectable', '127.0.0.1:5555\tdevice\n');

        await localPlugin.mirrorScreen();
        await until(() => exists('scrcpy.log'));

        expect(read('adb.log')).toContain('connect 127.0.0.1:5555');
        expect(read('scrcpy.log')).toContain('--serial=127.0.0.1:5555');
    });

    it('explains what is missing', async function () {
        const said = () => localPlugin.device.showNotification.calls
            .mostRecent().args[0].body;

        await localPlugin.mirrorScreen();
        expect(said()).toContain('Turn on USB debugging');

        write('devices', 'USB1\tunauthorized\n');
        await localPlugin.mirrorScreen();
        expect(said()).toContain('Allow USB debugging');

        const path = Config.ADB_PATH;
        Config.ADB_PATH = '/nonexistent/adb';
        await localPlugin.mirrorScreen();
        Config.ADB_PATH = path;
        expect(said()).toContain('Install scrcpy');

        write('devices', 'USB2\tdevice\n');
        write('fail', '');
        await localPlugin.mirrorScreen();
        await until(() => localPlugin.device.showNotification.calls.count() === 4);
        expect(said()).toContain('stopped with an error');
        expect(localPlugin._proc).toBeNull();
    });

    it('disables its GActions when disconnected', async function () {
        await testRig.setConnected(false);

        expect(localPlugin.device.get_action_enabled('mirrorScreen')).toBeFalse();
    });
});
