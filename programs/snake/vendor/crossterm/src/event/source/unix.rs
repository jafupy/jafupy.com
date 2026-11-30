#[cfg(all(unix, feature = "use-dev-tty"))]
pub(crate) mod tty;

#[cfg(all(unix, not(feature = "use-dev-tty")))]
pub(crate) mod mio;

#[cfg(all(unix, feature = "use-dev-tty"))]
pub(crate) use self::tty::UnixInternalEventSource;

#[cfg(all(unix, not(feature = "use-dev-tty")))]
pub(crate) use self::mio::UnixInternalEventSource;

#[cfg(target_os = "wasi")]
mod wasi;
#[cfg(target_os = "wasi")]
pub(crate) use self::wasi::UnixInternalEventSource;
