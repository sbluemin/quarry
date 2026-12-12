use super::{Output, Request, Session};
use anyhow::{Context, Result, bail, ensure};
use redis::cmd;
use serde_json::Value;

// Keep the existence/type check, write and optional TTL in one single-key Lua
// script, including on Cluster. Only Rust-selected command names are passed.
// Key names, fields and values are always opaque RESP arguments.
const APPLY: &str = r#"
local key, op, expected, ttl, command = KEYS[1], ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local current = redis.call('TYPE', key).ok
if op == 'insert' then
  if current ~= 'none' then return redis.error_reply('ERR Key already exists') end
else
  if current == 'none' then return redis.error_reply('ERR Key expired or deleted') end
  if expected ~= '' and current ~= expected then
    return redis.error_reply('WRONGTYPE Key type changed, refresh before editing')
  end
end
if command ~= '' then redis.call(command, key, unpack(ARGV, 5)) end
if ttl == '-1' then redis.call('PERSIST', key)
elseif ttl ~= '' then redis.call('EXPIRE', key, ttl) end
return 1
"#;

pub(super) async fn apply(session: &Session, r: &Request) -> Result<Output> {
    ensure!(!r.object.is_empty(), "키 이름을 입력해 주세요.");
    if r.action == "delete" {
        let affected: u64 = session.query(cmd("DEL").arg(&r.object)).await?;
        return Ok(Output {
            affected: Some(affected),
            ..Default::default()
        });
    }
    let data = &r.data;
    let text = |key: &str| {
        data.get(key)
            .and_then(Value::as_str)
            .with_context(|| format!("{key} 문자열이 필요합니다."))
    };
    let ttl = match data.get("ttl") {
        None | Some(Value::Null) => String::new(),
        Some(t) => {
            let n = t.as_i64().context("TTL은 초 단위의 정수입니다.")?;
            ensure!(
                n == -1 || (1..=9_000_000_000_000).contains(&n),
                "TTL은 양수 또는 -1(만료 없음)이어야 합니다."
            );
            n.to_string()
        }
    };
    let mut command = cmd("EVAL");
    let ttl_only = r.action == "update" && !ttl.is_empty() && data.get("value").is_none();
    let kind = if ttl_only {
        data["type"].as_str().unwrap_or("")
    } else {
        text("type")?
    };
    command
        .arg(APPLY)
        .arg(1)
        .arg(&r.object)
        .arg(&r.action)
        .arg(kind)
        .arg(ttl);
    if ttl_only {
        command.arg("");
    } else {
        let value = text("value")?;
        match kind {
            "string" => command.arg("SET").arg(value).arg("KEEPTTL"),
            "hash" => command.arg("HSET").arg(text("field")?).arg(value),
            "list" => match data.get("index") {
                None | Some(Value::Null) => command.arg("RPUSH").arg(value),
                Some(i) => {
                    ensure!(
                        r.action == "update",
                        "새 목록에는 인덱스를 지정할 수 없습니다."
                    );
                    command
                        .arg("LSET")
                        .arg(i.as_i64().context("목록 인덱스가 올바르지 않습니다.")?)
                        .arg(value)
                }
            },
            "set" => command.arg("SADD").arg(value),
            "zset" => {
                let score = data["score"]
                    .as_f64()
                    .context("점수를 숫자로 입력해 주세요.")?;
                command.arg("ZADD").arg(score).arg(value)
            }
            "stream" => command.arg("XADD").arg("*").arg(text("field")?).arg(value),
            _ => bail!("지원하지 않는 Redis 키 형식입니다."),
        };
    }
    let affected: u64 = session.query(&command).await?;
    Ok(Output {
        affected: Some(affected),
        ..Default::default()
    })
}
