//! Stateless Redis requests. The same async client handles key routing for reads
//! and edits. Only SCAN needs explicit, per-primary dispatch in cluster mode.
mod console;
mod edit;
mod keys;

use crate::model::{Column, DbObject, Engine, Output, Profile, Request};
use anyhow::{Context, Result, bail, ensure};
use redis::{
    Client, Cmd, ConnectionAddr, FromRedisValue, IntoConnectionInfo, RedisConnectionInfo,
    Value as Reply, aio::MultiplexedConnection, cluster::ClusterClientBuilder,
    cluster_async::ClusterConnection, cmd, from_redis_value,
};
use std::time::Duration;

pub use console::is_read_query;

enum Session {
    Standalone(MultiplexedConnection),
    Cluster(ClusterConnection),
}

// Bound the webview payload before binary-to-hex conversion or JSON expansion.
// Console commands may have already taken effect before the response is read.
fn response<T: FromRedisValue>(raw: Reply) -> Result<T> {
    fn size(reply: &Reply) -> usize {
        16 + match reply {
            Reply::BulkString(bytes) => bytes.len(),
            Reply::SimpleString(text) | Reply::VerbatimString { text, .. } => text.len(),
            Reply::Array(items) | Reply::Set(items) | Reply::Push { data: items, .. } => {
                items.iter().map(size).sum()
            }
            Reply::Map(items) => items.iter().map(|(k, v)| size(k) + size(v)).sum(),
            Reply::Attribute { data, .. } => size(data),
            _ => 0,
        }
    }
    ensure!(
        size(&raw) <= 16 * 1024 * 1024,
        "Redis 응답이 16 MiB를 초과합니다. 조회 범위를 줄이세요. 변경 명령은 이미 적용됐을 수 있습니다."
    );
    Ok(from_redis_value(raw)?)
}

impl Session {
    async fn connect(p: &Profile, password: &str, database: &str) -> Result<Self> {
        let db = if database.is_empty() {
            0
        } else {
            database
                .parse::<u32>()
                .context("Redis DB 번호를 입력해 주세요.")?
        };
        let host = p
            .host
            .strip_prefix('[')
            .and_then(|s| s.strip_suffix(']'))
            .unwrap_or(&p.host)
            .to_string();
        let addr = if p.tls {
            ConnectionAddr::TcpTls {
                host,
                port: p.port,
                insecure: p.trust_cert,
                tls_params: None,
            }
        } else {
            ConnectionAddr::Tcp(host, p.port)
        };
        let mut auth = RedisConnectionInfo::default().set_db(i64::from(db));
        if !p.username.is_empty() {
            auth = auth.set_username(&p.username);
        }
        if !password.is_empty() || !p.username.is_empty() {
            auth = auth.set_password(password);
        }
        let info = addr.into_connection_info()?.set_redis_settings(auth);
        if p.engine == Engine::RedisCluster {
            ensure!(db == 0, "Redis Cluster는 DB 0만 지원합니다.");
            let client = ClusterClientBuilder::new([info])
                .connection_timeout(Duration::from_secs(5))
                .retries(2)
                .build()?;
            Ok(Self::Cluster(client.get_async_connection().await?))
        } else {
            let client = Client::open(info)?;
            Ok(Self::Standalone(
                client.get_multiplexed_async_connection().await?,
            ))
        }
    }

    // Clones multiplex requests over the same socket(s), including parallel
    // TYPE lookups which can span many hash slots.
    async fn query<T: FromRedisValue>(&self, command: &Cmd) -> Result<T> {
        response(match self {
            Self::Standalone(c) => command.query_async(&mut c.clone()).await?,
            Self::Cluster(c) => command.query_async(&mut c.clone()).await?,
        })
    }

    async fn databases(&self) -> Result<Output> {
        let mut output = Output::default();
        let dbs = match self {
            Self::Cluster(_) => vec![0],
            Self::Standalone(c) => {
                use redis::aio::ConnectionLike;
                let count: Result<Vec<String>> =
                    self.query(cmd("CONFIG").arg("GET").arg("databases")).await;
                match count.ok().and_then(|v| v.get(1)?.parse::<i64>().ok()) {
                    Some(n @ 1..=4096) => (0..n).collect(),
                    // Managed Redis often disables CONFIG. Keep access to the
                    // actual selected DB without guessing the configured range.
                    _ => vec![c.get_db()],
                }
            }
        };
        output.objects = dbs
            .into_iter()
            .map(|i| DbObject {
                name: i.to_string(),
                kind: "database".into(),
                ..Default::default()
            })
            .collect();
        Ok(output)
    }
}

fn columns(names: &[&str]) -> Vec<Column> {
    names
        .iter()
        .map(|name| Column {
            name: name.to_string(),
            kind: match *name {
                "index" => "integer",
                "score" => "double",
                "fields" => "json",
                _ => "string",
            }
            .into(),
            ..Default::default()
        })
        .collect()
}

pub(crate) async fn export(
    p: &Profile,
    password: &str,
    mut r: Request,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    ensure!(
        r.action == "browse",
        "Redis 전체 내보내기는 키의 데이터 탭에서 사용할 수 있습니다."
    );
    let session = Session::connect(p, password, &r.database).await?;
    let mut expected = None;
    loop {
        let page = keys::browse(&session, &r, false).await?;
        let metadata = &page.documents[0];
        let kind = metadata["type"]
            .as_str()
            .context("키 유형을 확인할 수 없습니다.")?;
        let size = metadata["size"]
            .as_u64()
            .context("키 크기를 확인할 수 없습니다.")?;
        let count = if kind == "string" { 1 } else { size };
        let changed = "내보내기 도중 키가 변경되었습니다. 다시 시도하세요.";
        if let Some((ref initial, total)) = expected {
            ensure!(initial == kind && total == count, changed);
        } else {
            expected = Some((kind.to_owned(), count));
            writer
                .columns(page.columns.into_iter().map(|c| (c.name, false)).collect())
                .await?;
        }
        r.offset += page.rows.len();
        ensure!(r.offset as u64 <= count, changed);
        for row in page.rows {
            writer.row(row).await?;
        }
        if !page.more {
            ensure!(r.offset as u64 == count, changed);
            return Ok(());
        }
        if !page.cursor.is_empty() {
            ensure!(r.cursor != page.cursor, changed);
            r.cursor = page.cursor;
        }
    }
}

pub async fn run(p: &Profile, password: &str, r: &Request) -> Result<Output> {
    let write = matches!(
        r.action.as_str(),
        "insert" | "update" | "delete" | "removeEntry"
    ) || (r.action == "execute" && !is_read_query(&r.query));
    ensure!(
        !write || (!p.read_only && r.confirmed),
        "쓰기 권한과 실행 확인이 필요합니다."
    );
    let database = if r.database.is_empty() {
        &p.database
    } else {
        &r.database
    };
    let session = Session::connect(p, password, database).await?;
    match r.action.as_str() {
        "test" => {
            session.query::<redis::Value>(&cmd("PING")).await?;
            let info: Result<String> = session.query(cmd("INFO").arg("server")).await;
            let version = info
                .as_deref()
                .ok()
                .and_then(|s| {
                    s.lines()
                        .find_map(|line| line.strip_prefix("redis_version:"))
                })
                .unwrap_or("");
            let name = if p.engine == Engine::RedisCluster {
                "Redis Cluster"
            } else {
                "Redis"
            };
            Ok(Output {
                message: format!("{name} {version}").trim().to_owned(),
                ..Default::default()
            })
        }
        "databases" => session.databases().await,
        "objects" => keys::scan(&session, r).await,
        "describe" | "browse" => {
            keys::browse(&session, r, !p.read_only && r.action == "browse").await
        }
        "insert" | "update" | "delete" => edit::apply(&session, r).await,
        "removeEntry" => edit::remove_entry(&session, r).await,
        "execute" => console::execute(&session, r).await,
        _ => bail!("지원하지 않는 Redis 작업입니다."),
    }
}
