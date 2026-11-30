//! WASIX TTY state replaces the Unix termios/ioctl backend.
use crate::terminal::WindowSize;
use parking_lot::Mutex;
use std::{io, mem::MaybeUninit};
use wasix::{Tty, BOOL_FALSE};

static PREVIOUS: Mutex<Option<Tty>> = parking_lot::const_mutex(None);

fn error(errno: wasix::Errno) -> io::Error {
    io::Error::other(format!("WASIX TTY: {errno:?}"))
}

fn state() -> io::Result<Tty> {
    let mut state = MaybeUninit::<Tty>::uninit();
    // tty_get initializes the entire ABI record on success.
    unsafe {
        wasix::tty_get(state.as_mut_ptr()).map_err(error)?;
        Ok(state.assume_init())
    }
}

pub(crate) fn is_raw_mode_enabled() -> bool {
    PREVIOUS.lock().is_some()
}

pub(crate) fn enable_raw_mode() -> io::Result<()> {
    let mut previous = PREVIOUS.lock();
    if previous.is_none() {
        let original = state()?;
        let mut raw = original;
        raw.echo = BOOL_FALSE;
        raw.line_buffered = BOOL_FALSE;
        raw.line_feeds = BOOL_FALSE;
        unsafe { wasix::tty_set(&mut raw).map_err(error)? };
        *previous = Some(original);
    }
    Ok(())
}

pub(crate) fn disable_raw_mode() -> io::Result<()> {
    let mut previous = PREVIOUS.lock();
    if let Some(original) = *previous {
        let mut current = state()?;
        current.echo = original.echo;
        current.line_buffered = original.line_buffered;
        current.line_feeds = original.line_feeds;
        unsafe { wasix::tty_set(&mut current).map_err(error)? };
        *previous = None;
    }
    Ok(())
}

pub(crate) fn window_size() -> io::Result<WindowSize> {
    let tty = state()?;
    let columns = u16::try_from(tty.cols).ok().filter(|n| *n > 0);
    let rows = u16::try_from(tty.rows).ok().filter(|n| *n > 0);
    match (columns, rows) {
        (Some(columns), Some(rows)) => Ok(WindowSize {
            columns,
            rows,
            width: tty.width.min(u16::MAX as u32) as u16,
            height: tty.height.min(u16::MAX as u32) as u16,
        }),
        _ => Err(io::Error::other(
            "WASIX runtime must provide nonzero TTY dimensions",
        )),
    }
}

pub(crate) fn size() -> io::Result<(u16, u16)> {
    let size = window_size()?;
    Ok((size.columns, size.rows))
}

#[cfg(feature = "events")]
pub fn supports_keyboard_enhancement() -> io::Result<bool> {
    Ok(false)
}
