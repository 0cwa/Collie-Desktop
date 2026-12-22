#!/usr/bin/env python3
# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only
"""Stand-in for org.freedesktop.portal.Secret on a private session bus.

It always returns the same secret, slowly, because a real portal can wait for
the user to unlock the keyring. Chromium also reads the file chooser's
version before it uses any portal.
"""

import os
import time

from gi.repository import Gio, GLib

NAME = "org.freedesktop.portal.Desktop"
PATH = "/org/freedesktop/portal/desktop"
XML = """<node>
<interface name="org.freedesktop.portal.Secret">
  <method name="RetrieveSecret">
    <arg type="h" direction="in"/><arg type="a{sv}" direction="in"/>
    <arg type="o" direction="out"/>
  </method>
  <property name="version" type="u" access="read"/>
</interface>
<interface name="org.freedesktop.portal.FileChooser">
  <property name="version" type="u" access="read"/>
</interface>
</node>"""


def call(bus, sender, _path, _interface, _method, parameters, invocation):
    handle, options = parameters.unpack()
    # Chromium reads until every copy of the pipe is closed.
    fds = invocation.get_message().get_unix_fd_list().steal_fds()
    time.sleep(5)
    os.write(fds[handle], b"synthetic secret for tests only " * 2)
    for fd in fds:
        os.close(fd)
    owner = sender[1:].replace(".", "_")
    request = f"{PATH}/request/{owner}/{options['handle_token']}"
    invocation.return_value(GLib.Variant("(o)", (request,)))
    bus.emit_signal(
        sender,
        request,
        "org.freedesktop.portal.Request",
        "Response",
        GLib.Variant("(ua{sv})", (0, {})),
    )


def bus_acquired(bus, _name):
    for interface in Gio.DBusNodeInfo.new_for_xml(XML).interfaces:
        bus.register_object(
            PATH, interface, call, lambda *_: GLib.Variant("u", 1), None
        )


Gio.bus_own_name(
    Gio.BusType.SESSION, NAME, Gio.BusNameOwnerFlags.NONE, bus_acquired, None, None
)
GLib.MainLoop().run()
