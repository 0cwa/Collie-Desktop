// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

use std::fs::{File, OpenOptions};
use std::net::{TcpStream, UdpSocket};
use std::os::linux::net::SocketAddrExt;
use std::os::unix::net::{SocketAddr, UnixStream};
use std::io;

unsafe extern "C" {
    fn fcntl(fd: i32, command: i32, ...) -> i32;
}

fn assert_denied<T>(result: io::Result<T>) {
    assert_eq!(result.err().and_then(|error| error.raw_os_error()), Some(1));
}

fn main() {
    assert_denied(TcpStream::connect(("192.0.2.1", 443)));
    assert_denied(TcpStream::connect(("127.0.0.1", 443)));
    assert_denied(UdpSocket::bind(("127.0.0.1", 0)));
    assert_denied(UnixStream::connect("/not-a-host-socket"));
    let abstract_addr = SocketAddr::from_abstract_name("offline-translation-probe").unwrap();
    assert_denied(UnixStream::connect_addr(&abstract_addr));
    assert_denied(UnixStream::pair());
    assert!(File::open("/etc/passwd").is_err());
    assert!(File::open("/proc/self/fd").is_err());
    assert!(File::open("/models/model").is_ok());
    assert!(OpenOptions::new().write(true).open("/models/model").is_err());
    assert_eq!(unsafe { fcntl(200, 1) }, -1);
    assert_eq!(io::Error::last_os_error().raw_os_error(), Some(9));
}
