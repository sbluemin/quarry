use super::{DbObject, Output, Request, Session, columns, console::value, response};
use anyhow::{Context, Result, bail, ensure};
use futures_util::{StreamExt, TryStreamExt, stream};
use redis::{
    Value as Reply,
    cluster_routing::{Route, RoutingInfo, SingleNodeRoutingInfo, SlotAddr},
    cmd,
};
use serde_json::{Value, json};
use std::collections::HashSet;

impl Session {
    /// Pick one representative slot per unique primary, even when a node owns
    /// several non-contiguous ranges. Never trust addresses from a UI cursor.
    async fn primary_slots(&self) -> Result<Vec<u16>> {
        if matches!(self, Self::Standalone(_)) {
            return Ok(vec![0]);
        }
        let ranges: Vec<Vec<Reply>> = self.query(cmd("CLUSTER").arg("SLOTS")).await?;
        let mut slots = Vec::new();
        let mut seen = HashSet::new();
        for range in ranges {
            let [Reply::Int(first), _, Reply::Array(owner), ..] = range.as_slice() else {
                bail!("CLUSTER SLOTS 응답을 해석할 수 없습니다.")
            };
            ensure!(
                (0..16384).contains(first) && owner.len() >= 2,
                "잘못된 클러스터 슬롯입니다."
            );
            let id = match owner.get(2) {
                Some(Reply::BulkString(id)) if !id.is_empty() => id.clone(),
                _ => format!("{:?}", &owner[..2]).into_bytes(),
            };
            if seen.insert(id) {
                slots.push(*first as u16);
            }
        }
        ensure!(!slots.is_empty(), "클러스터에 기본 노드가 없습니다.");
        slots.sort_unstable();
        Ok(slots)
    }

    async fn scan_on(
        &self,
        slot: u16,
        pos: u64,
        pattern: &str,
        count: usize,
    ) -> Result<(u64, Vec<Vec<u8>>)> {
        let mut scan = cmd("SCAN");
        scan.arg(pos)
            .arg("MATCH")
            .arg(pattern)
            .arg("COUNT")
            .arg(count);
        match self {
            Self::Standalone(_) => self.query(&scan).await,
            Self::Cluster(c) => {
                let route = Route::new(slot, SlotAddr::Master);
                let routed = RoutingInfo::SingleNode(SingleNodeRoutingInfo::SpecificNode(route));
                let reply = c.clone().route_command(scan, routed).await?;
                response(reply)
            }
        }
    }
}

// Redis SCAN can return more keys than COUNT. For a split batch, replay
// just that SCAN with its original COUNT and skip the already consumed prefix.
// A cursor never embeds a key or a server address.
pub(super) async fn scan(session: &Session, r: &Request) -> Result<Output> {
    let slots = session.primary_slots().await?;
    let mut parts = r.cursor.split_terminator(':');
    let (mut node, mut pos): (usize, u64) = if r.cursor.is_empty() {
        (0, 0)
    } else {
        (
            parts.next().unwrap().parse()?,
            parts.next().context("Invalid SCAN cursor")?.parse()?,
        )
    };
    let mut resume = if let Some(skip) = parts.next() {
        let count: usize = parts.next().context("Invalid SCAN cursor")?.parse()?;
        ensure!(
            parts.next().is_none() && (1..=1000).contains(&count),
            "Invalid SCAN cursor"
        );
        Some((skip.parse::<usize>()?, count))
    } else {
        None
    };
    ensure!(
        node < slots.len(),
        "클러스터 구성이 바뀌었습니다. 키 목록을 새로 고쳐 주세요."
    );
    let limit = r.limit.clamp(1, 1000);
    let pattern = if r.filter.is_empty() { "*" } else { &r.filter };
    let mut keys = Vec::new();
    let mut skipped = 0;
    let mut split = None;
    'scan: for _ in 0..16 {
        let (skip, count) = resume.take().unwrap_or((0, limit - keys.len()));
        let (next, batch) = session.scan_on(slots[node], pos, pattern, count).await?;
        for (index, raw) in batch.into_iter().enumerate().skip(skip) {
            if keys.len() == limit {
                split = Some(format!("{node}:{pos}:{index}:{count}"));
                break 'scan;
            }
            match String::from_utf8(raw) {
                Ok(name) => keys.push(name),
                Err(_) => skipped += 1,
            }
        }
        pos = next;
        if pos == 0 {
            node += 1;
        }
        if node == slots.len() || keys.len() >= limit {
            break;
        }
    }
    keys.sort();
    keys.dedup();
    let objects = stream::iter(keys)
        .map(|name| async move {
            let kind: String = session.query(cmd("TYPE").arg(&name)).await?;
            Ok::<_, anyhow::Error>(DbObject {
                name,
                kind,
                ..Default::default()
            })
        })
        .buffered(32)
        .try_filter(|o| futures_util::future::ready(o.kind != "none"))
        .try_collect()
        .await?;
    let more = node < slots.len();
    Ok(Output {
        objects,
        more,
        cursor: if more {
            split.unwrap_or_else(|| format!("{node}:{pos}"))
        } else {
            String::new()
        },
        message: if skipped > 0 {
            format!("UTF-8 형식이 아닌 키 {skipped}개를 건너뛰었습니다.")
        } else {
            String::new()
        },
        ..Default::default()
    })
}

pub(super) fn pairs(items: Vec<Reply>) -> Result<Vec<Vec<Value>>> {
    ensure!(
        items.len().is_multiple_of(2),
        "Redis 응답에 값이 누락됐습니다."
    );
    let mut items = items.into_iter().map(value);
    let mut rows = Vec::new();
    while let (Some(a), Some(b)) = (items.next(), items.next()) {
        rows.push(vec![a, b]);
    }
    Ok(rows)
}

// Compact hashes and sets can return every member regardless of COUNT.
// Replaying the same batch with an offset lets the UI paginate those too.
async fn collection_page(
    session: &Session,
    r: &Request,
    hash: bool,
    limit: usize,
    output: &mut Output,
) -> Result<()> {
    let (pos, skip): (u64, usize) = if r.cursor.is_empty() {
        (0, 0)
    } else {
        let (a, b) = r
            .cursor
            .split_once(':')
            .context("커서가 올바르지 않습니다.")?;
        (a.parse()?, b.parse()?)
    };
    let command = if hash { "HSCAN" } else { "SSCAN" };
    output.source_query = Some(format!(
        "{command} {} {pos} COUNT {limit}",
        quoted(&r.object)
    ));
    let (next, items): (u64, Vec<Reply>) = session
        .query(cmd(command).arg(&r.object).arg(pos).arg("COUNT").arg(limit))
        .await?;
    let rows = if hash {
        pairs(items)?
    } else {
        items.into_iter().map(|v| vec![value(v)]).collect()
    };
    if skip.saturating_add(limit) < rows.len() {
        output.cursor = format!("{pos}:{}", skip + limit);
    } else if next != 0 {
        output.cursor = format!("{next}:0");
    }
    output.more = !output.cursor.is_empty();
    output.rows = rows.into_iter().skip(skip).take(limit).collect();
    Ok(())
}

// Redis quoted arguments use byte escapes rather than JSON Unicode escapes.
fn quoted(key: &str) -> String {
    let mut text = String::from("\"");
    for c in key.chars() {
        match c {
            '"' | '\\' => {
                text.push('\\');
                text.push(c);
            }
            c if c.is_ascii_control() => text.push_str(&format!("\\x{:02x}", c as u8)),
            c => text.push(c),
        }
    }
    text.push('"');
    text
}

pub(super) async fn browse(session: &Session, r: &Request, protect: bool) -> Result<Output> {
    let key = &r.object;
    let kind: String = session.query(cmd("TYPE").arg(key)).await?;
    let (size_command, names): (&str, &[&str]) = match kind.as_str() {
        "string" => ("STRLEN", &["value"]),
        "list" => ("LLEN", &["index", "value"]),
        "hash" => ("HLEN", &["field", "value"]),
        "set" => ("SCARD", &["member"]),
        "zset" => ("ZCARD", &["member", "score"]),
        "stream" => ("XLEN", &["id", "fields"]),
        "none" => bail!("키를 찾을 수 없습니다. 삭제되었거나 만료된 키입니다."),
        _ => bail!("{kind} 키는 콘솔에서 조회해 주세요."),
    };
    let ttl_command = &mut cmd("TTL");
    let size_query = &mut cmd(size_command);
    let (ttl, size, expiry) = tokio::join!(
        session.query::<i64>(ttl_command.arg(key)),
        session.query::<usize>(size_query.arg(key)),
        async {
            if !protect {
                return None;
            }
            // PEXPIRETIME is constant during the countdown. A connection with
            // restricted permissions can still browse even if it cannot read it.
            session.query::<i64>(cmd("PEXPIRETIME").arg(key)).await.ok()
        }
    );
    let ttl = ttl?;
    ensure!(ttl != -2, "만료된 키입니다.");
    let size = size?;
    let unit = if kind == "string" { "bytes" } else { "개" };
    let ttl_text = if ttl == -1 {
        "만료 없음".into()
    } else {
        format!("TTL {ttl}초")
    };
    let mut output = Output {
        columns: columns(names),
        documents: vec![json!({"type":kind,"ttl":ttl,"size":size})],
        message: format!("{kind} · {size} {unit} · {ttl_text}"),
        ..Default::default()
    };
    if r.action == "describe" {
        return Ok(output);
    }
    if protect && let Some(deadline) = expiry.or_else(|| (ttl == -1).then_some(-1)) {
        ensure!(deadline != -2, "만료된 키입니다.");
        if (-1..=9_007_199_254_740_991).contains(&deadline) {
            output.documents[0]["expiresAt"] = json!(deadline);
        }
    }
    let limit = r.limit.clamp(1, 1000);
    let end = r
        .offset
        .checked_add(limit)
        .context("페이지 번호가 너무 큽니다.")?;
    match kind.as_str() {
        "string" => {
            ensure!(
                size <= 8 * 1024 * 1024,
                "문자열이 8 MiB를 초과합니다. 콘솔에서 GETRANGE로 범위를 지정해 주세요."
            );
            output.source_query = Some(format!("GET {}", quoted(key)));
            let raw: Reply = session.query(cmd("GET").arg(key)).await?;
            ensure!(raw != Reply::Nil, "만료된 키입니다.");
            output.rows.push(vec![value(raw)]);
        }
        "list" => {
            output.source_query = Some(format!("LRANGE {} {} {}", quoted(key), r.offset, end - 1));
            // Read the page and its proof in one snapshot. Only the requested
            // page and a fixed-size digest cross the network. A restricted ACL
            // or a large list can still be browsed with ordinary LRANGE.
            let snapshot = if protect && size <= 1000 {
                let script = concat!(
                    include_str!("snapshot.lua"),
                    r#"
local key = KEYS[1]
if not bounded(key, 'list') then return nil end
local items = redis.call('LRANGE', key, 0, -1)
if #items ~= tonumber(ARGV[3]) then return nil end
local page = {}
for i = tonumber(ARGV[1]) + 1, math.min(#items, tonumber(ARGV[2])) do
  page[#page+1] = items[i]
end
return {list_digest(items), page}
"#
                );
                session
                    .query::<Option<(String, Vec<Reply>)>>(
                        cmd("EVAL_RO")
                            .arg(script)
                            .arg(1)
                            .arg(key)
                            .arg(r.offset)
                            .arg(end)
                            .arg(size),
                    )
                    .await
                    .ok()
                    .flatten()
            } else {
                None
            };
            let items = if let Some((digest, items)) = snapshot {
                output.documents[0]["digest"] = json!(digest);
                items
            } else {
                session
                    .query::<Vec<Reply>>(cmd("LRANGE").arg(key).arg(r.offset).arg(end - 1))
                    .await?
            };
            output.rows = items
                .into_iter()
                .enumerate()
                .map(|(i, item)| vec![json!(r.offset + i), value(item)])
                .collect();
            output.more = end < size;
        }
        "zset" => {
            let command = if r.desc { "ZREVRANGE" } else { "ZRANGE" };
            output.source_query = Some(format!(
                "{command} {} {} {} WITHSCORES",
                quoted(key),
                r.offset,
                end - 1
            ));
            let mut range = cmd(command);
            range.arg(key).arg(r.offset).arg(end - 1).arg("WITHSCORES");
            output.rows = pairs(session.query(&range).await?)?;
            output.more = end < size;
        }
        "hash" | "set" => collection_page(session, r, kind == "hash", limit, &mut output).await?,
        "stream" => {
            let start = if r.cursor.is_empty() {
                "-".into()
            } else {
                format!("({}", r.cursor)
            };
            output.source_query = Some(format!(
                "XRANGE {} {} + COUNT {limit}",
                quoted(key),
                quoted(&start)
            ));
            let items: Vec<(String, Vec<Reply>)> = session
                .query(
                    cmd("XRANGE")
                        .arg(key)
                        .arg(start)
                        .arg("+")
                        .arg("COUNT")
                        .arg(limit + 1),
                )
                .await?;
            output.more = items.len() > limit;
            for (id, fields) in items.into_iter().take(limit) {
                if output.more {
                    output.cursor = id.clone();
                }
                // Ordered pairs preserve duplicate field names and binary data.
                output.rows.push(vec![json!(id), json!(pairs(fields)?)]);
            }
        }
        _ => unreachable!(),
    }
    if protect
        && !matches!(kind.as_str(), "string" | "list")
        && size > output.rows.len()
        && size <= 1000
    {
        let script = concat!(
            include_str!("snapshot.lua"),
            "\nreturn fingerprint(KEYS[1], ARGV[1])"
        );
        if let Ok(Some(digest)) = session
            .query::<Option<String>>(cmd("EVAL_RO").arg(script).arg(1).arg(key).arg(&kind))
            .await
        {
            output.documents[0]["digest"] = json!(digest);
        }
    }
    Ok(output)
}
