use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Engine {
    Mysql,
    Mariadb,
    Sqlserver,
    Postgresql,
    Redis,
    RedisCluster,
    Mongodb,
}

impl Engine {
    pub fn is_sql(&self) -> bool {
        matches!(
            self,
            Self::Mysql | Self::Mariadb | Self::Sqlserver | Self::Postgresql
        )
    }
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub engine: Engine,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub database: String,
    pub tls: bool,
    pub trust_cert: bool,
    pub auth_source: String,
    pub read_only: bool,
    pub color: String,
}
impl Default for Profile {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            engine: Engine::Mysql,
            host: "127.0.0.1".into(),
            port: 3306,
            username: String::new(),
            database: String::new(),
            tls: false,
            trust_cert: false,
            auth_source: "admin".into(),
            read_only: true,
            color: "#33988a".into(),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    // test, databases, objects, describe, browse, count, execute, insert, update, delete, removeEntry
    pub action: String,
    pub database: String,
    pub schema: String,
    pub object: String,
    pub query: String,
    pub filter: String, // SQL WHERE expression (without WHERE), Mongo JSON filter, Redis SCAN pattern in objects
    pub sort: String,   // single column
    pub desc: bool,
    pub limit: usize,
    pub offset: usize,
    pub cursor: String, // Redis SCAN continuation
    pub key: Value,     // PK object, {_id:...}, Redis unused
    pub original: Value,
    pub data: Value, // fields changed, full document on insert, Redis see docs
    pub confirmed: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Column {
    pub name: String,
    pub kind: String,
    pub primary: bool,
    pub nullable: bool,
    pub generated: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DbObject {
    pub name: String,
    pub schema: String,
    pub kind: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ForeignKey {
    pub name: String,
    pub schema: String,
    pub table: String,
    pub columns: Vec<ColumnReference>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ColumnReference {
    pub source: String,
    pub target: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Output {
    pub objects: Vec<DbObject>, // databases/objects
    pub columns: Vec<Column>,   // describe/browse/execute
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub foreign_keys: Vec<ForeignKey>,
    pub rows: Vec<Vec<Value>>, // sql/redis
    pub documents: Vec<Value>, // mongo
    // Editable query for this page. Excludes the driver's one-row lookahead.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_query: Option<String>,
    // Only the identity returned by this insert may be used to reopen the row.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inserted_key: Option<Value>,
    pub affected: Option<u64>,
    pub more: bool,
    pub cursor: String,
    pub message: String, // test version, result info
    pub elapsed_ms: u64,
    // The first grid stays at the root for single-result clients.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub extra_results: Vec<Output>,
}

// Only the editing client should see this snapshot. It is not a successful
// write result and must not be stringified into logs or another error message.
pub(crate) struct EditConflict(pub Value);

impl std::fmt::Display for EditConflict {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("조회 후 다른 작업에서 값을 변경했습니다. 저장하지 않았습니다.")
    }
}

impl std::fmt::Debug for EditConflict {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        std::fmt::Display::fmt(self, f)
    }
}

impl std::error::Error for EditConflict {}
