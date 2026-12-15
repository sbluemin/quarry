//! MongoDB command JSON and document grid. The same EJSON parser feeds both
//! command classification and execution, including the command's first field.
use std::time::Duration;

use anyhow::{Context, Result, bail, ensure};
use futures_util::TryStreamExt;
use mongodb::{
    Client, Collection, Cursor, Database,
    bson::{Bson, Document, doc},
    options::{ClientOptions, Credential, ServerAddress, Tls, TlsOptions},
    results::CollectionType,
};
use serde_json::{Value, json};

use crate::model::{Column, DbObject, Output, Profile, Request};

fn connect(p: &Profile, password: &str) -> Result<Client> {
    let host = p.host.trim().trim_start_matches('[').trim_end_matches(']');
    ensure!(
        !host.is_empty() && !host.contains(['/', '@', '?']),
        "호스트 이름과 포트를 각각 입력하세요."
    );
    let mut options = ClientOptions::builder()
        .app_name("Quarry".to_owned())
        .hosts(vec![ServerAddress::Tcp {
            host: host.to_string(),
            port: Some(p.port),
        }])
        .connect_timeout(Duration::from_secs(6))
        .server_selection_timeout(Duration::from_secs(8))
        .build();
    if !p.username.is_empty() {
        let source = if p.auth_source.is_empty() {
            "admin"
        } else {
            &p.auth_source
        };
        options.credential = Some(
            Credential::builder()
                .username(p.username.clone())
                .password(password.to_owned())
                .source(source.to_owned())
                .build(),
        );
    } else {
        ensure!(password.is_empty(), "MongoDB 사용자 이름을 입력하세요.");
    }
    if p.tls {
        options.tls = Some(Tls::Enabled(
            TlsOptions::builder()
                .allow_invalid_certificates(p.trust_cert)
                .build(),
        ));
    }
    Ok(Client::with_options(options)?)
}

// Canonical wrappers avoid loss of precision and changes of numeric type after
// a round trip through JavaScript. Normal Int32s and dates stay easy to read.
fn ejson(value: Bson) -> Value {
    match value {
        Bson::Document(d) => Value::Object(d.into_iter().map(|(k, v)| (k, ejson(v))).collect()),
        Bson::Array(a) => Value::Array(a.into_iter().map(ejson).collect()),
        Bson::Int64(_) | Bson::Double(_) | Bson::JavaScriptCodeWithScope(_) => {
            value.into_canonical_extjson()
        }
        other => other.into_relaxed_extjson(),
    }
}

fn document(value: Value) -> Result<Document> {
    let Value::Object(fields) = value else {
        bail!("MongoDB 문서 또는 명령은 JSON 객체로 입력하세요.");
    };
    Ok(Document::try_from(fields)?)
}

fn parse(text: &str) -> Result<Document> {
    document(serde_json::from_str(text).context("JSON 문법을 확인하세요.")?)
}

fn read_pipeline(stages: &[Bson]) -> bool {
    stages.iter().all(|stage| {
        let Some(stage) = stage.as_document().filter(|d| d.len() == 1) else {
            return false;
        };
        let Some((name, arg)) = stage.iter().next() else {
            return false;
        };
        match name.as_str() {
            "$match" | "$project" | "$group" | "$addFields" | "$unset" | "$set" | "$count"
            | "$sort" | "$sortByCount" | "$limit" | "$skip" | "$unwind" | "$replaceRoot"
            | "$replaceWith" | "$sample" | "$geoNear" | "$graphLookup" | "$bucket"
            | "$bucketAuto" | "$collStats" | "$indexStats" | "$densify" | "$documents"
            | "$fill" | "$setWindowFields" | "$search" | "$searchMeta" | "$vectorSearch" => true,
            "$lookup" | "$unionWith" => match arg.as_document().and_then(|d| d.get("pipeline")) {
                Some(pipeline) => pipeline.as_array().is_some_and(|a| read_pipeline(a)),
                None => true,
            },
            "$facet" => arg.as_document().is_some_and(|facets| {
                facets
                    .values()
                    .all(|v| v.as_array().is_some_and(|a| read_pipeline(a)))
            }),
            // In particular $merge, $out, and any new write stages need confirmation.
            _ => false,
        }
    })
}

fn is_read(command: &Document) -> bool {
    match command.keys().next().map(String::as_str) {
        Some(
            "ping" | "hello" | "buildInfo" | "serverStatus" | "dbStats" | "collStats"
            | "listDatabases" | "listCollections" | "listIndexes" | "find" | "distinct" | "count",
        ) => true,
        Some("aggregate") => command
            .get_array("pipeline")
            .is_ok_and(|stages| read_pipeline(stages)),
        Some("explain") => command.get_document("explain").is_ok_and(is_read),
        _ => false,
    }
}

pub fn is_read_query(query: &str) -> bool {
    parse(query).is_ok_and(|command| is_read(&command))
}

async fn page(mut cursor: Cursor<Document>, offset: usize, limit: usize) -> Result<Output> {
    let mut result = Output::default();
    let mut skipped = 0;
    let mut bytes = 0;
    while let Some(doc) = cursor.try_next().await? {
        if skipped < offset {
            skipped += 1;
            continue;
        }
        if result.documents.len() >= limit {
            result.more = true;
            break;
        }
        let value = ejson(Bson::Document(doc));
        bytes += serde_json::to_vec(&value)?.len();
        ensure!(
            bytes <= 32 * 1024 * 1024,
            "결과가 32 MB를 초과합니다. 페이지 크기를 줄이거나 projection을 사용하세요."
        );
        result.documents.push(value);
    }
    Ok(result)
}

async fn execute(db: &Database, r: &Request, limit: usize, writable: bool) -> Result<Output> {
    let mut command = parse(&r.query)?;
    let name = command
        .keys()
        .next()
        .context("빈 명령은 실행할 수 없습니다.")?
        .clone();
    let read = is_read(&command);
    ensure!(
        read || writable,
        "실행하려면 쓰기 권한과 확인이 필요합니다."
    );
    ensure!(
        r.offset == 0 || read,
        "쓰기 명령은 페이지를 이동할 수 없습니다."
    );
    if name == "aggregate"
        && !command.contains_key("cursor")
        && command.get_bool("explain") != Ok(true)
    {
        command.insert("cursor", doc! {});
    }
    if matches!(name.as_str(), "find" | "listCollections" | "listIndexes")
        || (name == "aggregate" && command.contains_key("cursor"))
    {
        if !command.contains_key("maxTimeMS") {
            command.insert("maxTimeMS", 30_000);
        }
        return page(db.run_cursor_command(command).await?, r.offset, limit).await;
    }
    let reply = db.run_command(command).await?;
    // Command-level ok:1 may still contain individual write failures.
    if let Some(error) = reply
        .get_array("writeErrors")
        .ok()
        .and_then(|errors| errors.first())
        .or_else(|| reply.get("writeConcernError"))
    {
        bail!("MongoDB 쓰기 오류 (일부 작업은 적용됐을 수 있습니다) · {error}");
    }
    let affected = if read {
        None
    } else {
        reply
            .get_i64("n")
            .or_else(|_| reply.get_i32("n").map(i64::from))
            .ok()
            .and_then(|n| n.try_into().ok())
    };
    Ok(Output {
        documents: vec![ejson(Bson::Document(reply))],
        affected,
        ..Output::default()
    })
}

async fn indexes(db: &Database, collection: &str) -> Result<Output> {
    let mut cursor = db
        .run_cursor_command(doc! { "listIndexes": collection })
        .await?;
    let mut result = Output {
        columns: [
            "Index",
            "Keys",
            "Unique",
            "Sparse",
            "TTL (s)",
            "Partial filter",
            "Collation",
        ]
        .into_iter()
        .map(|name| Column {
            name: name.to_owned(),
            ..Column::default()
        })
        .collect(),
        ..Output::default()
    };
    while let Some(index) = cursor.try_next().await? {
        let value = |key: &str| index.get(key).cloned().map(ejson).unwrap_or(Value::Null);
        let name = index.get_str("name")?;
        result.rows.push(vec![
            json!(name),
            value("key"),
            json!(name == "_id_" || index.get_bool("unique").unwrap_or(false)),
            json!(index.get_bool("sparse").unwrap_or(false)),
            value("expireAfterSeconds"),
            value("partialFilterExpression"),
            value("collation"),
        ]);
    }
    Ok(result)
}

fn filter_sort(r: &Request) -> Result<(Document, Document)> {
    let filter = if r.filter.trim().is_empty() {
        Document::new()
    } else {
        parse(&r.filter)?
    };
    let mut sort = Document::new();
    if !r.sort.is_empty() {
        sort.insert(&r.sort, if r.desc { -1 } else { 1 });
    }
    if !sort.contains_key("_id") {
        sort.insert("_id", 1);
    }
    Ok((filter, sort))
}

pub(crate) async fn export(
    p: &Profile,
    password: &str,
    r: &Request,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    ensure!(!r.database.is_empty(), "데이터베이스를 선택하세요.");
    let client = connect(p, password)?;
    let result = export_cursor(client.database(&r.database), r, writer).await;
    client.shutdown().await;
    result
}

async fn export_cursor(
    db: Database,
    r: &Request,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    let mut cursor = if r.action == "browse" {
        ensure!(!r.object.is_empty(), "컬렉션을 선택하세요.");
        let (filter, sort) = filter_sort(r)?;
        db.collection::<Document>(&r.object)
            .find(filter)
            .sort(sort)
            .batch_size(256)
            .await?
    } else {
        let mut command = parse(&r.query)?;
        ensure!(
            matches!(
                command.keys().next().map(String::as_str),
                Some("find" | "aggregate")
            ) && command.get_bool("tailable") != Ok(true)
                && command.get_bool("explain") != Ok(true)
                && is_read(&command),
            "MongoDB 전체 내보내기는 일반 find와 읽기 전용 aggregate만 지원합니다."
        );
        if command.contains_key("aggregate") && !command.contains_key("cursor") {
            command.insert("cursor", doc! {});
        }
        db.run_cursor_command(command).await?
    };
    while let Some(doc) = cursor.try_next().await? {
        writer.document(ejson(Bson::Document(doc))).await?;
    }
    Ok(())
}

async fn browse(collection: &Collection<Document>, r: &Request, limit: usize) -> Result<Output> {
    let (filter, sort) = filter_sort(r)?;
    // Build the console text here so a 64-bit integer in a filter never
    // passes through JavaScript's floating-point JSON parser.
    let mut command = json!({
        "find": r.object, "filter": if r.filter.trim().is_empty() { json!({}) }
            else { serde_json::from_str(&r.filter)? }, "sort": sort, "limit": limit,
    });
    if r.offset != 0 {
        command["skip"] = json!(r.offset);
    }
    let cursor = collection
        .find(filter)
        .sort(sort)
        .skip(r.offset as u64)
        .limit(limit as i64 + 1)
        .max_time(Duration::from_secs(30))
        .await?;
    let mut output = page(cursor, 0, limit).await?;
    output.source_query = Some(serde_json::to_string_pretty(&command)?);
    Ok(output)
}

fn target(r: &Request) -> Result<(Bson, Document)> {
    let id = Bson::try_from(r.key.get("_id").context("_id가 필요합니다.")?.clone())?;
    // $eq prevents an object-valued ID from becoming a query operator.
    let mut filter = doc! { "_id": { "$eq": &id } };
    if let Some(original) = r.key.get("original") {
        let original = document(original.clone())?;
        ensure!(
            original.get("_id") == Some(&id),
            "원본 문서의 _id가 일치하지 않습니다."
        );
        filter.insert(
            "$expr",
            doc! { "$eq": ["$$ROOT", { "$literal": original }] },
        );
    }
    Ok((id, filter))
}

async fn write(collection: &Collection<Document>, r: &Request) -> Result<Output> {
    let mut result = Output::default();
    let conflict = "문서가 변경되었거나 삭제됐습니다. 새로고침 후 다시 시도하세요.";
    match r.action.as_str() {
        "insert" => {
            let inserted = collection.insert_one(document(r.data.clone())?).await?;
            let id = ejson(inserted.inserted_id);
            result.message = format!("_id · {id}");
            result.inserted_key = Some(serde_json::json!({"_id": id}));
            result.affected = Some(1);
        }
        "update" => {
            let (id, filter) = target(r)?;
            let data = document(r.data.clone())?;
            ensure!(
                data.get("_id") == Some(&id),
                "문서의 _id는 변경하거나 제거할 수 없습니다."
            );
            let update = collection.replace_one(filter, data).await?;
            if update.matched_count == 0 {
                // Re-read only after a failed compare. A later save always
                // checks this exact document again, including nested fields.
                if let Some(current) = collection.find_one(doc! {"_id": {"$eq": id}}).await? {
                    return Err(crate::model::EditConflict(ejson(Bson::Document(current))).into());
                }
                bail!(conflict);
            }
            result.affected = Some(update.modified_count);
        }
        "delete" => {
            let (_, filter) = target(r)?;
            let deleted = collection.delete_one(filter).await?;
            ensure!(deleted.deleted_count == 1, conflict);
            result.affected = Some(deleted.deleted_count);
        }
        _ => bail!("지원하지 않는 MongoDB 작업입니다."),
    }
    Ok(result)
}

pub async fn run(p: &Profile, password: &str, r: &Request) -> Result<Output> {
    let client = connect(p, password)?;
    let result = execute_request(&client, p, r).await;
    // Clients are request-local. Finish driver teardown after all cursors
    // drop, before a short-lived UI bridge or MCP process exits its runtime.
    client.shutdown().await;
    result
}

async fn execute_request(client: &Client, p: &Profile, r: &Request) -> Result<Output> {
    let mut output = Output::default();
    if r.action == "test" {
        let admin = client.database("admin");
        admin.run_command(doc! { "ping": 1 }).await?;
        let version = admin.run_command(doc! { "buildInfo": 1 }).await.ok();
        let version = version
            .as_ref()
            .and_then(|v| v.get_str("version").ok())
            .unwrap_or("");
        output.message = format!("MongoDB {version}").trim().to_owned();
        return Ok(output);
    }
    if r.action == "databases" {
        let mut names = client.list_database_names().await?;
        names.sort();
        output.objects = names
            .into_iter()
            .map(|name| DbObject {
                name,
                kind: "database".to_owned(),
                ..DbObject::default()
            })
            .collect();
        return Ok(output);
    }
    let database = if r.database.is_empty() {
        &p.database
    } else {
        &r.database
    };
    ensure!(!database.is_empty(), "데이터베이스를 선택하세요.");
    let db = client.database(database);
    let limit = r.limit.clamp(1, 1000);
    let writable = !p.read_only && r.confirmed;
    if r.action == "execute" {
        return execute(&db, r, limit, writable).await;
    }
    if r.action == "objects" {
        let mut cursor = db.list_collections().await?;
        while let Some(info) = cursor.try_next().await? {
            let kind = match info.collection_type {
                CollectionType::View => "view",
                CollectionType::Timeseries => "timeseries",
                _ => "collection",
            };
            output.objects.push(DbObject {
                name: info.name,
                kind: kind.to_owned(),
                ..DbObject::default()
            });
        }
        output.objects.sort_by(|a, b| a.name.cmp(&b.name));
        return Ok(output);
    }
    ensure!(!r.object.is_empty(), "컬렉션을 선택하세요.");
    let collection = db.collection::<Document>(&r.object);
    match r.action.as_str() {
        "describe" => indexes(&db, &r.object).await,
        "browse" => browse(&collection, r, limit).await,
        "count" => {
            let (filter, _) = filter_sort(r)?;
            let count = collection.count_documents(filter).await?;
            output.columns.push(Column {
                name: "row_count".into(),
                kind: "bigint".into(),
                ..Default::default()
            });
            output.rows.push(vec![json!(count.to_string())]);
            Ok(output)
        }
        "insert" | "update" | "delete" => {
            ensure!(writable, "쓰기 권한과 확인이 필요합니다.");
            write(&collection, r).await
        }
        _ => bail!("지원하지 않는 MongoDB 작업입니다."),
    }
}
