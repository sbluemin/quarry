use super::{Output, Request, Session};
use anyhow::{Context, Result, bail, ensure};
use redis::cmd;
use serde_json::Value;

fn append_bytes(command: &mut redis::Cmd, value: &Value) -> Result<()> {
    if let Some(s) = value.as_str() {
        command.arg(s);
    } else {
        let hex = value["$binaryHex"]
            .as_str()
            .context("원래 값을 확인할 수 없습니다.")?;
        ensure!(
            hex.len() % 2 == 0 && hex.is_ascii(),
            "잘못된 이진 데이터입니다."
        );
        command.arg(
            (0..hex.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
                .collect::<Result<Vec<_>, _>>()?,
        );
    }
    Ok(())
}

fn deadline(data: &Value) -> Result<String> {
    match data.get("expiresAt") {
        None => Ok(String::new()),
        Some(value) => Ok(value
            .as_i64()
            .filter(|n| (-1..=9_007_199_254_740_991).contains(n))
            .context("만료 시각을 확인할 수 없습니다. 다시 조회하세요.")?
            .to_string()),
    }
}

// The editor sends the same bounded rows it rendered, never a list of commands.
fn guarded_delete(r: &Request) -> Result<redis::Cmd> {
    let original = &r.original;
    let kind = original["type"].as_str().unwrap_or_default();
    let size = original["size"]
        .as_u64()
        .context("키 크기를 확인할 수 없습니다.")?;
    let rows = original["rows"]
        .as_array()
        .context("조회한 값이 필요합니다.")?;
    ensure!(
        rows.len() <= 1000 && (!rows.is_empty() || (size == 0 && kind == "stream")),
        "항목이 있는 페이지에서 키를 삭제하세요."
    );
    let mut command = cmd("EVAL");
    command
        .arg(concat!(
            include_str!("snapshot.lua"),
            "\n",
            include_str!("delete_key.lua")
        ))
        .arg(1)
        .arg(&r.object)
        .arg(kind)
        .arg(size);
    for (index, row) in rows.iter().enumerate() {
        match kind {
            "string" | "set" => append_bytes(&mut command, &row[0])?,
            "list" => {
                let first = rows[0][0].as_u64().context("목록 인덱스가 필요합니다.")?;
                if index == 0 {
                    command.arg(first);
                }
                ensure!(
                    row[0].as_u64() == first.checked_add(index as u64),
                    "목록 순서를 확인하세요."
                );
                append_bytes(&mut command, &row[1])?;
            }
            "hash" | "zset" => {
                append_bytes(&mut command, &row[0])?;
                if kind == "zset" && row[1].is_number() {
                    command.arg(row[1].to_string());
                } else {
                    append_bytes(&mut command, &row[1])?;
                }
            }
            "stream" => {
                let fields = row[1].as_array().context("스트림 필드를 확인하세요.")?;
                command
                    .arg(row[0].as_str().context("스트림 ID를 확인하세요.")?)
                    .arg(fields.len() * 2);
                for pair in fields {
                    append_bytes(&mut command, &pair[0])?;
                    append_bytes(&mut command, &pair[1])?;
                }
            }
            _ => bail!("키 유형을 확인하세요."),
        }
    }
    command
        .arg(deadline(original)?)
        .arg(original["digest"].as_str().unwrap_or_default());
    Ok(command)
}

// Removing the last member also deletes the key. Check membership, value
// and cardinality together, even when the grid only contains one SCAN page.
const REMOVE_ENTRY: &str = r#"
local key, kind, member, expected = KEYS[1], ARGV[1], ARGV[2], ARGV[3]
if redis.call('TYPE', key).ok ~= kind then return 0 end
if kind == 'hash' then
  if redis.call('HGET', key, member) ~= expected then return 0 end
  if redis.call('HLEN', key) <= 1 then return -1 end
  return redis.call('HDEL', key, member)
elseif kind == 'zset' then
  local score = redis.call('ZSCORE', key, member)
  if not score or (score ~= expected and not
    (tonumber(score) and tonumber(score) == tonumber(expected))) then return 0 end
  if redis.call('ZCARD', key) <= 1 then return -1 end
  return redis.call('ZREM', key, member)
elseif kind == 'set' then
  if redis.call('SISMEMBER', key, member) == 0 then return 0 end
  if redis.call('SCARD', key) <= 1 then return -1 end
  return redis.call('SREM', key, member)
end
return 0
"#;

pub(super) async fn remove_entry(session: &Session, r: &Request) -> Result<Output> {
    ensure!(!r.object.is_empty(), "키 이름을 입력해 주세요.");
    let kind = r.data["type"].as_str().unwrap_or_default();
    let old = &r.original;
    let (field, expected) = match kind {
        "hash" => (
            "field",
            old["value"]
                .as_str()
                .context("원래 필드 값이 필요합니다.")?
                .to_owned(),
        ),
        "set" => ("member", String::new()),
        "zset" => (
            "member",
            match &old["score"] {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => bail!("원래 점수가 필요합니다."),
            },
        ),
        _ => bail!("이 유형은 개별 항목을 삭제할 수 없습니다."),
    };
    let member = old[field]
        .as_str()
        .context("삭제할 항목의 원본이 필요합니다.")?;
    let removed: i64 = session
        .query(
            cmd("EVAL")
                .arg(REMOVE_ENTRY)
                .arg(1)
                .arg(&r.object)
                .arg(kind)
                .arg(member)
                .arg(expected),
        )
        .await?;
    ensure!(
        removed != -1,
        "마지막 항목은 키와 함께 삭제됩니다. 키를 지우려면 ‘키 전체 삭제’를 사용하세요."
    );
    ensure!(
        removed == 1,
        "키 또는 항목이 변경되었습니다. 새로고침 후 확인하세요."
    );
    Ok(Output {
        affected: Some(1),
        ..Default::default()
    })
}

// Keep the existence/type check, write and optional TTL in one single-key Lua
// script, including on Cluster. Only Rust-selected command names are passed.
// Key names, fields and values are always opaque RESP arguments.
const APPLY: &str = concat!(
    include_str!("snapshot.lua"),
    r#"
local key, op, expected = KEYS[1], ARGV[1], ARGV[2]
local ttl, original, command = ARGV[3], ARGV[4], ARGV[5]
local expiry = table.remove(ARGV)
local current = redis.call('TYPE', key).ok
if op == 'insert' then
  if current ~= 'none' then return redis.error_reply('ERR Key already exists') end
else
  if current == 'none' then return redis.error_reply('ERR Key expired or deleted') end
  if expected ~= '' and current ~= expected then
    return redis.error_reply('WRONGTYPE Key type changed, refresh before editing')
  end
end
-- Check position before accepting any value or deadline change. For small
-- lists, mask only the edited slot with its value at browse time. A change to
-- that slot alone still goes through the regular conflict review below.
if op == 'compare' and command == 'LSET' then
  if redis.call('LLEN', key) ~= tonumber(table.remove(ARGV)) then return -2 end
  local digest = table.remove(ARGV)
  if digest ~= '' then
    if not bounded(key, 'list') then return -2 end
    local items = redis.call('LRANGE', key, 0, -1)
    local base = original
    if table.remove(ARGV) == '1' then base = table.remove(ARGV) end
    items[tonumber(ARGV[6])+1] = base
    if list_digest(items) ~= digest then return -2 end
  end
  local nearby = tonumber(table.remove(ARGV))
  for _ = 1, nearby do
    local value = table.remove(ARGV)
    local index = table.remove(ARGV)
    if redis.call('LINDEX', key, index) ~= value then return -2 end
  end
end
-- Compare an absolute timestamp when changing the expiry. Keeping it is
-- deliberately independent of concurrent changes to the key's lifetime.
local timing
if op ~= 'insert' and ttl ~= '' and expiry ~= '' then
  if expiry ~= '-1' or redis.call('PTTL', key) ~= -1 then
    local deadline = redis.call('PEXPIRETIME', key)
    if deadline ~= tonumber(expiry) then
      timing = {deadline, redis.call('TTL', key)}
    end
  end
end
-- Return both conflicts from this snapshot, never a second client-side
-- read between the expiry check and the entry check.
local function conflict(value)
  if timing then return {timing[1], timing[2], value} end
  return value
end
-- Only compare the entry being edited. A change to another field or
-- the natural countdown of the key must not reject this edit.
if op == 'add' then
  local old
  if command == 'HSET' then old = redis.call('HGET', key, ARGV[6])
  elseif command == 'ZADD' then old = redis.call('ZSCORE', key, ARGV[7])
  elseif command == 'SADD' and redis.call('SISMEMBER', key, ARGV[6]) == 1 then return -1 end
  if old then
    if #old <= 524288 then return conflict(old) end
    return -1
  end
elseif op == 'compare' then
  local old
  if command == 'SET' then old = redis.call('GET', key)
  elseif command == 'HSET' then old = redis.call('HGET', key, ARGV[6])
  elseif command == 'LSET' then old = redis.call('LINDEX', key, ARGV[6])
  elseif command == 'ZADD' then old = redis.call('ZSCORE', key, ARGV[7]) end
  if not old or (old ~= original and not (
    command == 'ZADD' and tonumber(old) and tonumber(old) == tonumber(original)
  )) then
    if old and #old <= 524288 then return conflict(old) end
    return 0
  end
end
if timing then return timing end
if command ~= '' then redis.call(command, key, unpack(ARGV, 6)) end
if ttl == '-1' then redis.call('PERSIST', key)
elseif ttl ~= '' then redis.call('EXPIRE', key, ttl) end
return 1
"#
);

// Validate the requested position/identity as well as the previous value.
fn original_value(r: &Request, kind: &str) -> Result<String> {
    let original = &r.original;
    let same_target = match kind {
        "string" => true,
        "hash" => original["field"].is_string() && original["field"] == r.data["field"],
        "list" => original["index"].is_u64() && original["index"] == r.data["index"],
        "zset" => original["member"].is_string() && original["member"] == r.data["value"],
        _ => false,
    };
    ensure!(same_target, "수정할 항목이 원본과 다릅니다.");
    let field = if kind == "zset" { "score" } else { "value" };
    match &original[field] {
        Value::String(value) => Ok(value.clone()),
        Value::Number(value) if kind == "zset" => Ok(value.to_string()),
        _ => bail!("수정할 항목의 원본을 확인할 수 없습니다."),
    }
}

pub(super) async fn apply(session: &Session, r: &Request) -> Result<Output> {
    ensure!(!r.object.is_empty(), "키 이름을 입력해 주세요.");
    if r.action == "delete" {
        let affected: u64 = if r.original.is_null() {
            session.query(cmd("DEL").arg(&r.object)).await?
        } else {
            let removed: i64 = session.query(&guarded_delete(r)?).await?;
            ensure!(
                removed != -1,
                "만료 시간이 변경되어 키를 삭제하지 않았습니다. 닫으면 다시 조회합니다."
            );
            ensure!(
                removed == 1,
                "조회 후 키가 변경되었거나 만료되어 삭제하지 않았습니다. 닫으면 다시 조회합니다."
            );
            1
        };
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
    let compare = r.action == "update" && !ttl_only && !r.original.is_null();
    let add_only = data.get("onlyIfAbsent") == Some(&Value::Bool(true));
    if add_only {
        ensure!(
            r.action == "update"
                && !compare
                && !ttl_only
                && matches!(kind, "hash" | "set" | "zset"),
            "새 필드 또는 멤버를 추가할 때만 사용할 수 있습니다."
        );
    }
    let original = if compare {
        original_value(r, kind)?
    } else {
        String::new()
    };
    command
        .arg(APPLY)
        .arg(1)
        .arg(&r.object)
        .arg(if compare {
            "compare"
        } else if add_only {
            "add"
        } else {
            &r.action
        })
        .arg(kind)
        .arg(ttl)
        .arg(original);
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
    if compare && kind == "list" {
        let index = r.original["index"]
            .as_u64()
            .context("목록 인덱스가 필요합니다.")?;
        let size = r.original["size"]
            .as_u64()
            .context("목록 길이를 다시 조회하세요.")?;
        ensure!(index < size, "목록 위치를 다시 확인하세요.");
        let nearby = r.original["nearby"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        ensure!(nearby.len() <= 6, "목록 비교 범위를 확인하세요.");
        for row in nearby {
            let pos = row[0].as_u64().context("주변 항목의 위치를 확인하세요.")?;
            let value = row[1].as_str().context("주변 항목을 다시 확인하세요.")?;
            ensure!(
                pos < size && pos != index && pos.abs_diff(index) < 1000 && value.len() <= 4096,
                "목록 비교 범위를 확인하세요."
            );
            command.arg(pos).arg(value);
        }
        command.arg(nearby.len());
        let digest = r.original["digest"].as_str().unwrap_or_default();
        if !digest.is_empty() {
            ensure!(
                digest.len() == 40 && size <= 1000,
                "목록을 다시 조회하세요."
            );
            if let Some(base) = r.original["snapshotValue"].as_str() {
                command.arg(base).arg(1);
            } else {
                command.arg(0);
            }
        }
        command.arg(digest).arg(size);
    }
    command.arg(deadline(data)?);
    let reply: redis::Value = session.query(&command).await?;
    if matches!(reply, redis::Value::Int(-2)) {
        return Err(crate::model::EditConflict(serde_json::json!({"listMoved": true})).into());
    }
    let key = if kind == "zset" { "score" } else { "value" };
    if let redis::Value::Array(values) = &reply
        && let [
            redis::Value::Int(expires_at),
            redis::Value::Int(ttl),
            entry @ ..,
        ] = values.as_slice()
    {
        ensure!(
            (-1..=9_007_199_254_740_991).contains(expires_at),
            "만료 시각이 변경됐습니다. 다시 조회하세요."
        );
        let mut current = serde_json::json!({
            "expiresAt": expires_at, "ttl": ttl,
        });
        if !entry.is_empty() {
            let [redis::Value::BulkString(bytes)] = entry else {
                bail!("항목이 변경됐습니다. 다시 조회하세요.");
            };
            current[key] = Value::from(
                std::str::from_utf8(bytes)
                    .context("바이너리 값으로 변경됐습니다. 다시 조회하세요.")?,
            );
        }
        return Err(crate::model::EditConflict(current).into());
    }
    // Lua integers signal success or a missing entry. A bulk string is
    // the exact conflicting value observed atomically (including "0"/"1").
    if let redis::Value::BulkString(bytes) = &reply
        && let Ok(current) = std::str::from_utf8(bytes)
    {
        return Err(crate::model::EditConflict(serde_json::json!({(key):current})).into());
    }
    if add_only && kind == "set" && matches!(reply, redis::Value::Int(-1)) {
        return Err(crate::model::EditConflict(serde_json::json!({"memberExists": true})).into());
    }
    if add_only && !matches!(reply, redis::Value::Int(1)) {
        bail!("같은 항목이 이미 있습니다. 값과 만료 시간을 변경하지 않았습니다.");
    }
    ensure!(
        matches!(reply, redis::Value::Int(1)),
        "조회 후 값이 변경되었거나 항목이 삭제됐습니다. 새로고침 후 다시 확인하세요."
    );
    Ok(Output {
        affected: Some(1),
        ..Default::default()
    })
}
