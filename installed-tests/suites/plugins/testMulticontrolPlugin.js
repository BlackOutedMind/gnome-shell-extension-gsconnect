// SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect
//
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Utils from '../fixtures/utils.js';
import Config from '../config.js';

const {matchName} = await import(
    `file://${Config.PACKAGE_DATADIR}/service/plugins/multicontrol.js`);


const NAME = 'io.github.BlackOutedMind.GalaxyControl';
const PATH = '/io/github/BlackOutedMind/GalaxyControl';
const INTERFACE = `<node><interface name="${NAME}">
  <method name="Start"><arg type="s" direction="in"/></method>
  <method name="Stop"/>
  <method name="SwitchTo"><arg type="s" direction="in"/></method>
  <method name="Place"><arg type="s" direction="in"/><arg type="s" direction="in"/></method>
  <property name="State" type="s" access="read"/>
  <property name="LastError" type="s" access="read"/>
  <property name="KeysOnly" type="b" access="read"/>
  <property name="Devices" type="a(sss)" access="read"/>
</interface></node>`;


/**
 * A stand-in for the background service of galaxy-control.
 */
class GalaxyControl {
    constructor() {
        this.State = 'stopped';
        this.LastError = '';
        this.KeysOnly = false;
        this.Devices = [];
        this.calls = [];

        this._object = Gio.DBusExportedObject.wrapJSObject(INTERFACE, this);
        this._object.export(Gio.DBus.session, PATH);
        this._id = Gio.bus_own_name(Gio.BusType.SESSION, NAME,
            Gio.BusNameOwnerFlags.NONE, null, null, null);
    }

    set(name, type, value) {
        this[name] = value;
        this._object.emit_property_changed(name, new GLib.Variant(type, value));
        this._object.flush();
    }

    Start(mode) {
        this.calls.push(['Start', mode]);
        this.set('State', 's', 'running');
    }

    Stop() {
        this.calls.push(['Stop']);
        this.set('State', 's', 'stopped');
    }

    SwitchTo(name) {
        this.calls.push(['SwitchTo', name]);
        throw new GLib.Error(Gio.DBusError, Gio.DBusError.FAILED, 'it is not ready');
    }

    Place(name, side) {
        this.calls.push(['Place', name, side]);
        this.set('Devices', 'a(sss)', this.Devices.map(
            device => device[0] === name ? [name, side, device[2]] : device));
    }

    destroy() {
        Gio.bus_unown_name(this._id);
        this._object.unexport();
    }
}


describe('The multicontrol plugin', function () {
    let testRig, service;
    let localPlugin, device;

    const until = async condition => {
        while (!condition())
            await Promise.idle(GLib.PRIORITY_DEFAULT_IDLE);
    };

    // The labels in the submenu whose actions can be used
    const labels = () => {
        const index = device.getMenuAction('device.multiControl');
        const menu = device.menu.get_item_link(index, 'submenu');
        const found = [];

        for (let i = 0; i < menu.get_n_items(); i++) {
            const get = name => menu.get_item_attribute_value(i, name, null).unpack();

            if (device.get_action_enabled(get('action').split('.')[1]))
                found.push(get('label'));
        }

        return found;
    };

    beforeAll(async function () {
        await Utils.mockComponents();

        testRig = new Utils.TestRig();
        await testRig.prepare({
            localDevice: {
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
        service?.destroy();
        testRig.destroy();
    });

    beforeEach(function () {
        if (device)
            spyOn(device, 'showNotification');
    });

    it('matches names that KDE Connect changed', function () {
        const names = ['Ana\'s Z Fold7', 'Tab S10 FE', 'Tab S10'];

        expect(matchName(names, 'Anas Z Fold7')).toBe('Ana\'s Z Fold7');
        expect(matchName(names, 'Tab S10')).toBe('Tab S10');
        expect(matchName(names, 'Galaxy Tab')).toBeNull();
        expect(matchName(names, 'Z Fold7')).toBe('Ana\'s Z Fold7');
        expect(matchName(names, 'Tab')).toBeNull();
        expect(matchName(['!'], 'Pixel')).toBeNull();
    });

    it('is only loaded for Android devices', async function () {
        await testRig.loadPlugins();

        device = testRig.localDevice;
        localPlugin = device._plugins.get('multicontrol');

        expect(localPlugin).toBeDefined();
        expect(testRig.remoteDevice._plugins.get('multicontrol')).toBeUndefined();
    });

    it('stays hidden without galaxy-control', async function () {
        await testRig.setConnected(true);
        await until(() => localPlugin._proxy !== null);

        expect(device.get_action_enabled('multiControl')).toBeFalse();
        expect(device.get_action_enabled('toggleSharing')).toBeFalse();
    });

    it('appears when galaxy-control does', async function () {
        service = new GalaxyControl();
        await until(() => device.get_action_enabled('multiControl'));

        expect(labels()).toEqual(['Share Keyboard and Mouse']);
    });

    it('starts sharing', async function () {
        await localPlugin.toggleSharing();
        await until(() => localPlugin.state === 'running');

        expect(service.calls.pop()).toEqual(['Start', '']);
        expect(labels()).toEqual(['Stop Sharing']);
    });

    it('asks which device it is when the names differ', async function () {
        service.set('Devices', 'a(sss)', [['Fold7', '', 'bluetooth'], ['Tab', 'right', '']]);
        await until(() => labels().length > 1);
        expect(labels()).toEqual(['Stop Sharing', 'This Is Fold7', 'This Is Tab']);

        device.activate_action('chooseDevice', new GLib.Variant('s', 'Fold7'));
        expect(labels()).toEqual(['Stop Sharing', 'Left of This PC',
            'Right of This PC', 'Above This PC', 'Below This PC']);
    });

    it('places the device', async function () {
        device.activate_action('placeDevice', new GLib.Variant('s', 'left'));
        await until(() => labels()[1] === '✓ Left of This PC');

        expect(service.calls.pop()).toEqual(['Place', 'Fold7', 'left']);
    });

    it('goes to the device when only keys are used', async function () {
        service.set('KeysOnly', 'b', true);
        await until(() => device.get_action_enabled('controlDevice'));

        await localPlugin.controlDevice();
        expect(service.calls.pop()).toEqual(['SwitchTo', 'Fold7']);
        expect(device.showNotification.calls.mostRecent().args[0].body)
            .toContain('it is not ready');
    });

    it('tells why sharing ended, once', async function () {
        service.set('State', 's', 'stopped');
        service.set('LastError', 's', 'no Bluetooth');
        await until(() => device.showNotification.calls.count() > 0);
        expect(device.showNotification.calls.mostRecent().args[0].body)
            .toBe('no Bluetooth');

        // Someone else started it this time
        service.set('LastError', 's', 'still no Bluetooth');
        await until(() => localPlugin._getProperty('LastError', '').startsWith('still'));
        expect(device.showNotification.calls.count()).toBe(1);
    });

    it('hides when the device or galaxy-control goes away', async function () {
        await testRig.setConnected(false);
        expect(device.get_action_enabled('multiControl')).toBeFalse();

        service.destroy();
        service = null;
        await until(() => localPlugin._proxy.g_name_owner === null);
        expect(localPlugin.available).toBeFalse();
    });
});
