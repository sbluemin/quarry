//! SQL backends use a fresh session per operation. Only the console and the
//! WHERE editor accept SQL text. Grid edits always use bound values.
use crate::model::{
    Column, ColumnReference, DbObject, Engine, ForeignKey, Output, Profile, Request,
};
use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;

mod mysql;
mod postgres;
mod sqlserver;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Dialect {
    Mysql,
    Postgres,
    SqlServer,
}

pub async fn run(p: &Profile, password: &str, r: &Request) -> Result<Output> {
    let database = if r.database.is_empty() {
        &p.database
    } else {
        &r.database
    };
    if matches!(r.action.as_str(), "insert" | "update" | "delete") {
        ensure!(
            !p.read_only && r.confirmed,
            "변경 권한과 확인이 필요합니다."
        );
    }
    match p.engine {
        Engine::Mysql | Engine::Mariadb => {
            let mut client =
                mysql::connect(p, password, database, p.read_only || !r.confirmed).await?;
            dispatch(&mut client, r, database).await
        }
        Engine::Postgresql => {
            let mut client =
                postgres::connect(p, password, database, p.read_only || !r.confirmed).await?;
            Box::pin(dispatch(&mut client, r, database))
                .await
                .map_err(postgres::diagnostic)
        }
        Engine::Sqlserver => {
            let mut client = sqlserver::connect(p, password, database).await?;
            dispatch(&mut client, r, database).await
        }
        _ => bail!("SQL 연결이 아닙니다."),
    }
}

// Read a single cursor instead of replaying OFFSET pages. This also works
// when a table has no unique key or the order contains duplicate values.
pub(crate) async fn export(
    p: &Profile,
    password: &str,
    r: &Request,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    match p.engine {
        Engine::Mysql | Engine::Mariadb => {
            let mut client = mysql::connect(p, password, &r.database, true).await?;
            let query = export_query(&mut client, r).await?;
            mysql::export(&mut client, &query, writer).await
        }
        Engine::Postgresql => {
            let mut client = postgres::connect(p, password, &r.database, true).await?;
            let query = export_query(&mut client, r)
                .await
                .map_err(postgres::diagnostic)?;
            postgres::export(&mut client, &query, writer)
                .await
                .map_err(postgres::diagnostic)
        }
        Engine::Sqlserver => {
            let mut client = sqlserver::connect(p, password, &r.database).await?;
            let query = export_query(&mut client, r).await?;
            sqlserver::export(&mut client, &query, writer).await
        }
        _ => bail!("SQL 연결이 아닙니다."),
    }
}

async fn export_query<C: Session>(client: &mut C, r: &Request) -> Result<String> {
    if r.action == "execute" {
        return Ok(r.query.clone());
    }
    ensure!(
        !r.database.is_empty() && !r.object.is_empty(),
        "데이터베이스와 테이블을 선택하세요."
    );
    let dialect = C::DIALECT;
    let schema = dialect.schema(&r.database, &r.schema);
    let columns = client.describe(schema, &r.object).await?.columns;
    ensure!(
        !columns.is_empty(),
        "테이블을 찾을 수 없거나 열람 권한이 없습니다."
    );
    let table = format!("{}.{}", dialect.ident(schema), dialect.ident(&r.object));
    dialect.select(r, &table, &columns)
}

// The column catalog and its outgoing references arrive in a single result
// ordered by column position. A column can participate in multiple keys.
#[derive(Default)]
struct Description {
    columns: Vec<Column>,
    identity: Option<String>,
    keys: std::collections::BTreeMap<String, (u64, ForeignKey)>,
}

struct ReferencePart {
    name: String,
    schema: String,
    table: String,
    target: String,
    count: u64,
}

impl Description {
    fn push(&mut self, column: Column, part: Option<ReferencePart>) {
        if let Some(part) = part {
            let (_, key) = self.keys.entry(part.name.clone()).or_insert_with(|| {
                (
                    part.count,
                    ForeignKey {
                        name: part.name,
                        schema: part.schema,
                        table: part.table,
                        columns: Vec::new(),
                    },
                )
            });
            key.columns.push(ColumnReference {
                source: column.name.clone(),
                target: part.target,
            });
        }
        if self
            .columns
            .last()
            .is_none_or(|last| last.name != column.name)
        {
            self.columns.push(column);
        }
    }
}

struct WriteResult {
    affected: u64,
    identity: Option<String>,
}

trait Session {
    const DIALECT: Dialect;
    async fn version(&mut self) -> Result<String>;
    async fn databases(&mut self) -> Result<Vec<DbObject>>;
    async fn objects(&mut self) -> Result<Vec<DbObject>>;
    async fn describe(&mut self, schema: &str, table: &str) -> Result<Description>;
    async fn query(&mut self, sql: &str, limit: usize, read_console: bool) -> Result<Output>;
    async fn change(&mut self, statement: Statement) -> Result<WriteResult>;
}

async fn dispatch<C: Session>(client: &mut C, r: &Request, database: &str) -> Result<Output> {
    let mut out = Output::default();
    let limit = r.limit.clamp(1, 1000);
    match r.action.as_str() {
        "test" => out.message = client.version().await?,
        "databases" => out.objects = client.databases().await?,
        "objects" => {
            ensure!(!database.is_empty(), "데이터베이스를 선택하세요.");
            out.objects = client.objects().await?;
        }
        "execute" => {
            ensure!(!r.query.trim().is_empty(), "실행할 SQL을 입력하세요.");
            // An unconfirmed console query passed the single-read guard. It
            // can be stopped as soon as we know there is a next row. Confirmed
            // batches must be fully consumed to surface later write errors.
            out = client.query(&r.query, limit, !r.confirmed).await?;
        }
        "describe" | "browse" | "count" | "insert" | "update" | "delete" => {
            ensure!(
                !database.is_empty() && !r.object.is_empty(),
                "데이터베이스와 테이블을 선택하세요."
            );
            let dialect = C::DIALECT;
            let schema = dialect.schema(database, &r.schema);
            let table = format!("{}.{}", dialect.ident(schema), dialect.ident(&r.object));
            if r.action == "count" {
                // Counting is explicit. It needs neither a schema lookup nor
                // the sort or page bounds used for browsing.
                let aggregate = match dialect {
                    Dialect::Mysql | Dialect::Postgres => "COUNT(*) AS row_count",
                    Dialect::SqlServer => "COUNT_BIG(*) AS row_count",
                };
                let sql = dialect.filtered(r, &table, aggregate)?;
                return client.query(&sql, 1, false).await;
            }
            let Description {
                columns,
                keys,
                identity,
            } = client.describe(schema, &r.object).await?;
            ensure!(
                !columns.is_empty(),
                "테이블을 찾을 수 없거나 열람 권한이 없습니다."
            );
            match r.action.as_str() {
                "describe" => out.columns = columns,
                "browse" => {
                    let sql = dialect.browse(r, &table, &columns, limit + 1)?;
                    out = client.query(&sql, limit, false).await?;
                    ensure!(
                        columns
                            .iter()
                            .map(|c| &c.name)
                            .eq(out.columns.iter().map(|c| &c.name)),
                        "조회 도중 테이블 구조가 바뀌었습니다. 새로고침하세요."
                    );
                    out.source_query = Some(dialect.browse(r, &table, &columns, limit)? + ";");
                    out.columns = columns;
                }
                _ => {
                    let stmt = dialect.change(r, &table, &columns)?;
                    let result = client.change(stmt).await?;
                    out.affected = Some(result.affected);
                    if r.action == "insert" && result.affected == 1 {
                        // Never guess from order, MAX(id), or a partial composite key.
                        let mut primary = columns.iter().filter(|c| c.primary);
                        if let (Some(key), None, Some(value)) =
                            (primary.next(), primary.next(), result.identity)
                            && identity.as_ref() == Some(&key.name)
                        {
                            out.inserted_key = Some(serde_json::json!({(key.name.clone()): value}));
                        }
                    }
                }
            }
            // Missing permissions or hidden columns must never turn a
            // composite reference into a partial predicate.
            if !out.columns.is_empty() {
                out.foreign_keys = keys
                    .into_values()
                    .filter(|(count, key)| *count == key.columns.len() as u64)
                    .map(|(_, key)| key)
                    .collect();
            }
        }
        _ => bail!("지원하지 않는 SQL 작업입니다."),
    }
    Ok(out)
}

fn column<'a>(cols: &'a [Column], name: &str) -> Result<&'a Column> {
    cols.iter()
        .find(|c| c.name == name)
        .with_context(|| format!("열을 찾을 수 없습니다: {name}"))
}

impl Dialect {
    fn schema<'a>(self, database: &'a str, schema: &'a str) -> &'a str {
        match self {
            Self::Mysql => database,
            Self::SqlServer if schema.is_empty() => "dbo",
            Self::Postgres if schema.is_empty() => "public",
            Self::SqlServer | Self::Postgres => schema,
        }
    }

    fn ident(self, raw: &str) -> String {
        match self {
            Self::Postgres => format!("\"{}\"", raw.replace('"', "\"\"")),
            Self::Mysql => format!("`{}`", raw.replace('`', "``")),
            Self::SqlServer => format!("[{}]", raw.replace(']', "]]")),
        }
    }

    fn fields(self, cols: &[Column]) -> String {
        // Explicit names include invisible columns and keep metadata aligned.
        cols.iter()
            .map(|c| self.ident(&c.name))
            .collect::<Vec<_>>()
            .join(", ")
    }

    fn filtered(self, r: &Request, table: &str, fields: &str) -> Result<String> {
        let mut sql = format!("SELECT {fields}\nFROM {table}");
        let filter = r.filter.trim();
        if !filter.is_empty() {
            ensure!(
                !filter.contains([';', '\0'])
                    && (self == Self::Postgres || !filter.contains('#'))
                    && !filter.contains("--")
                    && !filter.contains("/*"),
                "필터에 구분자나 주석을 사용할 수 없습니다."
            );
            sql.push_str(&format!("\nWHERE ({filter})"));
        }
        Ok(sql)
    }

    fn select(self, r: &Request, table: &str, cols: &[Column]) -> Result<String> {
        let mut sql = self.filtered(r, table, &self.fields(cols))?;
        let mut order = Vec::new();
        if !r.sort.is_empty() {
            let name = self.ident(&column(cols, &r.sort)?.name);
            let direction = if r.desc { "DESC" } else { "ASC" };
            order.push(format!("{name} {direction}"));
        }
        // Stable tie-breaker for paging through duplicate sort values.
        for c in cols.iter().filter(|c| c.primary && c.name != r.sort) {
            order.push(self.ident(&c.name));
        }
        if !order.is_empty() {
            sql.push_str(&format!("\nORDER BY {}", order.join(", ")));
        } else if self == Self::SqlServer {
            sql.push_str("\nORDER BY (SELECT NULL)");
        }
        Ok(sql)
    }

    fn browse(self, r: &Request, table: &str, cols: &[Column], count: usize) -> Result<String> {
        let mut sql = self.select(r, table, cols)?;
        let offset = r.offset;
        sql.push_str(&match self {
            Self::Mysql | Self::Postgres => format!("\nLIMIT {count} OFFSET {offset}"),
            Self::SqlServer => format!("\nOFFSET {offset} ROWS FETCH NEXT {count} ROWS ONLY"),
        });
        Ok(sql)
    }

    fn change(self, r: &Request, table: &str, cols: &[Column]) -> Result<Statement> {
        let mut params = Vec::new();
        let mut check = None;
        let mut bind = |c: &Column, value: &Value| -> Result<String> {
            if value.is_null() {
                ensure!(c.nullable, "{} 열은 NULL을 허용하지 않습니다.", c.name);
                return Ok("NULL".into());
            }
            params.push(Param::parse(c, value, self)?);
            Ok(match self {
                Self::Mysql => "?".into(),
                Self::SqlServer => format!("@P{}", params.len()),
                Self::Postgres => format!("${}", params.len()),
            })
        };
        let mut names = Vec::new();
        let mut values = Vec::new();
        if r.action != "delete" {
            let data = r.data.as_object().context("변경할 값을 지정하세요.")?;
            ensure!(
                r.action == "insert" || !data.is_empty(),
                "변경할 값을 지정하세요."
            );
            for (name, value) in data {
                let c = column(cols, name)?;
                ensure!(
                    !c.generated && !(r.action == "update" && c.primary),
                    "{name} 열은 자동 생성되거나 기본 키여서 변경할 수 없습니다."
                );
                names.push(self.ident(name));
                values.push(bind(c, value)?);
            }
        }
        let sql = if r.action == "insert" {
            if names.is_empty() {
                let defaults = if self == Self::Mysql {
                    "() VALUES ()"
                } else {
                    "DEFAULT VALUES"
                };
                format!("INSERT INTO {table} {defaults}")
            } else {
                format!(
                    "INSERT INTO {table} ({}) VALUES ({})",
                    names.join(", "),
                    values.join(", ")
                )
            }
        } else {
            let keys = r.key.as_object().context("기본 키를 지정하세요.")?;
            let mut predicates = Vec::new();
            for c in cols.iter().filter(|c| c.primary) {
                let value = keys
                    .get(&c.name)
                    .filter(|v| !v.is_null())
                    .context("기본 키 값이 누락되었습니다.")?;
                let marker = bind(c, value)?;
                predicates.push(format!("{} = {marker}", self.ident(&c.name)));
            }
            ensure!(
                !predicates.is_empty() && predicates.len() == keys.len(),
                "모든 기본 키를 정확히 지정해야 합니다."
            );
            if !r.original.is_null() {
                check = Some(self.row_check(r, table, cols, keys.len())?);
            }
            let predicate = predicates.join(" AND ");
            if r.action == "delete" {
                format!("DELETE FROM {table} WHERE {predicate}")
            } else {
                let fields = names
                    .iter()
                    .zip(values)
                    .map(|(k, v)| format!("{k} = {v}"))
                    .collect::<Vec<_>>()
                    .join(", ");
                format!("UPDATE {table} SET {fields} WHERE {predicate}")
            }
        };
        Ok(Statement { sql, params, check })
    }

    fn row_check(
        self,
        r: &Request,
        table: &str,
        cols: &[Column],
        key_count: usize,
    ) -> Result<RowCheck> {
        let original = r
            .original
            .as_object()
            .context("원본 행 데이터가 올바르지 않습니다.")?;
        ensure!(
            original.len() == cols.len() && cols.iter().all(|c| original.contains_key(&c.name)),
            "테이블 구조가 바뀌었습니다. 새로고침 후 다시 시도하세요."
        );
        let expected = cols.iter().map(|c| original[&c.name].clone()).collect();
        let predicate = cols
            .iter()
            .filter(|c| c.primary)
            .enumerate()
            .map(|(i, c)| {
                let name = self.ident(&c.name);
                match self {
                    Self::Mysql => format!("{name} = @quarry_key{}", i + 1),
                    Self::SqlServer => format!("{name} = @P{}", i + 1),
                    Self::Postgres => format!("{name} = ${}", i + 1),
                }
            })
            .collect::<Vec<_>>()
            .join(" AND ");
        let fields = self.fields(cols);
        let sql = match self {
            Self::Mysql => {
                format!("SELECT {fields} FROM {table} WHERE {predicate} LIMIT 2 FOR UPDATE")
            }
            Self::Postgres => {
                // Compare exactly the text representation returned by browsing,
                // even for custom types that do not have a Rust binary codec.
                let fields = cols
                    .iter()
                    .map(|c| {
                        // ::text strips CHAR padding and user-defined casts
                        // can differ from the type output used by the grid.
                        let name = self.ident(&c.name);
                        format!("CASE WHEN {name} IS DISTINCT FROM NULL THEN pg_catalog.format('%s', {name}) END")
                    })
                    .collect::<Vec<_>>()
                    .join(", ");
                format!("SELECT {fields} FROM {table} WHERE {predicate} LIMIT 2 FOR UPDATE")
            }
            Self::SqlServer => format!(
                "SELECT TOP (2) {fields} FROM {table} WITH (UPDLOCK,HOLDLOCK) WHERE {predicate}"
            ),
        };
        Ok(RowCheck {
            sql,
            key_count,
            names: cols.iter().map(|c| c.name.clone()).collect(),
            expected,
            object: r.object.clone(),
        })
    }
}

struct Statement {
    sql: String,
    params: Vec<Param>,
    check: Option<RowCheck>,
}

struct RowCheck {
    sql: String,
    // Only key parameters are needed for the locking read. They always
    // occupy the tail of the DML parameter list, even for a composite key.
    key_count: usize,
    names: Vec<String>,
    expected: Vec<Value>,
    object: String,
}

impl RowCheck {
    fn verify(&self, rows: &[Vec<Value>]) -> Result<()> {
        let [current] = rows else {
            bail!("원본 행을 찾을 수 없습니다. 새로고침 후 다시 시도하세요.");
        };
        ensure!(
            current.len() == self.expected.len(),
            "조회한 열 구성이 달라졌습니다. 새로고침하세요."
        );
        if !current
            .iter()
            .zip(&self.expected)
            .all(|(a, b)| match (a, b) {
                // JSON.stringify emits e.g. 1.0 as 1. Exact decimals and
                // integers outside the JS-safe range travel as strings.
                (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
                _ => a == b,
            })
        {
            let values = self
                .names
                .iter()
                .cloned()
                .zip(current.iter().cloned())
                .collect();
            return Err(crate::model::EditConflict(values).into());
        }
        Ok(())
    }
}

enum Param {
    Text(String),
    Binary(Vec<u8>),
    Int(i64),
    UInt(u64),
}

impl Param {
    fn parse(c: &Column, value: &Value, dialect: Dialect) -> Result<Self> {
        let text = match value {
            Value::String(s) => s.clone(),
            Value::Bool(b) if dialect == Dialect::Postgres => b.to_string(),
            Value::Bool(b) => u8::from(*b).to_string(),
            _ => value.to_string(),
        };
        // Array elements are parsed by PostgreSQL's text input function,
        // including typemods such as numeric(12,2)[].
        if dialect == Dialect::Postgres && c.kind.ends_with("[]") {
            return Ok(Self::Text(text));
        }
        let kind = c
            .kind
            .split(['(', ' '])
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        match kind.as_str() {
            "binary" | "varbinary" | "blob" | "tinyblob" | "mediumblob" | "longblob" | "image"
            | "bytea" => {
                let hex = text
                    .strip_prefix("0x")
                    .context("이진 데이터는 0x로 시작하는 16진수여야 합니다.")?;
                ensure!(
                    hex.len() % 2 == 0 && hex.is_ascii(),
                    "잘못된 이진 데이터입니다."
                );
                Ok(Self::Binary(
                    (0..hex.len())
                        .step_by(2)
                        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
                        .collect::<Result<_, _>>()?,
                ))
            }
            // MySQL compares string bindings and integer columns as floats.
            // Use integer parameters to avoid losing precision in BIGINT keys.
            "tinyint" | "smallint" | "int" | "integer" | "mediumint" | "bigint" => {
                if dialect == Dialect::Mysql && c.kind.contains("unsigned") {
                    Ok(Self::UInt(text.parse().context("양의 정수를 입력하세요.")?))
                } else {
                    Ok(Self::Int(text.parse().context("정수를 입력하세요.")?))
                }
            }
            "bit" if dialect == Dialect::Mysql => Ok(Self::UInt(text.parse()?)),
            "decimal" | "numeric" => {
                validate_decimal(c, &text)?;
                Ok(Self::Text(text))
            }
            _ => Ok(Self::Text(text)),
        }
    }
}

// The live catalog can differ from the one used to open the editor.
// Do not let a narrower DECIMAL silently round a confirmed price.
fn validate_decimal(column: &Column, text: &str) -> Result<()> {
    let Some((precision, scale)) = column
        .kind
        .split_once('(')
        .and_then(|(_, rest)| rest.split_once(')'))
        .and_then(|(spec, _)| spec.split_once(','))
    else {
        return Ok(());
    };
    let places: usize = precision.trim().parse()?;
    let scale: i32 = scale.trim().parse()?;
    let fractional_places = scale.max(0) as usize;
    let trailing_zeroes = if scale < 0 {
        scale.unsigned_abs() as usize
    } else {
        0
    };
    let leading_zeroes = fractional_places.saturating_sub(places);
    let integer_places = places.saturating_sub(fractional_places) + trailing_zeroes;
    let digits = text.strip_prefix(['-', '+']).unwrap_or(text);
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    ensure!(
        (!whole.is_empty() || !fraction.is_empty())
            && whole
                .bytes()
                .chain(fraction.bytes())
                .all(|c| c.is_ascii_digit())
            && !(text.starts_with('-') && column.kind.contains("unsigned"))
            && whole.trim_start_matches('0').len() <= integer_places
            && fraction.trim_end_matches('0').len() <= fractional_places
            && whole.bytes().rev().take(trailing_zeroes).all(|b| b == b'0')
            && fraction.bytes().take(leading_zeroes).all(|b| b == b'0'),
        "{} 열은 {} 형식입니다. 정수와 소수 자릿수를 확인하세요.",
        column.name,
        column.kind
    );
    Ok(())
}

fn binary(bytes: &[u8]) -> Value {
    use std::fmt::Write;
    let mut text = String::with_capacity(2 + bytes.len() * 2);
    text.push_str("0x");
    for b in bytes {
        write!(text, "{b:02X}").expect("writing into String");
    }
    Value::String(text)
}

fn integer(n: i64) -> Value {
    if n.unsigned_abs() > 9_007_199_254_740_991 {
        Value::String(n.to_string())
    } else {
        n.into()
    }
}

const MAX_SETS: usize = 32;
const MAX_BYTES: usize = 16 * 1024 * 1024;

// Use the server's result boundaries. SQL text can contain semicolons inside
// literals, and even one procedure call can return several grids.
struct ResultSets {
    grids: Vec<Output>,
    limit: usize,
    remaining: usize,
    affected: Option<u64>,
    omitted: bool,
}

impl ResultSets {
    fn new(limit: usize) -> Self {
        Self {
            grids: Vec::new(),
            limit,
            remaining: MAX_BYTES,
            affected: None,
            omitted: false,
        }
    }

    fn begin(&mut self, columns: Vec<Column>) -> Result<()> {
        if self.grids.len() == MAX_SETS {
            self.omitted = true;
            return Ok(());
        }
        // A SELECT with no rows still has metadata and deserves its own tab.
        charge(&mut self.remaining, serde_json::to_vec(&columns)?.len())?;
        self.grids.push(Output {
            columns,
            ..Default::default()
        });
        Ok(())
    }

    // Defer decoding discarded rows. Only single, guarded reads can safely
    // stop here. A confirmed batch must still be drained for later results/errors.
    fn row(&mut self, decode: impl FnOnce() -> Result<Vec<Value>>) -> Result<bool> {
        if self.omitted {
            return Ok(false);
        }
        let grid = self
            .grids
            .last_mut()
            .context("결과의 열 정보를 찾을 수 없습니다.")?;
        if grid.rows.len() >= self.limit {
            grid.more = true;
            return Ok(false);
        }
        let row = decode()?;
        let bytes = row
            .iter()
            .map(|v| v.as_str().map_or(16, |s| s.len().max(16)))
            .sum::<usize>();
        charge(&mut self.remaining, bytes)?;
        grid.rows.push(row);
        Ok(true)
    }

    fn finish(mut self) -> Output {
        let mut out = if self.grids.is_empty() {
            Output::default()
        } else {
            self.grids.remove(0)
        };
        out.affected = self.affected;
        out.extra_results = self.grids;
        if self.omitted {
            out.message = format!("처음 {MAX_SETS}개 결과만 표시합니다.");
        }
        out
    }
}

fn charge(remaining: &mut usize, bytes: usize) -> Result<()> {
    *remaining = remaining
        .checked_sub(bytes)
        .context("결과가 16 MB를 초과합니다. 조회할 열 또는 행을 줄이세요.")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn grids_have_independent_limits_and_flat_wire_format() -> Result<()> {
        let mut sets = ResultSets::new(1);
        sets.begin(columns().to_vec())?;
        assert!(sets.row(|| Ok(vec![json!(1), Value::Null]))?);
        assert!(!sets.row(|| panic!("over-limit row was decoded"))?);
        sets.begin(columns().to_vec())?;
        assert!(sets.row(|| Ok(vec![json!(2), json!("ok")]))?);
        let wire = serde_json::to_value(sets.finish())?;
        assert_eq!(wire["more"], true);
        let second = &wire["extraResults"][0];
        assert_eq!(second["rows"], json!([[2, "ok"]]));
        assert_eq!(second["more"], false);
        assert!(second.get("extraResults").is_none());
        assert!(
            serde_json::to_value(Output::default())?
                .get("extraResults")
                .is_none()
        );
        Ok(())
    }

    #[test]
    fn limits_cover_the_whole_batch_including_empty_grids() -> Result<()> {
        let mut sets = ResultSets::new(10);
        for _ in 0..=MAX_SETS {
            sets.begin(columns().to_vec())?;
        }
        assert!(!sets.row(|| panic!("omitted grid was decoded"))?);
        let out = sets.finish();
        assert_eq!(out.extra_results.len() + 1, MAX_SETS);
        assert!(!out.message.is_empty());
        assert!(out.extra_results.last().unwrap().rows.is_empty());

        let mut sets = ResultSets::new(10);
        sets.remaining = 2 * serde_json::to_vec(&columns())?.len() + 32;
        sets.begin(columns().to_vec())?;
        sets.row(|| Ok(vec![json!(1), json!("ok")]))?;
        sets.begin(columns().to_vec())?;
        assert!(sets.row(|| Ok(vec![json!(2), Value::Null])).is_err());
        Ok(())
    }

    fn columns() -> [Column; 2] {
        [
            Column {
                name: "id".into(),
                kind: "bigint".into(),
                primary: true,
                generated: true,
                ..Default::default()
            },
            Column {
                name: "order".into(),
                kind: "varchar(10)".into(),
                nullable: true,
                ..Default::default()
            },
        ]
    }

    #[test]
    fn quote_identifiers_and_bind_values() {
        let mut req = Request {
            action: "update".into(),
            data: json!({"order": "x' OR 1=1; --"}),
            key: json!({"id": "9223372036854775807"}),
            ..Default::default()
        };
        let statement = Dialect::SqlServer.change(&req, "[t]", &columns()).unwrap();
        assert_eq!(
            statement.sql,
            "UPDATE [t] SET [order] = @P1 WHERE [id] = @P2"
        );
        assert!(matches!(statement.params[1], Param::Int(i64::MAX)));
        let stmt = Dialect::Mysql.change(&req, "t", &columns()).unwrap();
        assert_eq!(stmt.sql, "UPDATE t SET `order` = ? WHERE `id` = ?");
        assert_eq!(Dialect::SqlServer.ident("a]b"), "[a]]b]");
        assert_eq!(Dialect::Mysql.ident("a`b"), "`a``b`");
        req.data = json!({"id": 3});
        assert!(Dialect::Mysql.change(&req, "t", &columns()).is_err());
        req.key = json!({});
        req.action = "delete".into();
        assert!(Dialect::SqlServer.change(&req, "t", &columns()).is_err());
    }

    #[test]
    fn paging_uses_pk_tie_break_and_rejects_unknown_sort() {
        let mut r = Request {
            sort: "order".into(),
            desc: true,
            offset: 200,
            ..Default::default()
        };
        let sql = Dialect::SqlServer.browse(&r, "t", &columns(), 100).unwrap();
        assert!(
            sql.ends_with("ORDER BY [order] DESC, [id]\nOFFSET 200 ROWS FETCH NEXT 100 ROWS ONLY")
        );
        r.sort = "id DESC".into();
        assert!(Dialect::Mysql.browse(&r, "t", &columns(), 1).is_err());
    }
}
