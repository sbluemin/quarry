use super::*;
use mysql_async::{
    Conn, OptsBuilder, SslOpts, TxOpts, Value as MyValue,
    consts::{ColumnFlags, ColumnType::*},
    prelude::Queryable,
};

pub(super) async fn connect(
    p: &Profile,
    password: &str,
    database: &str,
    read_only: bool,
) -> Result<Conn> {
    let ssl = p.tls.then(|| {
        SslOpts::default()
            .with_danger_accept_invalid_certs(p.trust_cert)
            .with_danger_skip_domain_validation(p.trust_cert)
    });
    let mut init = vec!["SET NAMES utf8mb4"];
    if read_only {
        init.push("SET SESSION TRANSACTION READ ONLY");
    }
    let opts = OptsBuilder::default()
        .ip_or_hostname(&p.host)
        .tcp_port(p.port)
        .prefer_socket(false)
        .user(Some(&p.username))
        .pass(Some(password))
        .db_name((!database.is_empty()).then_some(database))
        .ssl_opts(ssl)
        .init(init);
    Ok(Conn::new(opts).await?)
}

pub(super) async fn export(
    client: &mut Conn,
    query: &str,
    writer: &mut crate::export::Writer<'_>,
) -> Result<()> {
    let mut result = client.query_iter(query).await?;
    let columns = result.columns_ref().to_vec();
    writer
        .columns(
            columns
                .iter()
                .map(|c| {
                    (
                        c.name_str().into_owned(),
                        matches!(
                            c.column_type(),
                            MYSQL_TYPE_LONGLONG | MYSQL_TYPE_NEWDECIMAL | MYSQL_TYPE_DECIMAL
                        ),
                    )
                })
                .collect(),
        )
        .await?;
    while let Some(row) = result.next().await? {
        let values = row
            .unwrap()
            .into_iter()
            .zip(&columns)
            .map(|(v, c)| value(v, c))
            .collect::<Result<_>>()?;
        writer.row(values).await?;
    }
    ensure!(
        result.columns().is_none(),
        "하나의 조회 결과만 내보낼 수 있습니다."
    );
    result.drop_result().await?;
    Ok(())
}

impl Session for Conn {
    const DIALECT: Dialect = Dialect::Mysql;

    async fn version(&mut self) -> Result<String> {
        self.query_first("SELECT VERSION()")
            .await?
            .context("서버 버전을 확인할 수 없습니다.")
    }

    async fn databases(&mut self) -> Result<Vec<DbObject>> {
        Ok(self
            .query_map("SHOW DATABASES", |name: String| DbObject {
                name,
                kind: "database".into(),
                ..Default::default()
            })
            .await?)
    }

    async fn objects(&mut self) -> Result<Vec<DbObject>> {
        Ok(self
            .query_map(
                "SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES
             WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME",
                |(name, ty): (String, String)| DbObject {
                    name,
                    kind: if ty.contains("VIEW") { "view" } else { "table" }.into(),
                    ..Default::default()
                },
            )
            .await?)
    }

    async fn describe(&mut self, schema: &str, table: &str) -> Result<Description> {
        type CatalogRow = (
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            u64,
        );
        let rows: Vec<CatalogRow> = self.exec(
            "SELECT c.COLUMN_NAME, c.COLUMN_TYPE, c.COLUMN_KEY, c.IS_NULLABLE, c.EXTRA,
                k.CONSTRAINT_NAME, k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
                CASE WHEN k.CONSTRAINT_NAME IS NULL THEN 0 ELSE (
                  SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE parts
                  WHERE parts.TABLE_SCHEMA=k.TABLE_SCHEMA AND parts.TABLE_NAME=k.TABLE_NAME
                    AND parts.CONSTRAINT_NAME=k.CONSTRAINT_NAME
                ) END
             FROM information_schema.COLUMNS c
             LEFT JOIN information_schema.KEY_COLUMN_USAGE k
               ON k.TABLE_SCHEMA=c.TABLE_SCHEMA AND k.TABLE_NAME=c.TABLE_NAME
               AND k.COLUMN_NAME=c.COLUMN_NAME AND k.REFERENCED_TABLE_NAME IS NOT NULL
             WHERE c.TABLE_SCHEMA = ? AND c.TABLE_NAME = ? ORDER BY c.ORDINAL_POSITION",
            (schema,table),
        ).await?;
        let mut description = Description::default();
        for (name, kind, key, nullable, extra, constraint, schema, table, target, count) in rows {
            let part = match (constraint, schema, table, target) {
                (Some(name), Some(schema), Some(table), Some(target)) => Some(ReferencePart {
                    name,
                    schema,
                    table,
                    target,
                    count,
                }),
                _ => None,
            };
            if extra.contains("auto_increment") {
                description.identity = Some(name.clone());
            }
            description.push(
                Column {
                    name,
                    kind,
                    primary: key == "PRI",
                    nullable: nullable == "YES",
                    generated: extra.contains("auto_increment") || extra.contains(" GENERATED"),
                },
                part,
            );
        }
        Ok(description)
    }

    async fn query(&mut self, sql: &str, limit: usize, read_console: bool) -> Result<Output> {
        if read_console {
            // Avoid downloading the remainder of an unbounded SELECT when
            // mysql_async cleans up a dropped session.
            self.query_drop(format!("SET SESSION sql_select_limit = {}", limit + 1))
                .await?;
        }
        let mut result = self.query_iter(sql).await?;
        let mut sets = ResultSets::new(limit);
        while let Some(columns) = result.columns() {
            if columns.is_empty() {
                *sets.affected.get_or_insert(0) += result.affected_rows();
            } else {
                sets.begin(
                    columns
                        .iter()
                        .map(|col| Column {
                            name: col.name_str().into_owned(),
                            kind: type_name(col),
                            nullable: !col.flags().contains(ColumnFlags::NOT_NULL_FLAG),
                            ..Default::default()
                        })
                        .collect(),
                )?;
            }
            while let Some(row) = result.next().await? {
                let kept = sets.row(|| {
                    row.unwrap()
                        .into_iter()
                        .zip(columns.iter())
                        .map(|(v, c)| value(v, c))
                        .collect()
                })?;
                if !kept && read_console {
                    return Ok(sets.finish());
                }
            }
        }
        // A failed later statement has no metadata but leaves a pending
        // server error. Consume it before reporting that the batch succeeded.
        result.drop_result().await?;
        Ok(sets.finish())
    }

    async fn change(&mut self, statement: Statement) -> Result<WriteResult> {
        let params: Vec<MyValue> = statement
            .params
            .into_iter()
            .map(|v| match v {
                Param::Text(s) => s.into(),
                Param::Binary(bytes) => bytes.into(),
                Param::Int(n) => MyValue::Int(n),
                Param::UInt(n) => MyValue::UInt(n),
            })
            .collect();
        let mut tx = self.start_transaction(TxOpts::default()).await?;
        if let Some(check) = statement.check {
            let keys = &params[params.len() - check.key_count..];
            if let Err(error) = lock_and_compare(&mut tx, &check, keys).await {
                tx.rollback().await?;
                return Err(error);
            }
        }
        let result = tx.exec_iter(statement.sql, params).await?;
        let affected = result.affected_rows();
        let identity = result.last_insert_id().map(|id| id.to_string());
        let warnings = result.warnings();
        result.drop_result().await?;
        if affected > 1 || warnings != 0 {
            tx.rollback().await?;
            bail!("변경을 취소했습니다. 영향받은 행: {affected}, 서버 경고: {warnings}.");
        }
        tx.commit().await?;
        Ok(WriteResult { affected, identity })
    }
}

async fn lock_and_compare(
    tx: &mut mysql_async::Transaction<'_>,
    check: &RowCheck,
    keys: &[MyValue],
) -> Result<()> {
    let transactional: Option<String> = tx
        .exec_first(
            "SELECT e.TRANSACTIONS FROM information_schema.TABLES t
         JOIN information_schema.ENGINES e ON e.ENGINE = t.ENGINE
         WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = ?",
            (&check.object,),
        )
        .await?;
    ensure!(
        transactional.as_deref() == Some("YES"),
        "트랜잭션을 지원하는 테이블에서만 원본 행을 확인하고 변경할 수 있습니다."
    );

    // Bind PK values via a prepared SET on this dedicated connection. Reading
    // with COM_QUERY then uses exactly the same date, float and BLOB
    // representations as the original grid, unlike binary prepared results.
    let assignments = (1..=keys.len())
        .map(|i| format!("@quarry_key{i} = ?"))
        .collect::<Vec<_>>()
        .join(", ");
    tx.exec_drop(format!("SET {assignments}"), keys.to_vec())
        .await?;
    let mut result = tx.query_iter(&check.sql).await?;
    let columns = result.columns_ref().to_vec();
    let mut rows = Vec::new();
    while let Some(row) = result.next().await? {
        rows.push(
            row.unwrap()
                .into_iter()
                .zip(&columns)
                .map(|(v, c)| value(v, c))
                .collect::<Result<_>>()?,
        );
    }
    check.verify(&rows)
}

fn type_name(col: &mysql_async::Column) -> String {
    let binary = col.character_set() == 63;
    let name = match col.column_type() {
        MYSQL_TYPE_TINY => "tinyint",
        MYSQL_TYPE_SHORT => "smallint",
        MYSQL_TYPE_INT24 => "mediumint",
        MYSQL_TYPE_LONG => "int",
        MYSQL_TYPE_LONGLONG => "bigint",
        MYSQL_TYPE_NEWDECIMAL => "decimal",
        MYSQL_TYPE_VAR_STRING | MYSQL_TYPE_VARCHAR => {
            if binary {
                "varbinary"
            } else {
                "varchar"
            }
        }
        MYSQL_TYPE_STRING => {
            if binary {
                "binary"
            } else {
                "char"
            }
        }
        MYSQL_TYPE_BLOB | MYSQL_TYPE_TINY_BLOB | MYSQL_TYPE_MEDIUM_BLOB | MYSQL_TYPE_LONG_BLOB => {
            if binary {
                "blob"
            } else {
                "text"
            }
        }
        ty => {
            return format!("{ty:?}")
                .trim_start_matches("MYSQL_TYPE_")
                .to_lowercase();
        }
    };
    name.into()
}

// COM_QUERY returns text even for numeric and temporal fields. Decimal values
// and integers outside JavaScript's safe range stay exact as strings.
fn value(v: MyValue, col: &mysql_async::Column) -> Result<Value> {
    let bytes = match v {
        MyValue::NULL => return Ok(Value::Null),
        MyValue::Bytes(bytes) => bytes,
        _ => bail!("예상하지 못한 MySQL 텍스트 프로토콜 값입니다."),
    };
    let ty = col.column_type();
    if ty == MYSQL_TYPE_BIT {
        let number = bytes.iter().fold(0u64, |acc, v| (acc << 8) | u64::from(*v));
        return Ok(safe_number(number.to_string()));
    }
    if col.character_set() == 63
        && matches!(
            ty,
            MYSQL_TYPE_BLOB
                | MYSQL_TYPE_TINY_BLOB
                | MYSQL_TYPE_MEDIUM_BLOB
                | MYSQL_TYPE_LONG_BLOB
                | MYSQL_TYPE_STRING
                | MYSQL_TYPE_VAR_STRING
                | MYSQL_TYPE_VARCHAR
                | MYSQL_TYPE_GEOMETRY
                | MYSQL_TYPE_VECTOR
        )
    {
        return Ok(binary(&bytes));
    }
    let Ok(text) = String::from_utf8(bytes) else {
        bail!("UTF-8로 읽을 수 없는 값입니다. HEX()로 조회하세요.");
    };
    Ok(match ty {
        MYSQL_TYPE_TINY | MYSQL_TYPE_SHORT | MYSQL_TYPE_INT24 | MYSQL_TYPE_LONG
        | MYSQL_TYPE_LONGLONG | MYSQL_TYPE_YEAR => safe_number(text),
        MYSQL_TYPE_FLOAT | MYSQL_TYPE_DOUBLE => text.parse::<f64>()?.into(),
        _ => Value::String(text),
    })
}

fn safe_number(text: String) -> Value {
    match text.parse::<i64>() {
        Ok(x) => integer(x),
        Err(_) => Value::String(text),
    }
}
