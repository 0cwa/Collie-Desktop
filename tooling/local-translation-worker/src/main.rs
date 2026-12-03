// Copyright 2026 Collie Desktop contributors
// SPDX-License-Identifier: AGPL-3.0-only

use slimt_sys::{BlockingService, TranslationModel};
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::ExitCode;

const MAX_REQUEST: usize = 4096;
const MAX_REPLY: usize = 16384;

unsafe extern "C" {
    fn prctl(option: std::ffi::c_int, ...) -> std::ffi::c_int;
}

fn read_request(mut input: impl Read) -> Option<String> {
    let mut header = [0; 4];
    input.read_exact(&mut header).ok()?;
    let length = u32::from_be_bytes(header) as usize;
    if !(1..=MAX_REQUEST).contains(&length) {
        return None;
    }
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    if text.contains('\0') || text.trim().is_empty() {
        return None;
    }
    if input.read(&mut [0]).ok()? != 0 {
        return None;
    }
    Some(text)
}

fn translate() -> Option<()> {
    let text = read_request(io::stdin().lock())?;
    let model = TranslationModel::new(
        Path::new("/models/model"),
        Path::new("/models/vocabulary"),
        Path::new("/models/shortlist"),
        None,
    )
    .ok()?;
    let translated = BlockingService::with_workers(1, 0).translate(&model, &[&text]);
    let [reply] = translated.as_slice() else {
        return None;
    };
    if reply.is_empty() || reply.len() > MAX_REPLY {
        return None;
    }
    let mut output = io::stdout().lock();
    output.write_all(&(reply.len() as u32).to_be_bytes()).ok()?;
    output.write_all(reply.as_bytes()).ok()?;
    output.flush().ok()
}

fn main() -> ExitCode {
    // Disable Linux core dumps and same-user tracing before reading any text.
    const PR_SET_DUMPABLE: std::ffi::c_int = 4;
    if unsafe { prctl(PR_SET_DUMPABLE, 0usize, 0usize, 0usize, 0usize) } != 0 {
        return ExitCode::FAILURE;
    }
    std::panic::set_hook(Box::new(|_| {}));
    if translate().is_some() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
