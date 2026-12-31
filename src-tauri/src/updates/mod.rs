//! The WebView can request a version, never a download URL, key or installer.
mod github;
pub(crate) mod mcp;
#[cfg(windows)]
mod windows;

use super::{ExitGuard, Jobs};
use serde::Serialize;
use std::sync::{Mutex, atomic::Ordering};
use tauri::{AppHandle, Manager, State, ipc::Channel};
use tokio_util::sync::CancellationToken;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Failure {
    Network,
    Limited,
    Incomplete,
    Invalid,
    Changed,
    Unsupported,
    Busy,
    InUse,
    Cancelled,
    Install,
}

type Result<T> = std::result::Result<T, Failure>;

#[derive(Clone, Serialize)]
#[serde(tag = "stage", content = "percent", rename_all = "camelCase")]
pub(crate) enum Progress {
    Downloading(u64),
    Verifying,
    Installing,
}

#[derive(Default)]
enum Phase {
    #[default]
    Idle,
    Downloading(CancellationToken),
    Installing,
}

#[derive(Default)]
pub(crate) struct Updates(Mutex<Phase>);

impl Updates {
    pub(crate) fn in_progress(&self) -> bool {
        self.0
            .lock()
            .is_ok_and(|phase| !matches!(*phase, Phase::Idle))
    }

    fn start(&self) -> Result<CancellationToken> {
        let mut phase = self.0.lock().map_err(|_| Failure::Busy)?;
        if !matches!(*phase, Phase::Idle) {
            return Err(Failure::Busy);
        }
        let token = CancellationToken::new();
        *phase = Phase::Downloading(token.clone());
        Ok(token)
    }

    fn cancel(&self) {
        if let Ok(phase) = self.0.lock()
            && let Phase::Downloading(token) = &*phase
        {
            token.cancel();
        }
    }

    // Cancellation and the handoff to the OS installer are mutually exclusive.
    fn commit(&self) -> Result<()> {
        let mut phase = self.0.lock().map_err(|_| Failure::Busy)?;
        if !matches!(&*phase, Phase::Downloading(token) if !token.is_cancelled()) {
            return Err(Failure::Cancelled);
        }
        *phase = Phase::Installing;
        Ok(())
    }

    fn reset(&self) {
        if let Ok(mut phase) = self.0.lock() {
            *phase = Phase::Idle;
        }
    }
}

#[tauri::command]
pub(crate) async fn check_update(app: AppHandle) -> Result<Option<github::Offer>> {
    github::latest(&github::client()?, &app).await
}

#[tauri::command]
pub(crate) fn open_release() -> Result<()> {
    open::that_detached(format!("{}/latest", github::RELEASES)).map_err(|_| Failure::Network)
}

#[tauri::command]
pub(crate) fn cancel_update(updates: State<'_, Updates>) {
    updates.cancel();
}

fn idle(guard: &ExitGuard, jobs: &Jobs) -> Result<()> {
    if guard.unsaved.load(Ordering::SeqCst)
        || guard.asking.load(Ordering::SeqCst)
        || !jobs.lock().is_ok_and(|jobs| jobs.is_empty())
    {
        return Err(Failure::Busy);
    }
    Ok(())
}

fn installed_app() -> bool {
    // Never allow the updater to exchange an unbundled executable's parent.
    if cfg!(debug_assertions) {
        return false;
    }
    #[cfg(target_os = "macos")]
    {
        std::env::current_exe().is_ok_and(|path| {
            path.ends_with("Contents/MacOS/dbtool")
                && path
                    .ancestors()
                    .nth(3)
                    .and_then(|p| p.extension())
                    .is_some_and(|ext| ext == "app")
                && !path
                    .components()
                    .any(|p| p.as_os_str() == "AppTranslocation")
        })
    }
    #[cfg(windows)]
    {
        matches!(
            tauri::utils::platform::bundle_type(),
            Some(tauri::utils::config::BundleType::Nsis)
        )
    }
}

async fn apply(
    app: &AppHandle,
    version: &str,
    progress: Channel<Progress>,
    updates: &Updates,
) -> Result<()> {
    let guard = app.state::<ExitGuard>();
    let jobs = app.state::<Jobs>();
    idle(&guard, &jobs)?;
    let (update, bytes) = github::download(app, version, &progress).await?;
    idle(&guard, &jobs)?;
    updates.commit()?;
    progress
        .send(Progress::Installing)
        .map_err(|_| Failure::Cancelled)?;
    app.state::<crate::Lan>().stop();
    let _gate = tauri::async_runtime::spawn_blocking(mcp::disconnect)
        .await
        .map_err(|_| Failure::Install)??;
    idle(&guard, &jobs)?;
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|_| Failure::Install)?
        .map_err(|_| Failure::Install)?;
    // NSIS takes over and restarts the app itself on Windows.
    #[cfg(target_os = "macos")]
    app.request_restart();
    Ok(())
}

#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
    version: String,
    progress: Channel<Progress>,
) -> Result<()> {
    if !installed_app() {
        return Err(Failure::Unsupported);
    }
    let updates = app.state::<Updates>();
    let token = updates.start()?;
    let result = tokio::select! {
        biased;
        _=token.cancelled()=>Err(Failure::Cancelled),
        result=apply(&app,&version,progress,&updates)=>result,
    };
    if result.is_err() {
        updates.reset();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_has_a_single_owner_and_a_cancellation_boundary() {
        let updates = Updates::default();
        updates.cancel();
        let token = updates.start().unwrap();
        assert!(updates.in_progress());
        assert!(matches!(updates.start(), Err(Failure::Busy)));
        updates.cancel();
        assert!(token.is_cancelled());
        assert_eq!(updates.commit(), Err(Failure::Cancelled));
        updates.reset();
        assert!(!updates.in_progress());

        let install = updates.start().unwrap();
        updates.commit().unwrap();
        updates.cancel();
        assert!(!install.is_cancelled());
        assert!(updates.in_progress());
        assert!(matches!(updates.start(), Err(Failure::Busy)));
    }

    #[test]
    fn installation_waits_for_saved_work_and_completed_jobs() {
        let guard = ExitGuard::default();
        let jobs = Jobs::default();
        guard.unsaved.store(true, Ordering::SeqCst);
        assert_eq!(idle(&guard, &jobs), Err(Failure::Busy));
        guard.unsaved.store(false, Ordering::SeqCst);
        guard.asking.store(true, Ordering::SeqCst);
        assert_eq!(idle(&guard, &jobs), Err(Failure::Busy));
        guard.asking.store(false, Ordering::SeqCst);
        let (sender, _receiver) = tokio::sync::oneshot::channel();
        jobs.lock().unwrap().insert("query".into(), sender);
        assert_eq!(idle(&guard, &jobs), Err(Failure::Busy));
        jobs.lock().unwrap().clear();
        assert_eq!(idle(&guard, &jobs), Ok(()));
    }
}
