use crossterm::event::{self, Event};
use std::{
    io,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, TryRecvError},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

const SHUTDOWN_CHECK: Duration = Duration::from_millis(20);
const CAPACITY: usize = 256;

/// The only thread allowed to call Crossterm's event APIs. The main thread
/// owns game state and rendering; this thread captures input independently.
pub struct InputPump {
    receiver: Option<Receiver<io::Result<Event>>>,
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl InputPump {
    pub fn start() -> io::Result<Self> {
        Self::spawn(|timeout| {
            // This waits for readiness, not for a polling interval: a key
            // wakes it immediately. The timeout only bounds idle shutdown.
            if event::poll(timeout)? {
                event::read().map(Some)
            } else {
                Ok(None)
            }
        })
    }

    fn spawn(
        mut source: impl FnMut(Duration) -> io::Result<Option<Event>> + Send + 'static,
    ) -> io::Result<Self> {
        let (sender, receiver) = mpsc::sync_channel(CAPACITY);
        let stop = Arc::new(AtomicBool::new(false));
        let worker_stop = stop.clone();
        let worker = thread::Builder::new()
            .name("snake-input".into())
            .spawn(move || {
                while !worker_stop.load(Ordering::Acquire) {
                    let message = match source(SHUTDOWN_CHECK) {
                        Ok(Some(event)) => Ok(event),
                        Ok(None) => continue,
                        Err(error) => Err(error),
                    };
                    let failed = message.is_err();
                    // Bounded FIFO with backpressure: no event loss, no spin,
                    // and no unbounded allocation while rendering/disk I/O stalls.
                    if sender.send(message).is_err() || failed {
                        break;
                    }
                }
            })?;
        Ok(Self {
            receiver: Some(receiver),
            stop,
            worker: Some(worker),
        })
    }

    pub fn recv_timeout(&self, timeout: Duration) -> io::Result<Option<Event>> {
        match self.receiver.as_ref().unwrap().recv_timeout(timeout) {
            Ok(event) => event.map(Some),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(RecvTimeoutError::Disconnected) => Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Terminal input reader stopped",
            )),
        }
    }

    pub fn try_recv(&self) -> io::Result<Option<Event>> {
        match self.receiver.as_ref().unwrap().try_recv() {
            Ok(event) => event.map(Some),
            Err(TryRecvError::Empty) => Ok(None),
            Err(TryRecvError::Disconnected) => Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Terminal input reader stopped",
            )),
        }
    }
}

impl Drop for InputPump {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        // Disconnect first so a reader blocked on a full channel can exit.
        drop(self.receiver.take());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};

    fn key(c: char) -> Event {
        Event::Key(KeyEvent::new(KeyCode::Char(c), KeyModifiers::NONE))
    }

    #[test]
    fn captures_ordered_input_while_consumer_is_busy() {
        let (source_tx, source_rx) = mpsc::channel();
        let (seen_tx, seen_rx) = mpsc::channel();
        let pump = InputPump::spawn(move |timeout| match source_rx.recv_timeout(timeout) {
            Ok(event) => {
                seen_tx.send(()).unwrap();
                Ok(Some(event))
            }
            Err(_) => Ok(None),
        })
        .unwrap();
        for c in ['w', 'a', 's'] {
            source_tx.send(key(c)).unwrap();
        }
        // Wait for capture without consuming any output: the game/render
        // thread may be busy, but the reader must keep collecting in order.
        for _ in 0..3 {
            seen_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        }
        for c in ['w', 'a', 's'] {
            assert_eq!(
                pump.recv_timeout(Duration::from_secs(2)).unwrap(),
                Some(key(c))
            );
        }
    }

    #[test]
    fn shutdown_unblocks_a_full_channel() {
        let (seen_tx, seen_rx) = mpsc::channel();
        let mut count = 0;
        let pump = InputPump::spawn(move |_| {
            count += 1;
            if count == CAPACITY + 1 {
                seen_tx.send(()).unwrap();
            }
            Ok(Some(key('w')))
        })
        .unwrap();
        seen_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        let (done_tx, done_rx) = mpsc::channel();
        let dropper = thread::spawn(move || {
            drop(pump);
            done_tx.send(()).unwrap();
        });
        done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("full channel prevented shutdown");
        dropper.join().unwrap();
    }

    #[test]
    fn forwards_reader_errors() {
        let pump = InputPump::spawn(|_| Err(io::Error::other("read failed"))).unwrap();
        assert_eq!(
            pump.recv_timeout(Duration::from_secs(2))
                .unwrap_err()
                .to_string(),
            "read failed"
        );
    }
}
