use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::LazyLock;

pub(super) fn definitions() -> &'static Value {
    static DEFS: LazyLock<Value> = LazyLock::new(|| {
        let connection = json!({"type":"string","minLength":1});
        let database = json!({"type":"string","minLength":1});
        let limit = json!({"type":"integer","minimum":1,"maximum":500,"default":25});
        let query = json!({"anyOf":[{"type":"string","minLength":1},{"type":"object","minProperties":1}],"description":"SQL, Redis CLI or Mongo command object/EJSON string (command key first)."});
        let mut command =
            json!({"connection":connection,"database":database,"query":query,"limit":limit});
        let mut read = command.clone();
        read["compareWith"] = json!({"type":"array","items":{"type":"string","minLength":1},"maxItems":5,"description":"Also run this read on these other connections in parallel."});
        command["allowBatch"] = json!({"type":"boolean","description":"Only for explicitly approved SQL batches or unparsed dialect syntax. Partial commits possible."});
        let tool = |name: &str, description: &str, properties: Value, required: &[&str]| {
            json!({
                "name":name,"description":description,
                "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},
                "annotations":{"readOnlyHint":name!="execute","destructiveHint":name=="execute"}
            })
        };
        json!([
            tool(
                "list_databases",
                "Start here for connection IDs, access, dialects and databases. offline skips DB access. Follow nextCursor.",
                json!({"connection":connection,"cursor":{"type":"string"},"offline":{"type":"boolean","default":false}}),
                &[]
            ),
            tool(
                "list_objects",
                "Tables, views, collections, Redis keys (all primaries, unordered). Pass nextCursor as cursor even after empty pages.",
                json!({"connection":connection,"database":database,"filter":{"type":"string","description":"Name substring, or Redis glob e.g. user:*"},"cursor":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":500,"default":100}}),
                &["connection"]
            ),
            tool(
                "describe",
                "Inspect up to 12 objects together. SQL columns and PK, MongoDB sampled fields and indexes, Redis type/size/TTL.",
                json!({"connection":connection,"database":database,"schema":{"type":"string","description":"SQL Server (dbo) or PostgreSQL (public)"},"objects":{"type":"array","minItems":1,"maxItems":12,"items":{"type":"string","minLength":1}}}),
                &["connection", "objects"]
            ),
            tool(
                "query",
                "One read. Alias aggregates. Exact decimals and large integers may be strings. If more, page in query.",
                read,
                &["connection", "query"]
            ),
            tool(
                "execute",
                "Authorized SQL DDL/DML, MongoDB or Redis write. One statement by default. limit only caps returned rows.",
                command,
                &["connection", "query"]
            )
        ])
    });
    &DEFS
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub(super) struct Args {
    pub connection: String,
    pub database: String,
    pub schema: String,
    pub objects: Vec<String>,
    pub query: Value,
    pub cursor: String,
    pub filter: String,
    pub limit: Option<usize>,
    pub offline: bool,
    #[serde(rename = "compareWith")]
    pub compare_with: Vec<String>,
    #[serde(rename = "allowBatch")]
    pub allow_batch: bool,
}

pub(super) fn parse(name: &str, args: Value) -> Result<Args> {
    let def = definitions()
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == name)
        .context("Unknown tool")?;
    let schema = &def["inputSchema"];
    let map = args.as_object().context("Expected an arguments object")?;
    for key in schema["required"].as_array().unwrap() {
        let key = key.as_str().unwrap();
        ensure!(map.contains_key(key), "Missing argument: {key}");
    }
    for (key, value) in map {
        let prop = schema["properties"]
            .get(key)
            .with_context(|| format!("Unexpected {name} argument: {key}"))?;
        ensure!(!value.is_null(), "Omit {key} instead of passing null");
        if prop.get("minLength").is_some() {
            ensure!(
                value.as_str().is_some_and(|s| !s.trim().is_empty()),
                "{key} must be a nonempty string"
            );
        }
    }
    let a: Args = serde_json::from_value(args)?;
    if matches!(name, "query" | "execute") {
        ensure!(
            a.query.as_str().is_some_and(|s| !s.trim().is_empty())
                || a.query.as_object().is_some_and(|o| !o.is_empty()),
            "query requires a command string or a MongoDB command object"
        );
    }
    if let Some(n) = a.limit {
        ensure!((1..=500).contains(&n), "limit must be 1..500");
    }
    ensure!(
        a.compare_with.len() <= 5 && a.compare_with.iter().all(|s| !s.trim().is_empty()),
        "compareWith takes up to 5 other connection IDs"
    );
    if name == "describe" {
        ensure!(
            (1..=12).contains(&a.objects.len()) && a.objects.iter().all(|s| !s.is_empty()),
            "Provide 1..12 nonempty object names"
        );
    }
    Ok(a)
}
