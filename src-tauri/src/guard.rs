//! Conservative confirmation gate for interactive use. Actual authorization
//! belongs to the database role (e.g. SELECT can invoke a stored function).
use crate::{
    drivers::{mongo, redis},
    model::{Engine, Profile, Request},
};
use anyhow::{Result, bail, ensure};
use sqlparser::{
    ast::Statement,
    dialect::{Dialect, MsSqlDialect, MySqlDialect, PostgreSqlDialect},
    parser::Parser,
};

fn dialect(engine: &Engine) -> &'static dyn Dialect {
    match engine {
        Engine::Sqlserver => &MsSqlDialect {},
        Engine::Postgresql => &PostgreSqlDialect {},
        _ => &MySqlDialect {},
    }
}

pub(crate) fn single_sql(engine: &Engine, sql: &str) -> bool {
    !sql.contains("/*!")
        && !sql.to_ascii_uppercase().contains("/*M!")
        && Parser::parse_sql(dialect(engine), sql).is_ok_and(|batch| batch.len() == 1)
}

fn sql_read(engine: &Engine, sql: &str) -> bool {
    let dialect = dialect(engine);
    if sql.contains("/*!") || sql.to_ascii_uppercase().contains("/*M!") {
        return false;
    }
    let Ok(stmts) = Parser::parse_sql(dialect, sql) else {
        return false;
    };
    match stmts.as_slice() {
        [Statement::Query(_)] => {}
        [Statement::ShowVariable { .. }] if *engine == Engine::Postgresql => {}
        [
            Statement::ShowColumns { .. }
            | Statement::ShowTables { .. }
            | Statement::ShowDatabases { .. }
            | Statement::ShowCreate { .. }
            | Statement::ShowVariables { .. }
            | Statement::ShowStatus { .. }
            | Statement::ExplainTable { .. },
        ] if *engine != Engine::Sqlserver => {}
        [
            Statement::Explain {
                analyze: false,
                statement,
                ..
            },
        ] if matches!(statement.as_ref(), Statement::Query(_)) => {}
        _ => return false,
    }
    if stmts[0]
        .to_string()
        .to_uppercase()
        .contains("NEXT VALUE FOR")
    {
        return false;
    }
    // Check normalized SQL, including nested queries, for side effects.
    !stmts[0]
        .to_string()
        .to_uppercase()
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .any(|w| {
            matches!(
                w,
                "INTO"
                    | "OUTFILE"
                    | "DUMPFILE"
                    | "UPDATE"
                    | "DELETE"
                    | "INSERT"
                    | "EXEC"
                    | "EXECUTE"
                    | "MERGE"
                    | "OPENROWSET"
                    | "OPENQUERY"
                    | "NEXTVAL"
                    | "SETVAL"
                    | "GET_LOCK"
                    | "RELEASE_LOCK"
                    | "LOAD_FILE"
                    | "BENCHMARK"
            )
        })
}
pub fn check(p: &Profile, r: &mut Request) -> Result<()> {
    if r.database.is_empty() {
        r.database = p.database.clone()
    }
    r.limit = if r.limit == 0 { 100 } else { r.limit.min(1000) };
    ensure!(r.offset <= 1_000_000_000, "페이지 범위를 초과했습니다.");
    ensure!(
        r.query.len() <= 2_000_000 && r.filter.len() <= 64_000,
        "쿼리가 너무 깁니다."
    );
    let read = match r.action.as_str() {
        "execute" => match p.engine {
            Engine::Mongodb => mongo::is_read_query(&r.query),
            Engine::Redis | Engine::RedisCluster => redis::is_read_query(&r.query),
            _ => sql_read(&p.engine, &r.query),
        },
        "browse" | "count" => {
            ensure!(
                r.action != "count" || !matches!(p.engine, Engine::Redis | Engine::RedisCluster),
                "Redis에서는 키의 항목 수를 확인하세요."
            );
            if !r.filter.trim().is_empty() && p.engine.is_sql() {
                ensure!(
                    sql_read(&p.engine, &format!("SELECT * FROM t WHERE ({})", r.filter)),
                    "안전한 WHERE 조건만 사용할 수 있습니다. 복잡한 식은 콘솔을 이용하세요."
                );
            }
            true
        }
        "test" | "databases" | "objects" | "describe" => true,
        "insert" | "update" | "delete" => false,
        "removeEntry" if matches!(p.engine, Engine::Redis | Engine::RedisCluster) => false,
        _ => bail!("알 수 없는 요청입니다."),
    };
    if read {
        r.confirmed = false
    } else {
        ensure!(
            !p.read_only,
            "읽기 전용 연결입니다. 조회로 판별되지 않는 명령과 데이터 변경은 차단됩니다."
        );
        ensure!(r.confirmed, "QUARRY_CONFIRM_REQUIRED");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn console_gate() {
        for raw in [
            "SHOW TABLES",
            "SHOW DATABASES",
            "SHOW CREATE TABLE products",
            "DESC orders",
            "EXPLAIN SELECT * FROM orders",
        ] {
            assert!(sql_read(&Engine::Mysql, raw), "{raw}");
        }
        assert!(!sql_read(&Engine::Sqlserver, "SELECT NEXT VALUE FOR seq"));
        for engine in [
            Engine::Sqlserver,
            Engine::Mysql,
            Engine::Mariadb,
            Engine::Postgresql,
        ] {
            assert!(sql_read(&engine, "SELECT 1 AS x;"));
            assert!(sql_read(
                &engine,
                "select count(*) from orders where status='paid'"
            ));
            for raw in [
                "SELECT 1; DELETE FROM t",
                "DROP TABLE t",
                "SELECT 1 INTO x",
                "/* hi */ UPDATE t SET a = 1",
                "SELECT 1 /*!50000 INTO OUTFILE 'x' */",
                "SELECT 1 UNION SELECT 2 INTO x",
            ] {
                assert!(!sql_read(&engine, raw), "{raw}");
            }
        }
    }
    #[test]
    fn postgres_read_sql_checks_nested_writes_and_sequences() {
        let pg = Engine::Postgresql;
        for raw in [
            "SHOW search_path",
            "SELECT data #>> '{billing,zip}' FROM orders WHERE name ILIKE 'a%'",
            "WITH t AS (SELECT 1 AS i) SELECT i::text FROM t",
            "SELECT $$semicolon ; in text$$",
        ] {
            assert!(sql_read(&pg, raw), "{raw}");
        }
        for raw in [
            "SELECT setval('orders_seq', 1)",
            "SELECT nextval('orders_seq')",
            "WITH t AS (DELETE FROM orders RETURNING id) SELECT * FROM t",
            "WITH t AS (UPDATE orders SET n = 1 RETURNING id) SELECT * FROM t",
            "SELECT * FROM orders FOR UPDATE",
        ] {
            assert!(!sql_read(&pg, raw), "{raw}");
        }
    }

    #[test]
    fn read_only_cannot_be_overridden() {
        let mut r = Request {
            action: "delete".into(),
            confirmed: true,
            ..Default::default()
        };
        assert!(check(&Profile::default(), &mut r).is_err());
        r.action = "browse".into();
        r.filter = "1=1); DELETE FROM orders; --".into();
        assert!(check(&Profile::default(), &mut r).is_err());
        r.action = "count".into();
        assert!(check(&Profile::default(), &mut r).is_err());
        r.filter = "status = 'paid'".into();
        assert!(check(&Profile::default(), &mut r).is_ok());
    }
}
