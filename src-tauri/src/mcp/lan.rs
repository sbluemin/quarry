use super::{Server, transport::http};
use anyhow::{Result, ensure};
use hyper::{server::conn::http1, service::service_fn};
use hyper_util::rt::{TokioIo, TokioTimer};
use if_addrs::IfAddr;
use serde::Serialize;
use std::{
    net::{Ipv4Addr, TcpListener},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};
use tokio::{
    task::JoinSet,
    time::{interval, timeout},
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{ServerConfig, crypto::aws_lc_rs, pki_types::PrivatePkcs8KeyDer},
};
use tokio_util::sync::CancellationToken;

#[derive(Clone, PartialEq, Serialize)]
pub(crate) struct Network {
    name: String,
    index: Option<u32>,
    ip: Ipv4Addr,
    prefix: u8,
}

impl Network {
    fn allows(&self, peer: Ipv4Addr) -> bool {
        let mask = u32::MAX << (32 - self.prefix);
        let net = u32::from(self.ip) & mask;
        let addr = u32::from(peer);
        (peer.is_private() || (cfg!(test) && self.ip.is_loopback() && peer.is_loopback()))
            && addr & mask == net
            && addr != net
            && addr != (net | !mask)
    }

    fn current(&self) -> bool {
        #[cfg(test)]
        if self.ip.is_loopback() {
            return true;
        }
        networks().is_ok_and(|items| items.contains(self))
    }
}

pub(crate) fn networks() -> Result<Vec<Network>> {
    Ok(if_addrs::get_if_addrs()?
        .into_iter()
        .filter_map(|iface| {
            if !iface.is_oper_up() || iface.is_p2p() {
                return None;
            }
            let IfAddr::V4(v) = iface.addr else {
                return None;
            };
            let prefix = v.netmask.to_bits().leading_ones() as u8;
            let ip = v.ip;
            let minimum = match ip.octets()[0] {
                10 => 8,
                172 => 12,
                _ => 16,
            };
            if !ip.is_private()
                || !(minimum..=30).contains(&prefix)
                || v.netmask.to_bits().count_ones() != u32::from(prefix)
            {
                return None;
            }
            let network = Network {
                name: iface.name,
                index: iface.index,
                ip,
                prefix,
            };
            network.allows(ip).then_some(network)
        })
        .collect())
}

#[derive(Serialize, Clone)]
pub(crate) struct Info {
    network: Network,
    url: String,
    pem: String,
    #[serde(skip)]
    token: String,
}

pub(crate) struct Listener {
    info: Arc<Info>,
    cancel: CancellationToken,
    worker: Option<thread::JoinHandle<()>>,
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.cancel.cancel();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[derive(Default)]
pub(crate) struct Lan(Mutex<Option<Listener>>);

impl Lan {
    pub(crate) fn stop(&self) {
        let mut state = self.0.lock().unwrap();
        *state = None;
    }

    pub(crate) fn status(&self) -> Option<Info> {
        let mut state = self.0.lock().unwrap();
        if state.as_ref()?.worker.as_ref()?.is_finished() {
            *state = None;
        }
        state.as_ref().map(|l| (*l.info).clone())
    }

    pub(crate) fn token(&self) -> Option<String> {
        self.status().map(|i| i.token)
    }

    pub(crate) fn start(
        &self,
        dir: std::path::PathBuf,
        selected: serde_json::Value,
        updates: &crate::updates::Updates,
    ) -> Result<Info> {
        let mut state = self.0.lock().unwrap();
        ensure!(
            state.is_none() && !updates.in_progress(),
            "이미 연결 중이거나 업데이트 중입니다."
        );
        let network = networks()?
            .into_iter()
            .find(|n| serde_json::json!(n) == selected)
            .ok_or_else(|| anyhow::anyhow!("네트워크가 변경되었습니다. 다시 선택하세요."))?;
        let listener = Listener::bind(network, Server::new(dir, false))?;
        let info = (*listener.info).clone();
        *state = Some(listener);
        Ok(info)
    }
}

impl Listener {
    fn bind(network: Network, server: Server) -> Result<Self> {
        let socket = TcpListener::bind((network.ip, 0))?;
        socket.set_nonblocking(true)?;
        let host = socket.local_addr()?.to_string();
        let rcgen::CertifiedKey { cert, signing_key } =
            rcgen::generate_simple_self_signed(vec![network.ip.to_string()])?;
        let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_single_cert(
                vec![cert.der().clone()],
                PrivatePkcs8KeyDer::from(signing_key.serialize_der()).into(),
            )?;
        let tls = TlsAcceptor::from(Arc::new(config));
        let info = Arc::new(Info {
            network,
            url: format!("https://{host}/mcp"),
            pem: cert.pem(),
            token: format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            ),
        });
        let cancel = CancellationToken::new();
        let stop = cancel.clone();
        let active = info.clone();
        // A separate runtime lets stop join all sockets and dispatch tasks before
        // returning to the UI or handing control to the installer.
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let listener = {
            let _guard = runtime.enter();
            tokio::net::TcpListener::from_std(socket)?
        };
        let worker = thread::Builder::new().name("quarry-lan".into()).spawn(move || {
            runtime.block_on(async move {
                let mut clients = JoinSet::new();
                let mut check = interval(Duration::from_secs(2));
                loop {
                    tokio::select! {
                        biased;
                        _ = stop.cancelled() => break,
                        _ = check.tick() => if !active.network.current() { break; },
                        Some(_) = clients.join_next() => {},
                        accepted = listener.accept(), if clients.len() < 24 => {
                            let Ok((socket, peer)) = accepted else { break };
                            let std::net::IpAddr::V4(ip) = peer.ip() else { continue };
                            if active.network.allows(ip) {
                                clients.spawn(connection(socket, tls.clone(), active.clone(), host.clone(), server.clone()));
                            }
                        }
                    }
                }
                clients.shutdown().await;
            });
            runtime.shutdown_background();
        })?;
        Ok(Self {
            info,
            cancel,
            worker: Some(worker),
        })
    }
}

async fn connection(
    socket: tokio::net::TcpStream,
    tls: TlsAcceptor,
    info: Arc<Info>,
    host: String,
    server: Server,
) {
    let Ok(Ok(stream)) = timeout(Duration::from_secs(6), tls.accept(socket)).await else {
        return;
    };
    let service = service_fn(move |req| {
        let (info, host, server) = (info.clone(), host.clone(), server.clone());
        async move {
            if !info.network.current() {
                return Err(std::io::Error::from(std::io::ErrorKind::AddrNotAvailable));
            }
            Ok(http::handle(req, &server, &host, &info.token).await)
        }
    });
    let _ = http1::Builder::new()
        .keep_alive(false)
        .timer(TokioTimer::new())
        .header_read_timeout(Duration::from_secs(8))
        .max_buf_size(32768)
        .serve_connection(TokioIo::new(stream), service)
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::Write,
        process::{Command, Stdio},
    };

    #[test]
    fn selected_subnet_only() {
        let network = Network {
            name: "test".into(),
            index: Some(1),
            ip: Ipv4Addr::new(192, 168, 8, 131),
            prefix: 26,
        };
        assert!(network.allows("192.168.8.129".parse().unwrap()));
        for peer in [
            "192.168.8.127",
            "192.168.8.128",
            "192.168.8.191",
            "192.168.8.192",
            "10.0.0.1",
            "203.0.113.1",
            "127.0.0.1",
        ] {
            assert!(!network.allows(peer.parse().unwrap()), "{peer}");
        }
    }

    #[test]
    fn https_sdk() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = crate::store::Store::open(dir.path().into()).unwrap();
        store.add_demos().unwrap();
        let mut pg = store.find("demo-15432").unwrap().clone();
        pg.read_only = true;
        std::fs::write(
            dir.path().join("connections.json"),
            serde_json::to_vec(&[pg]).unwrap(),
        )
        .unwrap();
        let network = Network {
            name: "test".into(),
            index: None,
            ip: Ipv4Addr::LOCALHOST,
            prefix: 24,
        };
        let lan = Lan::default();
        assert!(lan.status().is_none());
        let listener = Listener::bind(network, Server::new(dir.path().into(), true)).unwrap();
        let url = listener.info.url.clone();
        let cert = dir.path().join("quarry.pem");
        std::fs::write(&cert, &listener.info.pem).unwrap();
        *lan.0.lock().unwrap() = Some(listener);
        assert!(
            serde_json::to_value(lan.status())
                .unwrap()
                .get("token")
                .is_none()
        );
        let mut node = Command::new("node")
            .arg("../dev/mcp-https.mjs")
            .arg(&url)
            .env("NODE_EXTRA_CA_CERTS", cert)
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        node.stdin
            .take()
            .unwrap()
            .write_all(lan.token().unwrap().as_bytes())
            .unwrap();
        let status = node.wait().unwrap();
        lan.stop();
        assert!(lan.token().is_none());
        assert!(
            std::net::TcpStream::connect(
                url.trim_start_matches("https://").trim_end_matches("/mcp")
            )
            .is_err()
        );
        assert!(status.success());
    }
}
