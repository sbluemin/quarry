use super::*;
use chrono::{FixedOffset, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use futures_util::TryStreamExt;
use tiberius::{
    AuthMethod, Client, ColumnData, Config, EncryptionLevel, FromSql, Query, QueryItem, Row,
};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

type SqlClient = Client<Compat<TcpStream>>;

pub(super) async fn connect(p: &Profile, password: &str, database: &str) -> Result<SqlClient> {
    let mut cfg = Config::new();
    cfg.host(&p.host);
    cfg.port(p.port);
    cfg.application_name("Quarry");
    if !database.is_empty() {
        cfg.database(database);
    }
    cfg.authentication(AuthMethod::sql_server(&p.username, password));
    if !p.tls {
        cfg.encryption(EncryptionLevel::Off);
    }
    if p.trust_cert {
        cfg.trust_cert();
    }
    let socket = TcpStream::connect((p.host.as_str(), p.port)).await?;
    socket.set_nodelay(true)?;
    Ok(Client::connect(cfg, socket.compat_write()).await?)
}

pub(super) async fn export(
    client: &mut SqlClient,
    query: &str,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    let mut stream = client.simple_query(query).await?;
    while let Some(item) = stream.try_next().await? {
        match item {
            QueryItem::Metadata(meta) => {
                writer
                    .columns(
                        meta.columns()
                            .iter()
                            .map(|c| {
                                (
                                    c.name().to_owned(),
                                    matches!(
                                        type_name(c.column_type()).as_str(),
                                        "bigint"
                                            | "int"
                                            | "numeric"
                                            | "decimal"
                                            | "money"
                                            | "smallmoney"
                                    ),
                                )
                            })
                            .collect(),
                    )
                    .await?;
            }
            QueryItem::Row(row) => {
                writer
                    .row(
                        row.cells()
                            .map(|(_, cell)| value(cell))
                            .collect::<Result<_>>()?,
                    )
                    .await?;
            }
        }
    }
    Ok(())
}

fn string(row: &Row, index: usize) -> Result<String> {
    Ok(row
        .try_get::<&str, _>(index)?
        .context("열 정보가 비어 있습니다.")?
        .to_owned())
}

impl Session for SqlClient {
    const DIALECT: Dialect = Dialect::SqlServer;

    async fn version(&mut self) -> Result<String> {
        let row = self
            .simple_query("SELECT @@VERSION")
            .await?
            .into_row()
            .await?
            .context("서버 버전을 확인할 수 없습니다.")?;
        Ok(string(&row, 0)?
            .lines()
            .next()
            .unwrap_or_default()
            .trim()
            .to_owned())
    }

    async fn databases(&mut self) -> Result<Vec<DbObject>> {
        let rows = self.simple_query(
            "SELECT name FROM sys.databases WHERE state = 0 AND HAS_DBACCESS(name) = 1 ORDER BY name"
        ).await?.into_first_result().await?;
        rows.iter()
            .map(|row| {
                Ok(DbObject {
                    name: string(row, 0)?,
                    kind: "database".into(),
                    ..Default::default()
                })
            })
            .collect()
    }

    async fn objects(&mut self) -> Result<Vec<DbObject>> {
        let rows = self
            .simple_query(
                "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES
             ORDER BY TABLE_SCHEMA, TABLE_NAME",
            )
            .await?
            .into_first_result()
            .await?;
        rows.iter()
            .map(|row| {
                Ok(DbObject {
                    name: string(row, 1)?,
                    schema: string(row, 0)?,
                    kind: if string(row, 2)? == "VIEW" {
                        "view"
                    } else {
                        "table"
                    }
                    .into(),
                })
            })
            .collect()
    }

    async fn describe(&mut self, schema: &str, table: &str) -> Result<Description> {
        let rows = self.query(
            "SELECT c.name, t.name +
               CASE WHEN t.name IN ('char','varchar','nchar','nvarchar','binary','varbinary')
                     THEN '(' + CASE WHEN c.max_length = -1 THEN 'max'
                       ELSE CONVERT(varchar(8), c.max_length /
                         CASE WHEN t.name IN ('nchar','nvarchar') THEN 2 ELSE 1 END)
                       END + ')'
                    WHEN t.name IN ('numeric','decimal')
                     THEN '(' + CONVERT(varchar(8), c.precision) + ',' + CONVERT(varchar(8),c.scale) + ')'
                    WHEN t.name IN ('time','datetime2','datetimeoffset')
                     THEN '(' + CONVERT(varchar(8),c.scale) + ')'
                    ELSE '' END,
               c.is_nullable,
               CAST(CASE WHEN c.is_identity = 1 OR c.is_computed = 1 OR c.system_type_id = 189
                     OR c.generated_always_type <> 0 THEN 1 ELSE 0 END AS bit),
               CAST(CASE WHEN EXISTS (
                    SELECT 1 FROM sys.index_columns ic INNER JOIN sys.indexes i
                       ON i.object_id = ic.object_id AND i.index_id = ic.index_id
                     WHERE ic.object_id = c.object_id AND ic.column_id = c.column_id
                       AND i.is_primary_key = 1 AND ic.key_ordinal > 0
               ) THEN 1 ELSE 0 END AS bit),
               OBJECT_NAME(fk.constraint_object_id), OBJECT_SCHEMA_NAME(fk.referenced_object_id),
               OBJECT_NAME(fk.referenced_object_id), COL_NAME(fk.referenced_object_id, fk.referenced_column_id),
               (SELECT COUNT_BIG(*) FROM sys.foreign_key_columns parts
                WHERE parts.constraint_object_id=fk.constraint_object_id), c.is_identity
             FROM sys.columns c JOIN sys.objects o ON o.object_id = c.object_id
             JOIN sys.schemas s ON s.schema_id = o.schema_id
             JOIN sys.types t ON t.user_type_id = c.user_type_id
             LEFT JOIN sys.foreign_key_columns fk ON fk.parent_object_id=c.object_id
               AND fk.parent_column_id=c.column_id
             WHERE s.name = @P1 AND o.name = @P2 AND o.type IN ('U', 'V') AND c.is_hidden = 0
             ORDER BY c.column_id",
            &[&schema, &table],
        ).await?.into_first_result().await?;
        let mut description = Description::default();
        for row in &rows {
            let part = match (
                row.try_get::<&str, _>(5)?,
                row.try_get::<&str, _>(6)?,
                row.try_get::<&str, _>(7)?,
                row.try_get::<&str, _>(8)?,
            ) {
                (Some(name), Some(schema), Some(table), Some(target)) => Some(ReferencePart {
                    name: name.into(),
                    schema: schema.into(),
                    table: table.into(),
                    target: target.into(),
                    count: row.try_get::<i64, _>(9)?.unwrap_or_default() as u64,
                }),
                _ => None,
            };
            if row.try_get::<bool, _>(10)? == Some(true) {
                description.identity = Some(string(row, 0)?);
            }
            description.push(
                Column {
                    name: string(row, 0)?,
                    kind: string(row, 1)?,
                    nullable: row.try_get(2)?.unwrap_or_default(),
                    generated: row.try_get(3)?.unwrap_or_default(),
                    primary: row.try_get(4)?.unwrap_or_default(),
                },
                part,
            );
        }
        Ok(description)
    }

    async fn query(&mut self, sql: &str, limit: usize, read_console: bool) -> Result<Output> {
        let mut sets = ResultSets::new(limit);
        // A plain TDS stream does not expose DONE counts. @@ROWCOUNT only
        // describes the last statement, so never apply it to a mixed batch.
        let first = sql
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase();
        let dml = matches!(first.as_str(), "INSERT" | "UPDATE" | "DELETE" | "MERGE")
            && crate::guard::single_sql(&Engine::Sqlserver, sql);
        let batch = if dml {
            format!("{sql}\n;SELECT @@ROWCOUNT AS [__quarry_affected]")
        } else {
            sql.to_owned()
        };
        let mut stream = self.simple_query(batch).await?;
        let mut count = false;
        while let Some(item) = stream.try_next().await? {
            match item {
                QueryItem::Metadata(meta) => {
                    count = dml
                        && meta.columns().len() == 1
                        && meta.columns()[0].name() == "__quarry_affected";
                    if count {
                        continue;
                    }
                    sets.begin(
                        meta.columns()
                            .iter()
                            .map(|c| Column {
                                name: c.name().into(),
                                kind: type_name(c.column_type()),
                                ..Default::default()
                            })
                            .collect(),
                    )?;
                }
                QueryItem::Row(row) if count => {
                    sets.affected = row.try_get::<i32, _>(0)?.map(|n| n as u64);
                }
                QueryItem::Row(row) => {
                    let kept = sets.row(|| row.cells().map(|(_, cell)| value(cell)).collect())?;
                    if !kept && read_console {
                        return Ok(sets.finish());
                    }
                }
            }
        }
        Ok(sets.finish())
    }

    async fn change(&mut self, statement: Statement) -> Result<WriteResult> {
        let begin = "SET XACT_ABORT ON; BEGIN TRANSACTION;";
        let write = format!(
            "{};
             DECLARE @affected int = @@ROWCOUNT;
             IF @affected > 1 BEGIN ROLLBACK; THROW 50001, 'More than one row matched', 1; END;",
            statement.sql,
        );
        let count = "SELECT @affected AS affected, CONVERT(varchar(42), SCOPE_IDENTITY()) AS inserted_identity;";
        if let Some(check) = statement.check {
            // Keep this transaction open across both parameterized RPCs.
            self.simple_query(begin).await?.into_results().await?;
            let result = async {
                let keys = &statement.params[statement.params.len() - check.key_count..];
                let rows = bound(&check.sql, keys)?
                    .query(self)
                    .await?
                    .into_first_result()
                    .await?;
                let values = rows
                    .iter()
                    .map(|row| {
                        row.cells()
                            .map(|(_, cell)| value(cell))
                            .collect::<Result<Vec<_>>>()
                    })
                    .collect::<Result<Vec<_>>>()?;
                check.verify(&values)?;
                execute_write(self, &format!("{write} {count}"), &statement.params).await
            }
            .await;
            let end = if result.is_ok() {
                "COMMIT;"
            } else {
                "IF @@TRANCOUNT > 0 ROLLBACK;"
            };
            self.simple_query(end).await?.into_results().await?;
            result
        } else {
            execute_write(
                self,
                &format!("{begin} {write} COMMIT; {count}"),
                &statement.params,
            )
            .await
        }
    }
}

fn bound<'a>(sql: &'a str, params: &'a [Param]) -> Result<Query<'a>> {
    let mut query = Query::new(sql);
    for param in params {
        match param {
            Param::Text(text) => query.bind(text),
            Param::Binary(bytes) => query.bind(bytes),
            Param::Int(n) => query.bind(*n),
            Param::UInt(n) => query.bind(i64::try_from(*n)?),
        }
    }
    Ok(query)
}

async fn execute_write(client: &mut SqlClient, sql: &str, params: &[Param]) -> Result<WriteResult> {
    let mut rows = bound(sql, params)?.query(client).await?.into_row_stream();
    let mut result = None;
    while let Some(row) = rows.try_next().await? {
        if row.columns().len() == 2
            && row.columns()[0].name() == "affected"
            && row.columns()[1].name() == "inserted_identity"
        {
            result = row.try_get::<i32, _>(0)?.map(|n| WriteResult {
                affected: n as u64,
                identity: row.try_get::<&str, _>(1).ok().flatten().map(str::to_owned),
            });
        }
    }
    result.context("변경 결과를 확인할 수 없습니다. 새로고침하세요.")
}

fn type_name(ty: tiberius::ColumnType) -> String {
    use tiberius::ColumnType::*;
    let name = match ty {
        Int1 => "tinyint",
        Int2 => "smallint",
        Int4 | Intn => "int",
        Int8 => "bigint",
        Bitn => "bit",
        Float4 => "real",
        Float8 | Floatn => "float",
        Money4 => "smallmoney",
        Guid => "uniqueidentifier",
        Datetime4 => "smalldatetime",
        Datetimen => "datetime",
        DatetimeOffsetn => "datetimeoffset",
        Daten => "date",
        Timen => "time",
        Decimaln => "decimal",
        Numericn => "numeric",
        BigBinary => "binary",
        BigVarBin => "varbinary",
        BigChar => "char",
        BigVarChar => "varchar",
        SSVariant => "sql_variant",
        _ => return format!("{ty:?}").to_lowercase(),
    };
    name.into()
}

// DATETIME stores ticks of 1/300s; SQL Server presents the rounded millisecond.
// Newer types store 100 ns ticks, so avoid chrono's extra two decimal places.
fn time_text(time: NaiveTime, legacy: bool) -> String {
    let base = time.format("%H:%M:%S").to_string();
    let ns = time.nanosecond();
    if ns == 0 {
        return base;
    }
    if legacy {
        return format!("{base}.{:03}", (ns + 500_000) / 1_000_000);
    }
    format!("{base}.{:07}", ns / 100)
        .trim_end_matches('0')
        .to_owned()
}

fn value(cell: &ColumnData<'static>) -> Result<Value> {
    use ColumnData::*;
    Ok(match cell {
        U8(Some(n)) => (*n).into(),
        I16(Some(n)) => (*n).into(),
        I32(Some(n)) => (*n).into(),
        I64(Some(n)) => integer(*n),
        Bit(Some(b)) => (*b).into(),
        F32(Some(n)) => (*n).into(),
        F64(Some(n)) => (*n).into(),
        String(Some(s)) => s.as_ref().into(),
        Guid(Some(id)) => id.to_string().into(),
        Binary(Some(bytes)) => binary(bytes),
        Numeric(Some(n)) if n.scale() == 0 => n.value().to_string().into(),
        Numeric(Some(n)) => n.to_string().into(),
        Xml(Some(xml)) => xml.to_string().into(),
        Date(Some(_)) => NaiveDate::from_sql(cell)?.map(|x| x.to_string()).into(),
        Time(Some(_)) => NaiveTime::from_sql(cell)?
            .map(|x| time_text(x, false))
            .into(),
        DateTime(Some(_)) | SmallDateTime(Some(_)) | DateTime2(Some(_)) => {
            NaiveDateTime::from_sql(cell)?
                .map(|x| {
                    let time = time_text(x.time(), matches!(cell, DateTime(_)));
                    format!("{} {time}", x.date())
                })
                .into()
        }
        DateTimeOffset(Some(_)) => chrono::DateTime::<FixedOffset>::from_sql(cell)?
            .map(|x| {
                format!(
                    "{}T{}{}",
                    x.date_naive(),
                    time_text(x.time(), false),
                    x.offset()
                )
            })
            .into(),
        _ => Value::Null,
    })
}
