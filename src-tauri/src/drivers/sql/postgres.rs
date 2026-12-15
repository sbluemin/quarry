//! PostgreSQL sessions use text results to preserve the server's exact
//! representation of decimals, arrays, timestamps, JSON and extension types.
//! Grid writes always use the extended protocol with bound parameters.
use super::*;
use bytes::BytesMut;
use futures_util::{TryStreamExt, pin_mut};
use postgres_native_tls::MakeTlsConnector;
use tokio_postgres::{
    Client, Config, NoTls, SimpleQueryMessage as Message, SimpleQueryRow,
    config::SslMode,
    error::ErrorPosition,
    types::{Format, IsNull, ToSql, Type, to_sql_checked},
};

pub(super) struct Pg {
    client: Client,
    task: tokio::task::JoinHandle<()>,
    // Each session serves a single operation. Browse/export have already
    // described the table, so no extra type lookup is needed.
    columns: Vec<Column>,
    identity: Option<String>,
}

impl Drop for Pg {
    fn drop(&mut self) {
        // Do not keep buffering a long stream after cancellation or lookahead.
        self.task.abort();
    }
}

pub(super) fn diagnostic(err: anyhow::Error) -> anyhow::Error {
    let Some(db) = err
        .downcast_ref::<tokio_postgres::Error>()
        .and_then(|e| e.as_db_error())
    else {
        return err;
    };
    let mut message = format!("PostgreSQL {} · {}", db.code().code(), db.message());
    if let Some(ErrorPosition::Original(n)) = db.position() {
        message.push_str(&format!("\nPosition: {n}"));
    }
    for note in [db.detail(), db.hint()].into_iter().flatten() {
        message.push('\n');
        message.push_str(note);
    }
    anyhow::anyhow!(message)
}

pub(super) async fn connect(
    p: &Profile,
    password: &str,
    database: &str,
    read_only: bool,
) -> Result<Pg> {
    let mut config = Config::new();
    config
        .host(&p.host)
        .port(p.port)
        .user(&p.username)
        .password(password)
        .dbname(if database.is_empty() {
            "postgres"
        } else {
            database
        })
        .application_name("Quarry");
    let (client, task) = if p.tls {
        let tls = native_tls::TlsConnector::builder()
            .danger_accept_invalid_certs(p.trust_cert)
            .danger_accept_invalid_hostnames(p.trust_cert)
            .build()?;
        let (client, connection) = config
            .ssl_mode(SslMode::Require)
            .connect(MakeTlsConnector::new(tls))
            .await
            .map_err(|e| diagnostic(e.into()))?;
        (
            client,
            tokio::spawn(async move {
                let _ = connection.await;
            }),
        )
    } else {
        let (client, connection) = config
            .ssl_mode(SslMode::Disable)
            .connect(NoTls)
            .await
            .map_err(|e| diagnostic(e.into()))?;
        (
            client,
            tokio::spawn(async move {
                let _ = connection.await;
            }),
        )
    };
    let session = Pg {
        client,
        task,
        columns: Vec::new(),
        identity: None,
    };
    let settings = if read_only {
        "SET default_transaction_read_only = on; SET bytea_output = hex; SET standard_conforming_strings = on"
    } else {
        "SET bytea_output = hex; SET standard_conforming_strings = on"
    };
    session
        .client
        .batch_execute(settings)
        .await
        .map_err(|e| diagnostic(e.into()))?;
    Ok(session)
}

// PostgreSQL infers the parameter type from the destination column. Sending
// text in the Bind message works for user-defined enums and arrays too, without
// concatenating SQL or converting exact numerics to f64.
struct Bound(Param);

impl std::fmt::Debug for Bound {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PostgreSQL parameter")
    }
}

impl ToSql for Bound {
    fn to_sql(
        &self,
        _: &Type,
        out: &mut BytesMut,
    ) -> std::result::Result<IsNull, Box<dyn std::error::Error + Send + Sync>> {
        match &self.0 {
            Param::Text(s) => out.extend_from_slice(s.as_bytes()),
            Param::Int(n) => out.extend_from_slice(n.to_string().as_bytes()),
            Param::UInt(n) => out.extend_from_slice(n.to_string().as_bytes()),
            Param::Binary(bytes) => out.extend_from_slice(bytes),
        }
        Ok(IsNull::No)
    }
    fn accepts(_: &Type) -> bool {
        true
    }
    fn encode_format(&self, _: &Type) -> Format {
        if matches!(self.0, Param::Binary(_)) {
            Format::Binary
        } else {
            Format::Text
        }
    }
    to_sql_checked!();
}

fn value(raw: Option<&str>, kind: &str) -> Result<Value> {
    let Some(text) = raw else {
        return Ok(Value::Null);
    };
    Ok(match kind {
        "smallint" | "integer" | "bigint" => integer(text.parse()?),
        "real" | "double precision" => {
            let n = text.parse::<f64>()?;
            if n.is_finite() {
                Value::from(n)
            } else {
                Value::String(text.to_owned())
            }
        }
        "boolean" => Value::Bool(matches!(text, "t" | "true")),
        "bytea" => {
            let hex = text
                .strip_prefix("\\x")
                .context("bytea 값을 읽을 수 없습니다.")?;
            Value::String(format!("0x{}", hex.to_ascii_uppercase()))
        }
        // Preserve NUMERIC scale, non-finite floats and unknown/custom types.
        _ => Value::String(text.to_owned()),
    })
}

fn decode(row: &SimpleQueryRow, cols: &[Column]) -> Result<Vec<Value>> {
    cols.iter()
        .enumerate()
        .map(|(i, c)| value(row.try_get(i)?, &c.kind))
        .collect()
}

const CATALOG: &str = "
SELECT a.attname::text, pg_catalog.format_type(a.atttypid,a.atttypmod),
       EXISTS (SELECT 1 FROM pg_catalog.pg_constraint pk
                WHERE pk.conrelid=t.oid AND pk.contype='p' AND a.attnum=ANY(pk.conkey)),
       NOT a.attnotnull, a.attidentity <> '' OR a.attgenerated <> ''
          OR COALESCE(pg_get_expr(d.adbin,d.adrelid) LIKE 'nextval(%',false),
       f.conname::text, rn.nspname::text, rt.relname::text, ra.attname::text,
       cardinality(f.conkey)
  FROM pg_catalog.pg_class t
  JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
  LEFT JOIN pg_catalog.pg_constraint f ON f.conrelid=t.oid AND f.contype='f' AND a.attnum=ANY(f.conkey)
  LEFT JOIN pg_catalog.pg_class rt ON rt.oid=f.confrelid
  LEFT JOIN pg_catalog.pg_namespace rn ON rn.oid=rt.relnamespace
  LEFT JOIN pg_catalog.pg_attribute ra ON ra.attrelid=rt.oid AND ra.attnum=f.confkey[array_position(f.conkey,a.attnum)]
 WHERE n.nspname=$1 AND t.relname=$2 AND a.attnum>0 AND NOT a.attisdropped
 ORDER BY a.attnum, f.conname";

impl Pg {
    // The simple protocol provides text values, command boundaries and empty
    // grids but no type OIDs. Describe a single console statement without
    // executing it. A multi-statement script may create columns as it runs,
    // so use the names and exact text returned by each grid in that case.
    async fn result_columns(&self, sql: &str) -> Result<Vec<Column>> {
        if !self.columns.is_empty() {
            return Ok(self.columns.clone());
        }
        if !crate::guard::single_sql(&Engine::Postgresql, sql) {
            return Ok(Vec::new());
        }
        let prepared = self.client.prepare(sql).await?;
        Ok(prepared
            .columns()
            .iter()
            .map(|c| Column {
                name: c.name().into(),
                kind: match *c.type_() {
                    Type::INT2 => "smallint",
                    Type::INT4 => "integer",
                    Type::INT8 => "bigint",
                    Type::BOOL => "boolean",
                    Type::FLOAT4 => "real",
                    Type::FLOAT8 => "double precision",
                    _ => c.type_().name(),
                }
                .into(),
                nullable: true,
                ..Default::default()
            })
            .collect())
    }
}

fn columns(fields: &[tokio_postgres::SimpleColumn], metadata: &[Column]) -> Vec<Column> {
    if fields
        .iter()
        .map(|f| f.name())
        .eq(metadata.iter().map(|c| c.name.as_str()))
    {
        return metadata.to_vec();
    }
    fields
        .iter()
        .map(|f| Column {
            name: f.name().into(),
            kind: "text".into(),
            nullable: true,
            ..Default::default()
        })
        .collect()
}

impl Session for Pg {
    const DIALECT: Dialect = Dialect::Postgres;
    async fn version(&mut self) -> Result<String> {
        Ok(self
            .client
            .query_one("SELECT version()", &[])
            .await?
            .try_get(0)?)
    }

    async fn databases(&mut self) -> Result<Vec<DbObject>> {
        let rows = self
            .client
            .query(
                "SELECT datname::text FROM pg_catalog.pg_database
              WHERE datallowconn AND NOT datistemplate
                AND has_database_privilege(datname,'CONNECT') ORDER BY datname",
                &[],
            )
            .await?;
        rows.iter()
            .map(|r| {
                Ok(DbObject {
                    name: r.try_get(0)?,
                    schema: String::new(),
                    kind: "database".into(),
                })
            })
            .collect()
    }

    async fn objects(&mut self) -> Result<Vec<DbObject>> {
        let rows = self
            .client
            .query(
                "SELECT c.relname::text, n.nspname::text, c.relkind IN ('v','m')
               FROM pg_catalog.pg_class c
               JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
              WHERE c.relkind IN ('r','p','v','m','f')
                AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                AND has_schema_privilege(n.oid,'USAGE')
                AND has_table_privilege(c.oid,'SELECT,INSERT,UPDATE,DELETE')
              ORDER BY n.nspname <> 'public', n.nspname, c.relname",
                &[],
            )
            .await?;
        rows.iter()
            .map(|r| {
                Ok(DbObject {
                    name: r.try_get(0)?,
                    schema: r.try_get(1)?,
                    kind: if r.try_get(2)? { "view" } else { "table" }.into(),
                })
            })
            .collect()
    }

    async fn describe(&mut self, schema: &str, table: &str) -> Result<Description> {
        let mut desc = Description::default();
        for row in self.client.query(CATALOG, &[&schema, &table]).await? {
            let col = Column {
                name: row.try_get(0)?,
                kind: row.try_get(1)?,
                primary: row.try_get(2)?,
                nullable: row.try_get(3)?,
                generated: row.try_get(4)?,
            };
            if col.primary && col.generated {
                desc.identity = Some(col.name.clone());
            }
            let part = if let Some(name) = row.try_get(5)? {
                Some(ReferencePart {
                    name,
                    schema: row.try_get(6)?,
                    table: row.try_get(7)?,
                    target: row.try_get(8)?,
                    count: row.try_get::<_, i32>(9)? as u64,
                })
            } else {
                None
            };
            desc.push(col, part);
        }
        if desc.columns.iter().filter(|c| c.primary).count() != 1 {
            desc.identity = None;
        }
        self.identity.clone_from(&desc.identity);
        self.columns.clone_from(&desc.columns);
        Ok(desc)
    }

    async fn query(&mut self, sql: &str, limit: usize, read_console: bool) -> Result<Output> {
        let mut sets = ResultSets::new(limit);
        let metadata = self.result_columns(sql).await?;
        let stream = self.client.simple_query_raw(sql).await?;
        pin_mut!(stream);
        let mut cols = Vec::new();
        let mut grid = false;
        while let Some(message) = stream.try_next().await? {
            match message {
                Message::RowDescription(fields) => {
                    grid = true;
                    cols = columns(&fields, &metadata);
                    sets.begin(cols.clone())?;
                }
                Message::Row(row) => {
                    if !sets.row(|| decode(&row, &cols))? && read_console {
                        break;
                    }
                }
                Message::CommandComplete(n) => {
                    if !grid {
                        *sets.affected.get_or_insert(0) += n;
                    }
                    grid = false;
                }
                _ => {}
            }
        }
        Ok(sets.finish())
    }

    async fn change(&mut self, mut stmt: Statement) -> Result<WriteResult> {
        let values: Vec<Bound> = stmt.params.into_iter().map(Bound).collect();
        let params: Vec<&(dyn ToSql + Sync)> =
            values.iter().map(|v| v as &(dyn ToSql + Sync)).collect();
        let tx = self.client.transaction().await?;
        if let Some(check) = stmt.check {
            let keys = &params[params.len() - check.key_count..];
            let current = tx.query(&check.sql, keys).await?;
            let rows = current
                .iter()
                .map(|row| {
                    self.columns
                        .iter()
                        .enumerate()
                        .map(|(i, col)| value(row.try_get(i)?, &col.kind))
                        .collect::<Result<Vec<_>>>()
                })
                .collect::<Result<Vec<_>>>()?;
            check.verify(&rows)?;
        }
        let mut identity = None;
        let affected = if let Some(pk) = self
            .identity
            .as_deref()
            .filter(|_| stmt.sql.starts_with("INSERT "))
        {
            stmt.sql
                .push_str(&format!(" RETURNING {}::text", Self::DIALECT.ident(pk)));
            let rows = tx.query(&stmt.sql, &params).await?;
            if let [row] = rows.as_slice() {
                identity = Some(row.try_get(0)?);
            }
            rows.len() as u64
        } else {
            tx.execute(&stmt.sql, &params).await?
        };
        ensure!(
            affected == 1,
            "정확히 한 행을 변경할 수 없어 저장하지 않았습니다. 새로고침하세요."
        );
        tx.commit().await?;
        Ok(WriteResult { affected, identity })
    }
}

pub(super) async fn export(
    client: &mut Pg,
    sql: &str,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    let metadata = client.result_columns(sql).await?;
    let stream = client.client.simple_query_raw(sql).await?;
    pin_mut!(stream);
    let mut cols = Vec::new();
    while let Some(message) = stream.try_next().await? {
        match message {
            Message::RowDescription(fields) => {
                cols = columns(&fields, &metadata);
                writer
                    .columns(
                        cols.iter()
                            .map(|c| {
                                let number = !c.kind.ends_with("[]")
                                    && matches!(
                                        c.kind.split('(').next().unwrap_or(""),
                                        "smallint"
                                            | "integer"
                                            | "bigint"
                                            | "numeric"
                                            | "real"
                                            | "double precision"
                                    );
                                (c.name.clone(), number)
                            })
                            .collect(),
                    )
                    .await?;
            }
            Message::Row(row) => writer.row(decode(&row, &cols)?).await?,
            _ => {}
        }
    }
    Ok(())
}
