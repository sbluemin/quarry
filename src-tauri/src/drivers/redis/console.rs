use super::{Output, Request, Session, columns, keys::pairs};
use anyhow::{Result, bail, ensure};
use redis::{Value as Reply, cmd};
use serde_json::{Value, json};

/// Parse a single command. Validation and actual execution both use this
/// function, and every argument goes through RESP framing, never inline mode.
fn parse(input: &str) -> Result<(String, Vec<Vec<u8>>)> {
    let mut args = Vec::new();
    let mut bytes = input.trim().bytes().peekable();
    while let Some(&next) = bytes.peek() {
        if matches!(next, b' ' | b'\t') {
            bytes.next();
            continue;
        }
        ensure!(
            !matches!(next, b'\r' | b'\n'),
            "Redis 명령을 하나씩 실행해 주세요."
        );
        let quote = if matches!(next, b'\'' | b'"') {
            bytes.next()
        } else {
            None
        };
        let mut arg = Vec::new();
        loop {
            let Some(c) = bytes.next() else {
                ensure!(quote.is_none(), "따옴표가 닫히지 않았습니다.");
                break;
            };
            if quote == Some(c) {
                ensure!(
                    bytes.peek().is_none_or(|b| matches!(*b, b' ' | b'\t')),
                    "따옴표 뒤에 공백이 필요합니다."
                );
                break;
            }
            if quote.is_none() {
                ensure!(
                    !matches!(c, b'\r' | b'\n'),
                    "Redis 명령을 하나씩 실행해 주세요."
                );
                if matches!(c, b' ' | b'\t') {
                    break;
                }
            }
            if c != b'\\' || quote.is_none() {
                arg.push(c);
                continue;
            }
            let Some(escape) = bytes.next() else {
                bail!("이스케이프 문자가 필요합니다.")
            };
            if quote == Some(b'\'') && escape != b'\'' {
                arg.extend([b'\\', escape]);
            } else {
                arg.push(match escape {
                    b'n' => b'\n',
                    b'r' => b'\r',
                    b't' => b'\t',
                    b'b' => 8,
                    b'a' => 7,
                    b'x' => {
                        let mut hex = || bytes.next().and_then(|b| (b as char).to_digit(16));
                        let (Some(hi), Some(lo)) = (hex(), hex()) else {
                            bail!("두 자리 16진수가 필요합니다.")
                        };
                        (hi * 16 + lo) as u8
                    }
                    other => other,
                });
            }
        }
        args.push(arg);
    }
    let mut args = args.into_iter();
    let Some(first) = args.next() else {
        bail!("Redis 명령을 입력해 주세요.")
    };
    ensure!(
        !first.is_empty() && first.iter().all(u8::is_ascii_graphic),
        "올바른 Redis 명령 이름이 필요합니다."
    );
    Ok((
        String::from_utf8(first)?.to_ascii_uppercase(),
        args.collect(),
    ))
}

/// Explicit read allowlist. Commands with optional STORE, consumer group
/// acknowledgements, GETEX, and all scripting require write confirmation.
pub fn is_read_query(input: &str) -> bool {
    let Ok((name, args)) = parse(input) else {
        return false;
    };
    let sub = args
        .first()
        .map(|a| a.to_ascii_uppercase())
        .unwrap_or_default();
    match name.as_str() {
        "CLUSTER" => matches!(
            sub.as_slice(),
            b"INFO"
                | b"NODES"
                | b"SLOTS"
                | b"SHARDS"
                | b"KEYSLOT"
                | b"MYID"
                | b"MYSHARDID"
                | b"COUNTKEYSINSLOT"
                | b"GETKEYSINSLOT"
                | b"REPLICAS"
                | b"LINKS"
        ),
        "MEMORY" => matches!(sub.as_slice(), b"USAGE" | b"STATS" | b"DOCTOR"),
        "SLOWLOG" => matches!(sub.as_slice(), b"GET" | b"LEN"),
        "CLIENT" => matches!(sub.as_slice(), b"LIST" | b"ID" | b"INFO" | b"GETNAME"),
        "CONFIG" => sub == b"GET",
        "ACL" => sub == b"WHOAMI",
        "SCRIPT" => sub == b"EXISTS",
        "XINFO" => matches!(sub.as_slice(), b"CONSUMERS" | b"GROUPS" | b"STREAM"),
        "FUNCTION" => matches!(sub.as_slice(), b"LIST" | b"STATS"),
        "PING"
        | "ECHO"
        | "TIME"
        | "INFO"
        | "DBSIZE"
        | "LASTSAVE"
        | "ROLE"
        | "COMMAND"
        | "GET"
        | "MGET"
        | "STRLEN"
        | "GETRANGE"
        | "SUBSTR"
        | "BITCOUNT"
        | "BITPOS"
        | "BITFIELD_RO"
        | "GETBIT"
        | "EXISTS"
        | "TTL"
        | "PTTL"
        | "EXPIRETIME"
        | "PEXPIRETIME"
        | "TYPE"
        | "DUMP"
        | "RANDOMKEY"
        | "SCAN"
        | "KEYS"
        | "OBJECT"
        | "SORT_RO"
        | "LCS"
        | "HGET"
        | "HGETALL"
        | "HEXISTS"
        | "HKEYS"
        | "HLEN"
        | "HMGET"
        | "HRANDFIELD"
        | "HSCAN"
        | "HSTRLEN"
        | "HVALS"
        | "HTTL"
        | "HPTTL"
        | "HEXPIRETIME"
        | "HPEXPIRETIME"
        | "LLEN"
        | "LRANGE"
        | "LINDEX"
        | "LPOS"
        | "SCARD"
        | "SDIFF"
        | "SINTER"
        | "SINTERCARD"
        | "SISMEMBER"
        | "SMEMBERS"
        | "SMISMEMBER"
        | "SRANDMEMBER"
        | "SSCAN"
        | "SUNION"
        | "ZCARD"
        | "ZCOUNT"
        | "ZDIFF"
        | "ZINTER"
        | "ZINTERCARD"
        | "ZLEXCOUNT"
        | "ZMSCORE"
        | "ZRANDMEMBER"
        | "ZRANGE"
        | "ZRANGEBYLEX"
        | "ZRANGEBYSCORE"
        | "ZRANK"
        | "ZREVRANGE"
        | "ZREVRANGEBYLEX"
        | "ZREVRANGEBYSCORE"
        | "ZREVRANK"
        | "ZSCAN"
        | "ZSCORE"
        | "ZUNION"
        | "XREAD"
        | "XPENDING"
        | "XRANGE"
        | "XREVRANGE"
        | "XLEN"
        | "GEOHASH"
        | "GEOPOS"
        | "GEODIST"
        | "GEOSEARCH"
        | "GEORADIUS_RO"
        | "GEORADIUSBYMEMBER_RO"
        | "PFCOUNT" => true,
        _ => false,
    }
}

pub(super) fn value(reply: Reply) -> Value {
    match reply {
        Reply::Nil => Value::Null,
        Reply::Int(n) if n.unsigned_abs() >= (1u64 << 53) => json!(n.to_string()),
        Reply::Int(n) => json!(n),
        Reply::BulkString(bytes) => match String::from_utf8(bytes) {
            Ok(s) => Value::String(s),
            Err(e) => {
                use std::fmt::Write;
                let mut hex = String::new();
                for byte in e.as_bytes() {
                    let _ = write!(hex, "{byte:02x}");
                }
                json!({"$binaryHex": hex})
            }
        },
        Reply::Okay => json!("OK"),
        Reply::SimpleString(s) | Reply::VerbatimString { text: s, .. } => Value::String(s),
        Reply::Double(x) => {
            if x.is_finite() {
                json!(x)
            } else {
                json!(x.to_string())
            }
        }
        Reply::Boolean(b) => json!(b),
        Reply::Array(items) | Reply::Set(items) | Reply::Push { data: items, .. } => {
            Value::Array(items.into_iter().map(value).collect())
        }
        Reply::Map(pairs) => Value::Array(
            pairs
                .into_iter()
                .map(|(k, v)| json!([value(k), value(v)]))
                .collect(),
        ),
        Reply::Attribute { data, .. } => value(*data),
        Reply::BigNumber(n) => json!(String::from_utf8_lossy(&n)),
        Reply::ServerError(e) => json!(format!("{e:?}")),
        other => json!(format!("{other:?}")),
    }
}

fn scan_output(name: &str, args: &[Vec<u8>], reply: Reply, limit: usize) -> Result<Output> {
    // The cursor resumes after the entire server batch. COUNT is a hint,
    // so keep local truncation separate from server-side continuation.
    let (cursor, items): (u64, Vec<Reply>) = redis::from_redis_value(reply)?;
    let names: &[&str] = match name {
        "SCAN" => &["key"],
        "SSCAN" => &["member"],
        "ZSCAN" => &["member", "score"],
        // Before NOVALUES, COUNT and MATCH both consume one argument. The
        // pattern itself (or the key) can be the literal text "NOVALUES".
        "HSCAN"
            if args
                .iter()
                .skip(2)
                .step_by(2)
                .any(|opt| opt.eq_ignore_ascii_case(b"NOVALUES")) =>
        {
            &["field"]
        }
        "HSCAN" => &["field", "value"],
        _ => bail!("지원하지 않는 SCAN 명령입니다."),
    };
    ensure!(
        items.len().is_multiple_of(names.len()),
        "Redis 응답에 값이 누락됐습니다."
    );
    let total = items.len() / names.len();
    let rows = if names.len() == 2 {
        pairs(items.into_iter().take(limit * 2).collect())?
    } else {
        items
            .into_iter()
            .take(limit)
            .map(|v| vec![value(v)])
            .collect()
    };
    let mut message = if cursor == 0 {
        "커서 0 · 스캔 완료".to_owned()
    } else {
        format!("다음 커서 {cursor}")
    };
    if total > limit {
        message.push_str(&format!(" · 이번 응답 {total}행 중 {limit}행만 표시"));
    }
    Ok(Output {
        columns: columns(names),
        rows,
        more: total > limit,
        cursor: if cursor == 0 {
            String::new()
        } else {
            cursor.to_string()
        },
        message,
        ..Default::default()
    })
}

pub(super) async fn execute(session: &Session, r: &Request) -> Result<Output> {
    let (name, args) = parse(&r.query)?;
    ensure!(
        !matches!(
            name.as_str(),
            "AUTH"
                | "HELLO"
                | "SELECT"
                | "WATCH"
                | "MULTI"
                | "EXEC"
                | "MONITOR"
                | "SUBSCRIBE"
                | "SSUBSCRIBE"
                | "PSUBSCRIBE"
        ),
        "지속적인 세션이 필요한 명령입니다. 인증 및 DB 선택은 연결 설정을 이용해 주세요."
    );
    ensure!(
        !(name == "SCAN" && matches!(session, Session::Cluster(_))),
        "클러스터 전체 검색은 키 목록의 검색 필드를 이용해 주세요."
    );
    let mut command = cmd(&name);
    for arg in &args {
        command.arg(arg);
    }
    let reply: Reply = session.query(&command).await?;
    let limit = r.limit.clamp(1, 1000);
    if matches!(name.as_str(), "SCAN" | "HSCAN" | "SSCAN" | "ZSCAN") {
        return scan_output(&name, &args, reply, limit);
    }
    let items = match reply {
        Reply::Array(items) | Reply::Set(items) => items,
        other => vec![other],
    };
    // Apply the row limit *after* grouping RESP2's alternating field/value
    // replies so a value can never be cut away from its corresponding field.
    let (columns, rows, more) = match name.as_str() {
        "HGETALL" => {
            let more = items.len() > limit * 2;
            (
                columns(&["field", "value"]),
                pairs(items.into_iter().take(limit * 2).collect())?,
                more,
            )
        }
        "ZRANGE" | "ZREVRANGE" | "ZRANGEBYSCORE" | "ZREVRANGEBYSCORE"
            if args
                .iter()
                .skip(3)
                .any(|arg| arg.eq_ignore_ascii_case(b"WITHSCORES")) =>
        {
            let more = items.len() > limit * 2;
            (
                columns(&["member", "score"]),
                pairs(items.into_iter().take(limit * 2).collect())?,
                more,
            )
        }
        "MGET" | "HMGET" => {
            let more = items.len() > limit;
            let hash = name == "HMGET";
            let rows = args
                .into_iter()
                .skip(usize::from(hash))
                .zip(items)
                .take(limit)
                .map(|(key, reply)| vec![value(Reply::BulkString(key)), value(reply)])
                .collect();
            (
                columns(&[if hash { "field" } else { "key" }, "value"]),
                rows,
                more,
            )
        }
        _ => {
            let more = items.len() > limit;
            let rows = items
                .into_iter()
                .take(limit)
                .map(|item| vec![value(item)])
                .collect();
            (columns(&["value"]), rows, more)
        }
    };
    Ok(Output {
        columns,
        rows,
        more,
        ..Default::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn scan(query: &str, cursor: &str, data: &[&str], limit: usize) -> Result<Output> {
        let (name, args) = parse(query)?;
        let bulk = |s: &str| Reply::BulkString(s.as_bytes().to_vec());
        let reply = Reply::Array(vec![
            bulk(cursor),
            Reply::Array(data.iter().map(|v| bulk(v)).collect()),
        ]);
        scan_output(&name, &args, reply, limit)
    }
    #[test]
    fn scan_rows_keep_cursor_separate_from_limit() {
        let out = scan("SCAN 0 MATCH a*", "18446744073709551615", &[], 1).unwrap();
        assert_eq!(out.columns[0].name, "key");
        assert!(out.rows.is_empty() && !out.more);
        assert_eq!(out.cursor, u64::MAX.to_string());
        assert_eq!(out.message, format!("다음 커서 {}", u64::MAX));
        let out = scan("SSCAN k 4", "0", &["a", "b"], 1).unwrap();
        assert_eq!(out.columns[0].name, "member");
        assert_eq!(out.rows, vec![vec![json!("a")]]);
        assert!(out.more && out.cursor.is_empty());
        assert!(out.message.contains("커서 0") && out.message.contains("2행 중 1행"));
    }
    #[test]
    fn scan_pairs_and_novalues() {
        let out = scan(
            "HSCAN k 0 MATCH NOVALUES",
            "3",
            &["재고", "20", "상품", "책"],
            1,
        )
        .unwrap();
        assert_eq!(out.columns[1].name, "value");
        assert_eq!(out.rows, vec![vec![json!("재고"), json!("20")]]);
        assert!(out.more && out.cursor == "3");
        let out = scan("HSCAN k 3 COUNT 3 novalues", "0", &["a", "b"], 2).unwrap();
        assert_eq!(out.columns.len(), 1);
        assert_eq!(out.rows, vec![vec![json!("a")], vec![json!("b")]]);
        let out = scan("ZSCAN k 0", "0", &["a", "22.5"], 1).unwrap();
        assert_eq!(out.columns[1].name, "score");
        assert_eq!(out.rows, vec![vec![json!("a"), json!("22.5")]]);
        assert!(scan("ZSCAN k 0", "0", &["a", "22", "b"], 1).is_err());
    }
    #[test]
    fn command_parsing() {
        let (name, args) = parse("set 'a b' \"안녕\\n\\x21\" ''").unwrap();
        assert_eq!(name, "SET");
        assert_eq!(args, ["a b".as_bytes(), "안녕\n!".as_bytes(), b""]);
        assert!(parse("SET a 'unfinished").is_err());
        assert!(parse("GET a\nSET a b").is_err());
    }
    #[test]
    fn reads_fail_closed() {
        for q in [
            "KEYS *",
            "GET a",
            "cluster slots",
            "xinfo stream a",
            "config get databases",
            "Zrange x 0 -1",
        ] {
            assert!(is_read_query(q), "{q}");
        }
        for q in [
            "GETDEL x",
            "'SET' k v",
            "GEORADIUS k 2 3 4 km STORE t",
            "SORT k STORE t",
            "CLUSTER RESET",
            "XREADGROUP GROUP q",
            "CONFIG SET databases 10",
            "EVAL foo 0",
            "GETEX k",
            "GET k\nDEL k",
            "",
        ] {
            assert!(!is_read_query(q), "{q}");
        }
    }
}
