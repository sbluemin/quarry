//! Stdio test transport for dev/ui-fixture.mjs. No socket or Tauri app is
//! launched. Only built-in demo profiles in a fresh per-process store may run.
use anyhow::{Context, Result, bail, ensure};
use dbtool_lib::{
    dispatch,
    model::{Profile, Request},
    store::{Store, validate},
};
use serde_json::{Value, json};
use std::{collections::HashMap, env, fs};
use tokio::{
    io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader},
    sync::oneshot,
    task::JoinSet,
};
use uuid::Uuid;

#[derive(Default)]
struct Jobs {
    tasks: JoinSet<(u64, String, Result<Value>)>,
    cancel: HashMap<String, oneshot::Sender<()>>,
}

fn demo(store: &Store, id: &str) -> Result<Profile> {
    ensure!(id.starts_with("demo-"), "Docker demo connections only");
    Ok(store.find(id)?.clone())
}

// Synchronous operations preserve command arrival order. Database work runs
// separately so that a long-running statement can be cancelled over stdin.
fn accept(store: &mut Store, jobs: &mut Jobs, seq: u64, input: &Value) -> Result<Option<Value>> {
    let args = &input["args"];
    let id = args["id"].as_str().unwrap_or_default();
    let cmd = input["command"].as_str().context("Missing command")?;
    let result = match cmd {
        "profiles" => json!(store.profiles),
        "startup" => json!([store.profiles, false]),
        "add_demos" => {
            store.add_demos()?;
            json!(store.profiles)
        }
        "remove_profile" => {
            demo(store, id)?;
            store.remove(id)?;
            Value::Null
        }
        "save_profile" => {
            let p: Profile = serde_json::from_value(args["profile"].clone())?;
            demo(store, &p.id)?;
            ensure!(args["password"].is_null(), "Demo passwords are fixed");
            // Store::save checks that all endpoint and TLS fields are unchanged.
            json!(store.save(p, None)?)
        }
        "cancel" => {
            let job = args["job"].as_str().context("Missing job")?;
            if let Some(tx) = jobs.cancel.remove(job) {
                let _ = tx.send(());
            }
            Value::Null
        }
        "run" | "test_profile" | "export_all" => {
            let (p, request) = if cmd != "test_profile" {
                (
                    demo(store, id)?,
                    serde_json::from_value(args["request"].clone())?,
                )
            } else {
                let p: Profile = serde_json::from_value(args["profile"].clone())?;
                validate(&p)?;
                demo(store, &p.id)?;
                ensure!(args["password"].is_null(), "Demo passwords are fixed");
                (
                    p,
                    Request {
                        action: "test".into(),
                        ..Request::default()
                    },
                )
            };
            // Also checks the endpoint against the built-in loopback address and
            // port. The demo branch of Store::password never opens Keychain.
            let secret = store.password(&p)?;
            let job = args["job"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| seq.to_string());
            ensure!(!jobs.cancel.contains_key(&job), "Duplicate job");
            let (tx, rx) = oneshot::channel();
            jobs.cancel.insert(job.clone(), tx);
            let export = (cmd == "export_all")
                .then(|| args["format"].as_str().unwrap_or_default().to_string());
            jobs.tasks.spawn(async move {
                let result = if let Some(format) = export {
                    let write = async {
                        // Never accept a filesystem path from the test page.
                        let dir = tempfile::tempdir()?;
                        let file = dir.path().join("test-export");
                        let n = dbtool_lib::export::save(&p, &secret, request, &format, &file, &|_| {}).await?;
                        Ok(json!(n))
                    };
                    tokio::select! {
                        _ = rx => Ok(Value::Null),
                        result = write => result,
                    }
                } else {
                    tokio::select! {
                        _ = rx => Err(anyhow::anyhow!("응답 대기를 취소했습니다. 변경 명령은 서버에서 결과를 확인하세요.")),
                        out = dispatch(&p, &secret, request) => out.map(|v| json!(v)),
                    }
                };
                (seq, job, result)
            });
            return Ok(None);
        }
        _ => bail!("Unsupported bridge command"),
    };
    Ok(Some(result))
}

async fn serve(mut store: Store) -> Result<()> {
    let mut input = BufReader::new(io::stdin()).lines();
    let mut output = io::stdout();
    let mut jobs = Jobs::default();
    let mut eof = false;
    while !eof || !jobs.tasks.is_empty() {
        let (seq, result) = tokio::select! {
            line = input.next_line(), if !eof => {
                let Some(line) = line? else {
                    eof = true;
                    continue;
                };
                let input: Value = serde_json::from_str(&line)?;
                let seq = input["seq"].as_u64().context("Missing seq")?;
                match accept(&mut store, &mut jobs, seq, &input) {
                    Ok(None) => continue,
                    Ok(Some(value)) => (seq, Ok(value)),
                    Err(error) => (seq, Err(error)),
                }
            }
            job = jobs.tasks.join_next(), if !jobs.tasks.is_empty() => {
                let (seq, job, result) = job.context("Missing job result")??;
                jobs.cancel.remove(&job);
                (seq, result)
            }
        };
        let reply = match result {
            Ok(value) => json!({"seq":seq, "value":value}),
            Err(error) => json!({"seq":seq, "error":dbtool_lib::ui_error(error)}),
        };
        let mut bytes = serde_json::to_vec(&reply)?;
        bytes.push(b'\n');
        output.write_all(&bytes).await?;
        output.flush().await?;
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let path = env::temp_dir().join(format!("quarry-ui-{}", Uuid::new_v4()));
    fs::create_dir(&path)?;
    let result = serve(Store::open(path.clone())?).await;
    fs::remove_dir_all(path)?;
    result
}
