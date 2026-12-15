use super::{
    Engine, Output, Request, Result, Server, Store, Target, Value, json, resolve, tools::Args,
};
use anyhow::{Context, ensure};
use futures_util::{StreamExt, stream};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
    time::Duration,
};

fn syntax(engine: &Engine) -> &'static str {
    match engine {
        Engine::Mysql | Engine::Mariadb => {
            "SQL: SELECT … LIMIT n OFFSET m, SHOW, EXPLAIN; execute CREATE/ALTER/DROP, INSERT/UPDATE/DELETE"
        }
        Engine::Sqlserver => {
            "T-SQL: SELECT TOP (n) … FROM [dbo].[table], ORDER BY … OFFSET … FETCH; execute DDL/DML. No GO."
        }
        Engine::Postgresql => {
            r#"PostgreSQL: SELECT … FROM "schema"."table" LIMIT n OFFSET m, EXPLAIN. Use execute for DDL/DML and RETURNING. Connect to the target database first."#
        }
        Engine::Mongodb => {
            r#"Command object or EJSON: {"find":"c","filter":{}}, {"aggregate":"c","pipeline":[]}; execute create/createIndexes/insert/update/delete/drop"#
        }
        Engine::Redis => {
            "Redis CLI: GET, HGETALL, LRANGE, ZRANGE, TTL, SCAN; execute SET/HSET/EXPIRE/DEL. HSET counts added fields. No session commands."
        }
        Engine::RedisCluster => {
            "Redis CLI, DB 0. Use list_objects for SCAN. Multi-key commands require same slot. GET/HGETALL/ZRANGE; execute SET/HSET/EXPIRE/DEL."
        }
    }
}

impl Server {
    pub(super) async fn catalog(&self, store: Arc<Store>, a: Args) -> Result<Value> {
        let profiles = if a.connection.is_empty() {
            store.profiles.clone()
        } else {
            vec![resolve(&store, &a.connection)?.clone()]
        };
        if profiles.is_empty() {
            return Ok(json!({"connections":[],"hint":"Save a connection in Quarry first."}));
        }
        let (start, mut offset) = if a.cursor.is_empty() {
            (0, 0)
        } else {
            let (page, db) = a
                .cursor
                .split_once(':')
                .context("Pass nextCursor from list_databases")?;
            (page.parse::<usize>()?, db.parse::<usize>()?)
        };
        ensure!(
            start < profiles.len(),
            "Catalog changed. Restart list_databases."
        );
        let mut data = json!({"syntax":{}});
        let mut connections = vec![];
        let mut remaining: usize = 28 * 1024;
        let count = profiles.len();
        let mut entries = stream::iter(profiles.into_iter().skip(start).take(24))
            .map(|p| {
                let engine = p.engine.clone();
                let entry = self.catalog_entry(store.clone(), p, a.offline);
                async move { (engine, entry.await) }
            })
            .buffered(6);
        let mut index = start;
        while let Some((kind, mut entry)) = entries.next().await {
            let dbs = entry.as_object_mut().unwrap().remove("databases");
            let overhead = serde_json::to_vec(&entry)?.len() + 32;
            if overhead + 1024 > remaining && !connections.is_empty() {
                break;
            }
            remaining = remaining.saturating_sub(overhead);
            let mut partial = false;
            if let Some(Value::Array(names)) = dbs {
                ensure!(
                    offset <= names.len(),
                    "Database list changed. Restart list_databases."
                );
                let mut page = vec![];
                for name in names.into_iter().skip(offset) {
                    let size = serde_json::to_vec(&name)?.len() + 1;
                    if size > remaining {
                        ensure!(
                            !page.is_empty(),
                            "A database name exceeds the result budget."
                        );
                        partial = true;
                        break;
                    }
                    remaining -= size;
                    page.push(name);
                    offset += 1;
                }
                entry["databases"] = Value::Array(page);
            }
            let engine = entry["engine"].as_str().unwrap();
            data["syntax"][engine] = json!(syntax(&kind));
            connections.push(entry);
            if partial {
                break;
            }
            offset = 0;
            index += 1;
        }
        data["connections"] = Value::Array(connections);
        if index < count {
            data["nextCursor"] = json!(format!("{index}:{offset}"));
        }
        Ok(data)
    }

    async fn catalog_entry(
        &self,
        store: Arc<Store>,
        mut p: super::Profile,
        offline: bool,
    ) -> Value {
        let mut entry = json!({
            "id":p.id, "name":p.name, "engine":p.engine,
            "default":p.database, "readOnly":p.read_only
        });
        if offline {
            return entry;
        }
        let load = async {
            // A renamed or removed default database should not block discovery.
            if matches!(
                p.engine,
                Engine::Mysql | Engine::Mariadb | Engine::Sqlserver
            ) {
                p.database.clear();
            }
            let target = self.target(store, &p, String::new()).await?;
            target
                .run(Request {
                    action: "databases".into(),
                    ..Default::default()
                })
                .await
        };
        match tokio::time::timeout(Duration::from_secs(10), load).await {
            Ok(Ok(out)) => {
                entry["databases"] = Value::Array(
                    out.objects
                        .into_iter()
                        .map(|o| Value::String(o.name))
                        .collect(),
                )
            }
            Ok(Err(e)) => entry["error"] = json!(format!("{e:#}")),
            Err(_) => {
                entry["error"] = json!("Listing timed out. Retry this connection separately.")
            }
        }
        entry
    }
}

impl Target<'_> {
    pub(super) async fn objects(&self, a: &Args) -> Result<Value> {
        let limit = a.limit.unwrap_or(100);
        let redis = self.redis();
        let offset = if redis || a.cursor.is_empty() {
            0
        } else {
            a.cursor
                .parse::<usize>()
                .context("Use nextCursor from list_objects")?
        };
        let mut out = self
            .run(Request {
                action: "objects".into(),
                limit,
                filter: a.filter.clone(),
                cursor: a.cursor.clone(),
                ..Default::default()
            })
            .await?;
        if !redis {
            if !a.filter.is_empty() {
                let needle = a.filter.to_lowercase();
                out.objects
                    .retain(|o| o.name.to_lowercase().contains(&needle));
            }
            ensure!(
                offset <= out.objects.len(),
                "Cursor out of range. Restart list_objects."
            );
            if offset.saturating_add(limit) < out.objects.len() {
                out.cursor = (offset + limit).to_string();
            }
            out.objects = out.objects.into_iter().skip(offset).take(limit).collect();
        }
        let schemas = matches!(self.profile.engine, Engine::Postgresql | Engine::Sqlserver);
        let fields = if schemas {
            json!(["name", "kind", "schema"])
        } else {
            json!(["name", "kind"])
        };
        let objects = out
            .objects
            .into_iter()
            .map(|o| {
                if schemas {
                    json!([o.name, o.kind, o.schema])
                } else {
                    json!([o.name, o.kind])
                }
            })
            .collect::<Vec<_>>();
        let mut data = json!({"fields":fields, "objects":objects});
        if !out.cursor.is_empty() {
            data["nextCursor"] = json!(out.cursor);
        }
        if !out.message.is_empty() {
            data["note"] = json!(out.message);
        }
        Ok(data)
    }

    pub(super) async fn describe(&self, a: Args) -> Result<Value> {
        ensure!(
            a.schema.is_empty()
                || matches!(self.profile.engine, Engine::Postgresql | Engine::Sqlserver),
            "schema applies to SQL Server and PostgreSQL. Use database for the DB name."
        );
        let mut data = json!({});
        let mut successful = false;
        let mut results = stream::iter(a.objects)
            .map(|object| {
                let schema = a.schema.clone();
                async move {
                    let result = self.describe_one(&object, schema).await;
                    (object, result)
                }
            })
            .buffered(4);
        while let Some((object, result)) = results.next().await {
            let value = match result {
                Ok(v) => {
                    successful = true;
                    v
                }
                Err(e) => json!({"error":format!("{e:#}")}),
            };
            data[object] = value;
        }
        ensure!(successful, "{data}");
        Ok(data)
    }

    async fn describe_one(&self, object: &str, schema: String) -> Result<Value> {
        let req = Request {
            action: "describe".into(),
            schema,
            object: object.into(),
            ..Default::default()
        };
        if self.profile.engine == Engine::Mongodb {
            // Sample names/types only. Lack of listIndexes permission should not
            // hide an otherwise readable collection, and vice versa.
            let browse = Request {
                action: "browse".into(),
                limit: 5,
                ..req.clone()
            };
            let (indexes, samples) = tokio::join!(self.run(req), self.run(browse));
            let mut info = json!({});
            match indexes {
                Ok(out) => {
                    info["indexes"] = Value::Array(
                        out.rows
                            .into_iter()
                            .map(|row| json!({"name":row[0],"keys":row[1],"unique":row[2]}))
                            .collect(),
                    )
                }
                Err(e) if samples.as_ref().is_ok_and(|s| !s.documents.is_empty()) => {
                    info["indexError"] = json!(format!("{e:#}"))
                }
                Err(e) => return Err(e),
            }
            match samples {
                Ok(out) => info["sampledFields"] = sampled_fields(out),
                Err(e) => info["sampleError"] = json!(format!("{e:#}")),
            }
            return Ok(info);
        }
        let out = self.run(req).await?;
        if self.redis() {
            let mut meta = out.documents.into_iter().next().context("Key not found")?;
            if meta["ttl"] == -1 {
                meta["expires"] = json!(false);
            } else {
                meta["ttlUnit"] = json!("seconds");
            }
            return Ok(meta);
        }
        let mut columns = vec![];
        for c in out.columns {
            let mut kind = c.kind;
            if c.primary {
                kind.push_str(" PK");
            }
            if c.generated {
                kind.push_str(" generated");
            }
            if c.nullable {
                kind.push_str(" nullable");
            }
            columns.push(json!([c.name, kind]));
        }
        Ok(json!({"columns":columns}))
    }
}

// Bound schema discovery even for deeply nested, heterogeneous collections.
// Include paths rather than raw documents so the model can compose a projection.
fn sampled_fields(out: Output) -> Value {
    type Fields = BTreeMap<String, BTreeSet<&'static str>>;
    fn visit(map: &mut Fields, path: &str, value: &Value, depth: u8) {
        if map.len() >= 128 || path.len() > 256 {
            return;
        }
        let kind = match value {
            Value::Null => "null",
            Value::Bool(_) => "bool",
            Value::String(_) => "string",
            Value::Number(_) => "number",
            Value::Array(_) => "array",
            Value::Object(o) if o.contains_key("$oid") => "ObjectId",
            Value::Object(o) if o.contains_key("$date") => "date",
            Value::Object(o) if o.contains_key("$numberLong") => "long",
            Value::Object(o) if o.contains_key("$numberDouble") => "double",
            Value::Object(o) if o.contains_key("$numberDecimal") => "decimal",
            Value::Object(_) => "object",
        };
        if !path.is_empty() {
            map.entry(path.to_owned()).or_default().insert(kind);
        }
        if depth == 0 {
            return;
        }
        match value {
            Value::Object(doc) if kind == "object" => {
                for (name, field) in doc.iter().take(128) {
                    if map.len() >= 128 {
                        break;
                    }
                    let key = if path.is_empty() {
                        name.clone()
                    } else {
                        format!("{path}.{name}")
                    };
                    visit(map, &key, field, depth - 1);
                }
            }
            Value::Array(values) => {
                for item in values.iter().take(2) {
                    visit(map, &format!("{path}[]"), item, depth - 1);
                }
            }
            _ => {}
        }
    }
    let mut fields = Fields::new();
    for doc in &out.documents {
        visit(&mut fields, "", doc, 4);
    }
    Value::Object(
        fields
            .into_iter()
            .map(|(k, types)| {
                (
                    k,
                    Value::String(types.into_iter().collect::<Vec<_>>().join("|")),
                )
            })
            .collect(),
    )
}
