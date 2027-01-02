pub mod drivers;
pub mod export;
mod guard;
pub mod mcp;
pub mod model;
pub mod store;
mod updates;

use anyhow::{Context, Result};
use mcp::lan::{self, Lan};
use model::{Engine, Output, Profile, Request};
use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use store::Store;
use tauri::{Manager, State};
use tokio::sync::oneshot;
type Api<T> = Result<T, String>;
type Profiles = Mutex<Store>;
type Jobs = Mutex<HashMap<String, oneshot::Sender<()>>>;

fn error(e: impl std::fmt::Display) -> String {
    format!("{e:#}")
}
fn locked<T>(s: &Mutex<T>) -> Api<std::sync::MutexGuard<'_, T>> {
    s.lock()
        .map_err(|_| "작업 상태를 복구하려면 앱을 다시 시작하세요.".into())
}

fn demo_mode() -> bool {
    std::env::args_os().any(|s| s == "--demo")
}

#[tauri::command]
fn lan_networks() -> Api<Vec<lan::Network>> {
    lan::networks().map_err(error)
}
#[tauri::command]
fn lan_status(lan: State<'_, Lan>) -> Option<lan::Info> {
    lan.status()
}
#[tauri::command]
fn lan_token(lan: State<'_, Lan>) -> Option<String> {
    lan.token()
}
#[tauri::command]
async fn lan_start(app: tauri::AppHandle, network: serde_json::Value) -> Api<lan::Info> {
    app.state::<Lan>()
        .start(
            app.path().app_data_dir().map_err(error)?,
            network,
            &app.state::<updates::Updates>(),
        )
        .map_err(error)
}
#[tauri::command]
async fn lan_stop(lan: State<'_, Lan>) -> Api<()> {
    lan.stop();
    Ok(())
}

#[tauri::command]
fn mcp_config() -> Api<serde_json::Value> {
    let command = std::env::current_exe().map_err(error)?;
    let command = command.to_str().ok_or("실행 파일 경로를 확인하세요.")?;
    Ok(serde_json::json!({"command":command, "args":["--mcp"]}))
}

#[tauri::command]
fn profiles(store: State<'_, Profiles>) -> Api<Vec<Profile>> {
    Ok(locked(&store)?.profiles.clone())
}

#[tauri::command]
fn startup(store: State<'_, Profiles>) -> Api<(Vec<Profile>, bool)> {
    let demo = demo_mode();
    if demo {
        locked(&store)?.add_demos().map_err(error)?;
    }
    Ok((profiles(store)?, demo))
}
#[tauri::command]
fn add_demos(store: State<'_, Profiles>) -> Api<Vec<Profile>> {
    let mut store = locked(&store)?;
    store.add_demos().map_err(error)?;
    Ok(store.profiles.clone())
}
#[tauri::command]
async fn save_profile(
    store: State<'_, Profiles>,
    profile: Profile,
    password: Option<String>,
) -> Api<Profile> {
    locked(&store)?.save(profile, password).map_err(error)
}
#[tauri::command]
async fn remove_profile(store: State<'_, Profiles>, id: String) -> Api<()> {
    locked(&store)?.remove(&id).map_err(error)
}
#[tauri::command]
async fn test_profile(
    store: State<'_, Profiles>,
    profile: Profile,
    password: Option<String>,
) -> Api<Output> {
    store::validate(&profile).map_err(error)?;
    let secret = match password {
        Some(s) => s,
        None => locked(&store)?.password(&profile).map_err(error)?,
    };
    dispatch(
        &profile,
        &secret,
        Request {
            action: "test".into(),
            ..Default::default()
        },
    )
    .await
    .map_err(error)
}

pub async fn dispatch(p: &Profile, secret: &str, mut r: Request) -> Result<Output> {
    guard::check(p, &mut r)?;
    let start = Instant::now();
    let timeout = if r.action == "execute" { 120 } else { 30 };
    let db = async {
        match p.engine {
            Engine::Mysql | Engine::Mariadb | Engine::Sqlserver | Engine::Postgresql => {
                drivers::sql::run(p, secret, &r).await
            }
            Engine::Mongodb => drivers::mongo::run(p, secret, &r).await,
            Engine::Redis | Engine::RedisCluster => drivers::redis::run(p, secret, &r).await,
        }
    };
    let result = tokio::time::timeout(Duration::from_secs(timeout), db)
        .await
        .context("응답 대기 시간이 초과되었습니다. 변경 명령은 서버에서 결과를 확인하세요.")?;
    let mut out = result.map_err(|e| {
        if r.action == "update" && e.is::<model::EditConflict>() {
            return e;
        }
        let mut msg = error(e);
        if !secret.is_empty() {
            msg = msg.replace(secret, "••••")
        }
        anyhow::anyhow!(msg)
    })?;
    out.elapsed_ms = start.elapsed().as_millis() as u64;
    Ok(out)
}

pub fn ui_error(err: anyhow::Error) -> serde_json::Value {
    if let Some(conflict) = err.downcast_ref::<model::EditConflict>() {
        return serde_json::json!({"code":"QUARRY_EDIT_CONFLICT","current":conflict.0});
    }
    error(err).into()
}

#[tauri::command]
async fn run(
    store: State<'_, Profiles>,
    jobs: State<'_, Jobs>,
    id: String,
    job: String,
    request: Request,
) -> Result<Output, serde_json::Value> {
    let (p, password) = {
        let store = locked(&store)?;
        let p = store.find(&id).map_err(error)?;
        (p.clone(), store.password(p).map_err(error)?)
    };
    let (tx, rx) = oneshot::channel();
    locked(&jobs)?.insert(job.clone(), tx);
    let demo_action = if demo_mode() && p.id.starts_with("demo-") {
        Some(request.action.clone())
    } else {
        None
    };
    let result = tokio::select! {
        _=rx=>Err("응답 대기를 취소했습니다. 변경 명령은 서버에서 결과를 확인하세요.".into()),
        res=dispatch(&p,&password,request)=>res.map_err(ui_error),
    };
    locked(&jobs)?.remove(&job);
    if let Some(action) = demo_action {
        match &result {
            Ok(data) => eprintln!(
                "Quarry demo {action} · objects={} rows={} docs={} time={}ms",
                data.objects.len(),
                data.rows.len(),
                data.documents.len(),
                data.elapsed_ms
            ),
            Err(_) => eprintln!("Quarry demo {action} · failed"),
        }
    }
    result
}

#[tauri::command]
fn cancel(jobs: State<'_, Jobs>, job: String) -> Api<()> {
    if let Some(tx) = locked(&jobs)?.remove(&job) {
        let _ = tx.send(());
    }
    Ok(())
}

fn export_name(name: &str, format: &str, windows: bool) -> String {
    // Query titles, object names and Redis keys can contain path separators,
    // wildcards, or DOS device names, even when followed by a file extension.
    let mut stem = String::new();
    for ch in name.chars().take(110) {
        if matches!(ch, '/' | ':' | '\\')
            || ch.is_control()
            || windows && matches!(ch, '<' | '>' | '"' | '|' | '?' | '*')
        {
            stem.push('_');
        } else {
            stem.push(ch);
        }
    }
    let stem = stem.trim_end_matches([' ', '.']);
    if stem.is_empty() {
        return format!("Quarry.{format}");
    }
    if windows {
        let base = stem
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_ascii_uppercase();
        let numbered = base
            .strip_prefix("COM")
            .or_else(|| base.strip_prefix("LPT"));
        if matches!(base.as_str(), "AUX" | "CON" | "NUL" | "PRN")
            || numbered.is_some_and(|n| n.len() == 1 && matches!(n.as_bytes()[0], b'1'..=b'9'))
        {
            return format!("_{stem}.{format}");
        }
    }
    format!("{stem}.{format}")
}

#[test]
fn export_name_handles_windows_objects() {
    assert_eq!(export_name("재고:SKU*?", "csv", true), "재고_SKU__.csv");
    assert_eq!(export_name("con.1", "json", true), "_con.1.json");
    assert_eq!(export_name("Lpt2", "sql", true), "_Lpt2.sql");
    assert_eq!(export_name("...", "txt", true), "Quarry.txt");
    assert_eq!(export_name("con.1", "csv", false), "con.1.csv");
}

#[tauri::command]
async fn export_all(
    webview: tauri::Webview,
    id: String,
    job: String,
    request: Request,
    name: String,
    format: String,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
) -> Api<Option<u64>> {
    if !matches!(format.as_str(), "json" | "csv") {
        return Err("지원하지 않는 파일 형식입니다.".into());
    }
    let (profile, password) = {
        let store = webview.state::<Profiles>();
        let store = locked(&store)?;
        let p = store.find(&id).map_err(error)?;
        (p.clone(), store.password(p).map_err(error)?)
    };
    let channel = progress.map(|id| id.channel_on(webview.clone()));
    let report = |n| {
        if let Some(channel) = &channel {
            let _ = channel.send(n);
        }
    };
    let jobs = webview.state::<Jobs>();
    let (tx, rx) = oneshot::channel();
    locked(&jobs)?.insert(job.clone(), tx);
    let file = rfd::AsyncFileDialog::new()
        .add_filter(format.to_uppercase(), &[&format])
        .set_file_name(export_name(&name, &format, cfg!(windows)))
        .save_file()
        .await;
    let result = if let Some(file) = file {
        tokio::select! {
            biased;
            _ = rx => Ok(None),
            rows = export::save(&profile, &password, request, &format, file.path(), &report) => rows.map(Some).map_err(error),
        }
    } else {
        Ok(None)
    };
    locked(&jobs)?.remove(&job);
    result
}

#[tauri::command]
async fn export_file(name: String, format: String, data: String) -> Api<bool> {
    if !matches!(format.as_str(), "json" | "csv" | "sql" | "txt") {
        return Err("지원하지 않는 파일 형식입니다.".into());
    }
    let file = rfd::AsyncFileDialog::new()
        .add_filter(format.to_uppercase(), &[&format])
        .set_file_name(export_name(&name, &format, cfg!(windows)))
        .save_file()
        .await;
    if let Some(file) = file {
        file.write(data.as_bytes()).await.map_err(error)?;
        Ok(true)
    } else {
        Ok(false)
    }
}

#[derive(Default)]
struct ExitGuard {
    unsaved: AtomicBool,
    asking: AtomicBool,
}

#[tauri::command]
fn set_unsaved(guard: State<'_, ExitGuard>, value: bool) {
    // No draft text, credentials or query results cross IPC here.
    guard.unsaved.store(value, Ordering::SeqCst);
}

fn needs_confirmation(app: &tauri::AppHandle) -> bool {
    if app.state::<updates::Updates>().in_progress() {
        return true;
    }
    let guard = app.state::<ExitGuard>();
    if !guard.unsaved.load(Ordering::SeqCst) {
        return false;
    }
    if !guard.asking.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let discard = "저장하지 않고 종료";
            let mut dialog = rfd::AsyncMessageDialog::new()
                .set_level(rfd::MessageLevel::Warning)
                .set_title("Quarry를 종료할까요?")
                .set_description("저장하지 않은 변경 사항이 사라집니다. 실행 중인 명령은 종료해도 서버에서 계속될 수 있습니다.")
                .set_buttons(rfd::MessageButtons::OkCancelCustom(
                    "작업 계속".into(), discard.into(),
                ));
            if let Some(parent) = app.get_webview_window("main") {
                dialog = dialog.set_parent(&parent);
            }
            let result = dialog.show().await;
            let guard = app.state::<ExitGuard>();
            if result == rfd::MessageDialogResult::Custom(discard.into()) {
                guard.unsaved.store(false, Ordering::SeqCst);
                app.exit(0);
            }
            guard.asking.store(false, Ordering::SeqCst);
        });
    }
    true
}

pub fn launch() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(Lan::default())
        .manage(ExitGuard::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if needs_confirmation(app) {
                    api.prevent_close();
                } else {
                    // This is our only window. After minimizing, destroying the
                    // WebView first can leave the Windows event loop running.
                    // Route clean closes through the same exit as discard.
                    #[cfg(windows)]
                    {
                        api.prevent_close();
                        app.exit(0);
                    }
                }
            }
        });
    // Keep macOS app-menu accelerators out of the Windows WebView.
    #[cfg(target_os = "macos")]
    let builder = builder
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "quarry-quit" && !needs_confirmation(app) {
                app.exit(0);
            }
        })
        .menu(|app| {
            use tauri::menu::{MenuBuilder, SubmenuBuilder};
            let main = SubmenuBuilder::new(app, "Quarry")
                .hide_with_text("Quarry 가리기")
                .hide_others()
                .show_all()
                .separator()
                .item(&tauri::menu::MenuItem::with_id(
                    app,
                    "quarry-quit",
                    "Quarry 종료",
                    true,
                    Some("CmdOrCtrl+Q"),
                )?)
                .build()?;
            let edit = SubmenuBuilder::new(app, "편집")
                .undo_with_text("실행 취소")
                .redo_with_text("실행 복귀")
                .separator()
                .cut_with_text("오려두기")
                .copy_with_text("복사")
                .paste_with_text("붙여넣기")
                .select_all_with_text("전체 선택")
                .build()?;
            let window = SubmenuBuilder::new(app, "윈도우")
                .minimize()
                .maximize()
                .fullscreen()
                .build()?;
            MenuBuilder::new(app)
                .items(&[&main, &edit, &window])
                .build()
        });
    builder
        .setup(|app| {
            let store = Store::open(app.path().app_data_dir()?)?;
            app.manage(Mutex::new(store));
            app.manage(Jobs::default());
            app.manage(mcp::control::Control::default());
            // Fit the initial frame inside the Windows work area at the
            // actual monitor DPI, including on laptops with a scaled desktop.
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                if let Some(monitor) = window.current_monitor()? {
                    let area = monitor.work_area().size;
                    let size = window.outer_size()?;
                    if size.width > area.width || size.height > area.height {
                        window.maximize()?;
                    }
                }
                window.show()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::check_update,
            updates::install_update,
            updates::cancel_update,
            updates::open_release,
            lan_networks,
            lan_status,
            lan_token,
            lan_start,
            lan_stop,
            mcp_config,
            mcp::control::window_control,
            mcp::control::window_reply,
            set_unsaved,
            startup,
            add_demos,
            save_profile,
            remove_profile,
            test_profile,
            run,
            cancel,
            export_all,
            export_file
        ])
        .build(tauri::generate_context!())
        .expect("Quarry를 실행하지 못했습니다.")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Lan>().stop();
            }
            if let tauri::RunEvent::ExitRequested { api, code, .. } = event
                && code != Some(tauri::RESTART_EXIT_CODE)
                && needs_confirmation(app)
            {
                api.prevent_exit();
            }
        });
}
