//! Poll stdin directly: browser WASIX has no /dev/tty or SIGWINCH pipe.
use crate::event::{source::EventSource, sys::unix::parse::parse_event, Event, InternalEvent};
use std::{
    collections::VecDeque,
    io::{self, Read},
    time::{Duration, Instant},
};

pub(crate) struct UnixInternalEventSource {
    pending: Vec<u8>,
    pending_since: Instant,
    events: VecDeque<InternalEvent>,
    size: (u16, u16),
}

impl UnixInternalEventSource {
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            pending: Vec::with_capacity(256),
            pending_since: Instant::now(),
            events: VecDeque::new(),
            size: crate::terminal::size()?,
        })
    }

    fn parse(&mut self, more: bool) {
        match parse_event(&self.pending, more) {
            Ok(Some(event)) => {
                self.events.push_back(event);
                self.pending.clear();
            }
            Err(_) => self.pending.clear(),
            Ok(None) => {}
        }
    }
}

impl EventSource for UnixInternalEventSource {
    fn try_read(&mut self, timeout: Option<Duration>) -> io::Result<Option<InternalEvent>> {
        if let Some(event) = self.events.pop_front() {
            return Ok(Some(event));
        }
        let start = Instant::now();
        loop {
            let size = crate::terminal::size()?;
            if size != self.size {
                self.size = size;
                return Ok(Some(InternalEvent::Event(Event::Resize(size.0, size.1))));
            }
            // Sample TTY dimensions even while idle; WASIX has no SIGWINCH.
            let wait = timeout
                .map(|t| t.saturating_sub(start.elapsed()))
                .unwrap_or(Duration::from_millis(20))
                .min(Duration::from_millis(20));
            let mut fd = libc::pollfd {
                fd: 0,
                events: libc::POLLIN,
                revents: 0,
            };
            let ready =
                unsafe { libc::poll(&mut fd, 1, wait.as_nanos().div_ceil(1_000_000) as i32) };
            if ready < 0 {
                let error = io::Error::last_os_error();
                if error.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                return Err(error);
            }
            if ready > 0 {
                if fd.revents & (libc::POLLERR | libc::POLLNVAL) != 0 {
                    return Err(io::Error::other("WASIX stdin poll failed"));
                }
                let mut bytes = [0; 1024];
                let count = io::stdin().read(&mut bytes)?;
                if count == 0 {
                    return Err(io::Error::new(
                        io::ErrorKind::UnexpectedEof,
                        "WASIX stdin closed",
                    ));
                }
                for byte in &bytes[..count] {
                    if self.pending.is_empty() {
                        self.pending_since = Instant::now();
                    }
                    self.pending.push(*byte);
                    // Keep a lone Escape pending across fragmented input writes.
                    self.parse(true);
                    if self.pending.len() >= 4096 {
                        self.pending.clear();
                    }
                }
                if let Some(event) = self.events.pop_front() {
                    return Ok(Some(event));
                }
            }
            // A zero-timeout drain must not prematurely consume a fragmented Escape.
            if !self.pending.is_empty() && self.pending_since.elapsed() >= Duration::from_millis(25)
            {
                self.parse(false);
                if let Some(event) = self.events.pop_front() {
                    return Ok(Some(event));
                }
            }
            if timeout.is_some_and(|t| start.elapsed() >= t) {
                return Ok(None);
            }
        }
    }
}
