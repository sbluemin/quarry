//! Local stdio rendezvous. Only a window which explicitly opted in holds the
//! lock. Never send steps until the peer proves it owns the same private file.
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::Write,
    path::Path,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::{Manager, ipc::Channel};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::oneshot,
    time::timeout,
};
use uuid::Uuid;

const FILE: &str = "window-v1";
const OFF: &str = "Enable local control in Quarry MCP guide";
const MAX: usize = 32768;
pub(super) fn definitions() -> &'static Value {
    static ALL: LazyLock<Value> = LazyLock::new(|| {
        let mut list = super::tools::definitions().clone();
        list.as_array_mut().unwrap().push(json!({
            "name":"quarry_use",
            "description":concat!(
                "Opt-in local UI. [op,...]: state|tabs|selection, open connection table [db schema], ",
                "filter expr, sort column [desc], page next|prev, find text, select row [col] (1-based), ",
                "inspect [row], chart, focus grid|editor, console connection [db], edit text (blank console), ",
                "run, copy (cell), export (dialog), switch tabId, close. User input/error stops at step (1-based)."
            ),
            "inputSchema":{"type":"object","properties":{
                "tab":{"type":"string","description":"Require active tab ID"},
                "steps":{"type":"array","minItems":1,"maxItems":24,"items":{
                    "type":"array","minItems":1,"maxItems":5,"items":{"type":["string","integer"]}
                }}
            },"required":["steps"],"additionalProperties":false}
        }));
        list
    });
    &ALL
}

#[derive(Serialize, Deserialize)]
struct Endpoint {
    port: u16,
    client: String,
    server: String,
    exe: std::path::PathBuf,
}
pub(super) async fn call(dir: &Path, args: Value) -> Result<Value> {
    ensure!(
        args.as_object()
            .is_some_and(|o| o.keys().all(|k| k == "steps" || k == "tab"))
            && args
                .get("tab")
                .is_none_or(|v| v.as_str().is_some_and(|s| !s.is_empty()))
            && args["steps"]
                .as_array()
                .is_some_and(|a| (1..=24).contains(&a.len())),
        "Expected 1-24 steps"
    );
    let body = serde_json::to_vec(&args)?;
    ensure!(body.len() <= MAX, "Steps too large");
    let file = File::open(dir.join(FILE)).context(OFF)?;
    ensure!(
        matches!(
            file.try_lock_shared(),
            Err(std::fs::TryLockError::WouldBlock)
        ),
        "{OFF}"
    );
    // Windows locks also prevent reading the locked bytes. The descriptor
    // lives alongside the lock and contains only fresh session credentials.
    let ep: Endpoint =
        serde_json::from_reader(File::open(dir.join("window-session")).context(OFF)?)?;
    ensure!(
        ep.exe == std::env::current_exe()? && ep.client.len() == 36 && ep.server.len() == 36,
        "Use the running installation"
    );
    let mut socket = TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, ep.port))
        .await
        .context(OFF)?;
    socket.set_nodelay(true)?;
    socket.write_all(ep.client.as_bytes()).await?;
    let mut proof = [0; 36];
    socket
        .read_exact(&mut proof)
        .await
        .context("Window busy or unavailable")?;
    ensure!(proof == ep.server.as_bytes(), "Window changed");
    socket.write_u32(body.len() as u32).await?;
    socket.write_all(&body).await?;
    let mut reply = Vec::new();
    socket.take(40961).read_to_end(&mut reply).await?;
    let value: Value = serde_json::from_slice(&reply)
        .context("Window disconnected; check state before retrying")?;
    ensure!(value.get("error").is_none(), "{value}");
    Ok(value)
}

type Pending = Option<(String, oneshot::Sender<Value>)>;
#[derive(Default)]
pub(crate) struct Control {
    task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    pending: Mutex<Pending>,
}
#[tauri::command]
pub(crate) fn window_reply(state: tauri::State<'_, Control>, id: String, result: Value) {
    let mut p = state.pending.lock().unwrap();
    if p.as_ref().is_some_and(|v| v.0 == id)
        && let Some((_, tx)) = p.take()
    {
        let _ = tx.send(result);
    }
}

async fn serve(
    socket: &mut TcpStream,
    ep: &Endpoint,
    app: &tauri::AppHandle,
    events: &Channel<Value>,
) -> Result<()> {
    socket.set_nodelay(true)?;
    let args: Value = timeout(Duration::from_secs(2), async {
        let mut token = [0; 36];
        socket.read_exact(&mut token).await?;
        ensure!(token == ep.client.as_bytes(), "Unauthorized");
        socket.write_all(ep.server.as_bytes()).await?;
        let n = socket.read_u32().await? as usize;
        ensure!(n <= MAX, "Too large");
        let mut buf = vec![0; n];
        socket.read_exact(&mut buf).await?;
        Ok::<Value, anyhow::Error>(serde_json::from_slice(&buf)?)
    })
    .await??;
    // A second instance can edit a saved endpoint or revoke write access.
    // Do not drive stale profiles still visible in this window.
    let saved = crate::store::Store::open(app.path().app_data_dir()?)?;
    if saved.profiles
        != crate::locked(&app.state::<crate::Profiles>())
            .map_err(anyhow::Error::msg)?
            .profiles
    {
        socket
            .write_all(br#"{"error":"Connections changed. Reopen Quarry."}"#)
            .await?;
        return Ok(());
    }
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    let state = app.state::<Control>();
    *state.pending.lock().unwrap() = Some((id.clone(), tx));
    events.send(json!({"id":id,"steps":args["steps"],"tab":args["tab"]}))?;
    tokio::select! {
        result = timeout(Duration::from_secs(60), rx) => {
            if let Ok(Ok(value)) = result {
                socket.write_all(&serde_json::to_vec(&value)?).await?;
                return Ok(());
            }
        },
        _ = socket.read_u8() => {}
    }
    state.pending.lock().unwrap().take();
    events.send(json!({"cancel":id}))?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn window_control(
    app: tauri::AppHandle,
    events: Channel<Value>,
    enabled: bool,
) -> Result<(), String> {
    configure(app, enabled.then_some(events))
        .await
        .map_err(crate::error)
}
async fn configure(app: tauri::AppHandle, events: Option<Channel<Value>>) -> Result<()> {
    let state = app.state::<Control>();
    let Some(events) = events else {
        if let Some(task) = state.task.lock().unwrap().take() {
            task.abort();
        }
        state.pending.lock().unwrap().take();
        return Ok(());
    };
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await?;
    let dir = app.path().app_data_dir()?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(FILE))?;
    lock.try_lock()
        .context("다른 Quarry 창에서 제어를 사용 중입니다.")?;
    let ep = Endpoint {
        port: listener.local_addr()?.port(),
        client: Uuid::new_v4().to_string(),
        server: Uuid::new_v4().to_string(),
        exe: std::env::current_exe()?,
    };
    let mut private = tempfile::NamedTempFile::new_in(&dir)?;
    private.write_all(&serde_json::to_vec(&ep)?)?;
    private.persist(dir.join("window-session"))?;
    let handle = app.clone();
    *state.task.lock().unwrap() = Some(tauri::async_runtime::spawn(async move {
        let _lock = lock;
        while let Ok((mut socket, _)) = listener.accept().await {
            let job = serve(&mut socket, &ep, &handle, &events);
            tokio::pin!(job);
            loop {
                tokio::select! {
                    _ = &mut job => break,
                    extra = listener.accept() => { if extra.is_err() { return; } }
                }
            }
        }
    }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::Server;
    #[tokio::test]
    async fn only_normal_stdio_can_request_an_enabled_window() {
        let dir = tempfile::tempdir().unwrap();
        let lan = Server::new(dir.path().to_owned(), false);
        let demo = Server::new(dir.path().to_owned(), true);
        let local = Server {
            local: true,
            ..lan.clone()
        };
        let args = json!({"steps":[["state"]]});
        for denied in [demo, lan] {
            assert_eq!(denied.tools().as_array().unwrap().len(), 5);
            assert!(denied.call("quarry_use", args.clone()).await.is_err());
        }
        assert_eq!(local.tools()[5]["name"], "quarry_use");
        assert_eq!(
            local
                .call("quarry_use", args.clone())
                .await
                .unwrap_err()
                .to_string(),
            OFF
        );
        File::create(dir.path().join(FILE)).unwrap();
        assert_eq!(
            local
                .call("quarry_use", args)
                .await
                .unwrap_err()
                .to_string(),
            OFF
        );
        for invalid in [
            json!({"steps":[]}),
            json!({"steps":[["run"]],"confirmed":true}),
            json!({"steps":[["edit","x".repeat(MAX)]]}),
        ] {
            assert!(local.call("quarry_use", invalid).await.is_err());
        }
    }
}
