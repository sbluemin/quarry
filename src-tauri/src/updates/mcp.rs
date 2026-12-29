//! Only the --mcp entry point watches for updates. No PID discovery or
//! shutdown requests to processes that happen to have the same name.
use super::{Failure, Result};
use std::{
    fs::File,
    io,
    path::Path,
    time::{Duration, Instant},
};

const POLL: Duration = Duration::from_millis(200);

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{os::windows::fs::OpenOptionsExt, path::PathBuf};

    pub(super) struct Signal(PathBuf);
    impl Signal {
        pub(super) fn new(exe: &Path) -> io::Result<Self> {
            Ok(Self(exe.with_extension("exe.quarry-update")))
        }
        pub(super) fn active(&self) -> io::Result<bool> {
            self.0.try_exists()
        }
        pub(super) fn start(&self) -> io::Result<File> {
            // FILE_FLAG_DELETE_ON_CLOSE also cleans up on the updater's
            // process::exit. NSIS takes over with its own handle.
            File::options()
                .write(true)
                .create_new(true)
                .custom_flags(0x04000000)
                .open(&self.0)
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::{
        fs::TryLockError,
        hash::{DefaultHasher, Hash, Hasher},
    };

    // Keep coordination files outside the signed bundle. The lock, never
    // file existence, signals installation, even after an interrupted update.
    pub(super) struct Signal {
        gate: File,
        pub(super) servers: File,
    }
    impl Signal {
        pub(super) fn new(exe: &Path) -> io::Result<Self> {
            let mut hash = DefaultHasher::new();
            exe.canonicalize()?.hash(&mut hash);
            let dir = dirs::data_local_dir()
                .ok_or(io::ErrorKind::NotFound)?
                .join(crate::store::SERVICE)
                .join("updates");
            std::fs::create_dir_all(&dir)?;
            let open = |name: &str| {
                File::options()
                    .read(true)
                    .write(true)
                    .create(true)
                    .truncate(false)
                    .open(dir.join(format!("{:016x}.{name}", hash.finish())))
            };
            Ok(Self {
                gate: open("gate")?,
                servers: open("servers")?,
            })
        }
        pub(super) fn active(&self) -> io::Result<bool> {
            match self.gate.try_lock_shared() {
                Ok(()) => self.gate.unlock().map(|()| false),
                Err(TryLockError::WouldBlock) => Ok(true),
                Err(TryLockError::Error(e)) => Err(e),
            }
        }
        pub(super) fn start(&self) -> io::Result<File> {
            // A server may briefly hold a shared probe lock.
            let until = Instant::now() + Duration::from_secs(1);
            loop {
                match self.gate.try_lock() {
                    Ok(()) => break,
                    Err(TryLockError::WouldBlock) if Instant::now() < until => {
                        std::thread::sleep(Duration::from_millis(10))
                    }
                    Err(e) => return Err(e.into()),
                }
            }
            self.gate.try_clone()
        }
    }
}
use platform::Signal;

pub(crate) fn watch() -> io::Result<()> {
    let signal = Signal::new(&std::env::current_exe()?)?;
    #[cfg(target_os = "macos")]
    signal.servers.try_lock_shared()?;
    if signal.active()? {
        return Err(io::ErrorKind::WouldBlock.into());
    }
    // Tokio stdin may be blocked indefinitely on an idle client's pipe.
    // Exit only this stdio server, even when a client stops reading stdout.
    std::thread::Builder::new()
        .name("mcp-update".into())
        .spawn(move || {
            loop {
                std::thread::sleep(POLL);
                if signal.active().unwrap_or(false) {
                    std::process::exit(0);
                }
            }
        })?;
    Ok(())
}

pub(super) fn disconnect() -> Result<File> {
    let exe = std::env::current_exe().map_err(|_| Failure::Install)?;
    let signal = Signal::new(&exe).map_err(|_| Failure::Install)?;
    let gate = signal.start().map_err(|_| Failure::Install)?;
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        #[cfg(windows)]
        let ready = super::windows::ensure_unused();
        #[cfg(target_os = "macos")]
        let ready = signal.servers.try_lock().map_err(|err| match err {
            std::fs::TryLockError::WouldBlock => Failure::InUse,
            _ => Failure::Install,
        });
        match ready {
            Ok(()) => return Ok(gate),
            Err(Failure::InUse) if Instant::now() < deadline => std::thread::sleep(POLL),
            Err(err) => return Err(err),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        process::{Child, Command, Stdio},
    };

    // Re-enter the actual stdio server in the test executable so that the
    // updater and the idle pipe readers own exactly the same image.
    #[test]
    fn server_child() {
        if std::env::var_os("QUARRY_TEST_STDIO").is_some() {
            crate::mcp::run().unwrap();
        }
    }

    struct Client(Child);
    impl Client {
        fn launch(exe: &Path) -> Self {
            Self(
                Command::new(exe)
                    .args([
                        "--exact",
                        "updates::mcp::tests::server_child",
                        "--nocapture",
                        "--quiet",
                    ])
                    .env("QUARRY_TEST_STDIO", "1")
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null())
                    .spawn()
                    .unwrap(),
            )
        }
        fn ping(&mut self) {
            let ping = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
            writeln!(self.0.stdin.as_mut().unwrap(), "{ping}").unwrap();
            let reply = BufReader::new(self.0.stdout.as_mut().unwrap())
                .lines()
                .map_while(std::result::Result::ok)
                .find(|line| line.contains("\"result\""));
            assert!(reply.is_some());
        }
        fn wait(&mut self) {
            let until = Instant::now() + Duration::from_secs(5);
            while self.0.try_wait().unwrap().is_none() {
                assert!(Instant::now() < until);
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
    impl Drop for Client {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    #[test]
    fn drains_idle_servers_rejects_reconnects_and_leaves_other_installations_alive() {
        let exe = std::env::current_exe().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let copy = dir.path().join(exe.file_name().unwrap());
        std::fs::copy(&exe, &copy).unwrap();
        let mut other = Client::launch(&copy);
        other.ping();
        let mut clients = [
            Client::launch(&exe),
            Client::launch(&exe),
            Client::launch(&exe),
        ];
        for client in &mut clients {
            client.ping();
        }
        let gate = disconnect().unwrap();
        for client in &mut clients {
            client.wait();
        }
        Client::launch(&exe).wait();
        other.ping();
        drop(gate);
        Client::launch(&exe).ping();
    }
}
