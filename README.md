<!--
SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect

SPDX-License-Identifier: GPL-2.0-or-later
-->

# GSConnect

[<img src="https://raw.githubusercontent.com/andyholmes/gnome-shell-extensions-badge/master/get-it-on-ego.svg?sanitize=true" alt="Get it on GNOME Extensions" height="100" align="middle">][ego] [<img alt="Available in the Chrome Web Store" src="https://raw.githubusercontent.com/GSConnect/gnome-shell-extension-gsconnect/main/data/images/chrome-badge.png" align="middle" hspace="12"/>][chrome] [<img src="https://raw.githubusercontent.com/GSConnect/gnome-shell-extension-gsconnect/main/data/images/firefox-badge.png" alt="Get the Add-On" align="middle">][firefox]

## Overview

[GSConnect][ego] is a complete implementation of [KDE Connect][kdeconnect]
especially for GNOME Shell with Nautilus, [Chrome][chrome] and
[Firefox][firefox] integration. The KDE Connect team has applications for Linux,
BSD, Android, Sailfish, iOS, macOS and Windows.

With GSConnect you can securely connect to mobile devices and other desktops to:

* Share files, links and text
* Send and receive messages
* Sync clipboard content
* Sync contacts
* Sync notifications
* Control media players
* Control system volume
* Execute predefined commands
* And more…

Please see the **[Wiki][wiki]** for more information about
**[Features][features]** and **[Help][help]**.

## Installing This Fork on Arch Linux

```sh
git clone -b multi-control https://github.com/BlackOutedMind/gnome-shell-extension-gsconnect
cd gnome-shell-extension-gsconnect/packaging/arch
makepkg -si
```

It replaces the package of the official GSConnect and keeps your paired devices.
If you installed GSConnect from extensions.gnome.org, that copy would be used
instead, so remove it. Then sign out and in again.

```sh
gnome-extensions uninstall gsconnect@andyholmes.github.io
```

## Screen Mirroring

This fork adds *Mirror Screen* to the menu of Android devices. It opens the
screen in a window with [scrcpy][scrcpy], which has to be installed together
with `adb`.

Pairing in KDE Connect is not enough for this. Turn on *USB debugging* in the
developer options of the device, connect it with a cable once, and accept the
question on its screen. To do without the cable, either

* pair the computer under *Wireless debugging* in the developer options, with
  `adb pair`, or
* run `adb tcpip 5555` while the cable is connected. This lasts until the device
  restarts.

The device is recognized by its IP address, so it has to be connected to
GSConnect over the network rather than Bluetooth. Options for scrcpy can be set
for each device:

```sh
dconf write /org/gnome/shell/extensions/gsconnect/device/DEVICE_ID/plugin/scrcpy/options "['--max-size=1600']"
```

`dconf list /org/gnome/shell/extensions/gsconnect/device/` lists the IDs.

On NixOS, this overlay replaces the official GSConnect with this branch and
brings scrcpy and `adb` along:

```nix
nixpkgs.overlays = [
  (final: prev: {
    gnomeExtensions = prev.gnomeExtensions // {
      gsconnect = prev.gnomeExtensions.gsconnect.overrideAttrs (old: {
        src = builtins.fetchTree {
          type = "git";
          url = "https://github.com/BlackOutedMind/gnome-shell-extension-gsconnect";
          ref = "multi-control";
          rev = "COMMIT";
        };
        mesonFlags = old.mesonFlags ++ [
          "-Dadb_path=${final.lib.getExe' final.android-tools "adb"}"
          "-Dscrcpy_path=${final.lib.getExe final.scrcpy}"
        ];
      });
    };
  })
];
```

## Multi Control

This fork also adds *Keyboard and Mouse* to the menu of Android devices, when
the background service of [galaxy-control][galaxy-control] is installed. It uses
the keyboard and mouse of this PC on the device.

* *Share Keyboard and Mouse* turns sharing on for all devices at once. GNOME asks
  for permission the first time. Then push the pointer past the edge of the
  screen that leads to the device.
* *Left of This PC* and the like tell on which side the device is.
* *This Is …* appears when galaxy-control has another name for the device. Choose
  the right one once.
* *Control This Device* only appears when galaxy-control shares with
  `--keys-only`, because GNOME does not let a menu hand over the mouse.

Pair the device with `galaxy-control bluetooth --pair` in a terminal first.

## Project Status

GSConnect is now under the GitHub organisation [GSConnect][gsconnect-org].

Please note, this project has migrated from a developer-driven model to a
community-driven model. This means that GSConnect does not have dedicated
developers working on new features or bug fixes. Instead, the project relies on
contributions from its users and distributions that choose to package it.

If you would like to take a more active role in the development and maintenance
of GSConnect, you can start by [triaging new issues][issues],
[fixing confirmed issues][help-wanted] and [reviewing contributions][needs-review].
If you need additional permissions, you may request them from one of the
[current maintainers][people].

## Nightly Builds

For early updaters of GNOME Shell and those that wish to test the upcoming version
of GSConnect, there are automated builds available for [download][nightly-build].
See [Installing from Nightly Build][nightly-install] for installation instructions.

[ego]: https://extensions.gnome.org/extension/1319/gsconnect/
[chrome]: https://chrome.google.com/webstore/detail/gsconnect/jfnifeihccihocjbfcfhicmmgpjicaec
[firefox]: https://addons.mozilla.org/firefox/addon/gsconnect/
[kdeconnect]: https://userbase.kde.org/KDEConnect
[wiki]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/
[features]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/Features
[help]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/Help

[gsconnect-org]: https://github.com/GSConnect
[issues]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/issues
[help-wanted]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22
[needs-review]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/pulls?q=is%3Apr+is%3Aopen+label%3A%22needs+review%22
[people]: https://github.com/orgs/GSConnect/people
[nightly-build]: https://nightly.link/GSConnect/gnome-shell-extension-gsconnect/workflows/main/main/gsconnect@andyholmes.github.io.zip
[galaxy-control]: https://github.com/BlackOutedMind/galaxy-control
[scrcpy]: https://github.com/Genymobile/scrcpy
[nightly-install]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/Installation#install-from-nightly-build
