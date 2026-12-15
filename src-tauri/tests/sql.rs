//! Only targets the local development Compose stack. Each test gets an
//! isolated table so repeated and concurrent runs preserve demo data.
use anyhow::{Context, Result, ensure};
use dbtool_lib::{
    drivers::sql::run,
    model::{Engine, Output, Profile, Request},
};
use serde_json::{Value, json};
use std::time::Duration;
use uuid::Uuid;

const PASSWORD: &str = "QuarryDev_2026!";
const DATABASE: &str = "quarry_demo";

fn snapshot(out: &Output, row: usize) -> Value {
    Value::Object(
        out.columns
            .iter()
            .zip(&out.rows[row])
            .map(|(col, val)| (col.name.clone(), val.clone()))
            .collect(),
    )
}

struct Fixture {
    profile: Profile,
    name: String,
    schema: String,
}

impl Fixture {
    fn request(&self, action: &str) -> Request {
        Request {
            action: action.into(),
            database: DATABASE.into(),
            schema: self.schema.clone(),
            object: self.name.clone(),
            limit: 10,
            ..Default::default()
        }
    }

    async fn call(&self, request: Request) -> Result<Output> {
        tokio::time::timeout(
            Duration::from_secs(15),
            // Keep the driver future off the small test-thread stack when
            // this helper is nested inside a long, multi-request scenario.
            Box::pin(run(&self.profile, PASSWORD, &request)),
        )
        .await?
        .with_context(|| format!("{:?} {}", self.profile.engine, request.action))
    }

    async fn console(&self, query: String) -> Result<Output> {
        self.call(Request {
            query,
            confirmed: true,
            ..self.request("execute")
        })
        .await
    }

    async fn verify(&self) -> Result<()> {
        let is_ms = self.profile.engine == Engine::Sqlserver;
        let pg = self.profile.engine == Engine::Postgresql;
        let objects = self.call(self.request("objects")).await?.objects;
        ensure!(
            objects
                .iter()
                .any(|o| o.name == self.name && o.schema == self.schema && o.kind == "table")
        );
        let cols = self.call(self.request("describe")).await?.columns;
        ensure!(cols.len() == 6 && cols[0].primary && cols[1].primary && cols[2].nullable);
        ensure!(cols[5].generated);
        for amount in ["0.004", "24900.567", "10000000000.00"] {
            let wrong = self
                .call(Request {
                    data: json!({"id": "80", "part": 2, "amount": amount}),
                    confirmed: true,
                    ..self.request("insert")
                })
                .await
                .unwrap_err();
            ensure!(
                wrong.root_cause().to_string().contains("자릿수"),
                "{wrong:#}"
            );
        }
        let text = "O'Brien'); DELETE FROM table_name; -- 공백과 한글 ✨";
        for n in 1..=3 {
            let out = self
                .call(Request {
                    data: json!({
                        "id": format!("900719925474099{n}"),
                        "part": 2,
                        "note": text,
                        "amount": "2300.10",
                        "raw_bytes": "0x00FF41",
                    }),
                    confirmed: true,
                    ..self.request("insert")
                })
                .await?;
            ensure!(out.affected == Some(1));
            ensure!(
                out.inserted_key.is_none(),
                "composite key is not a generated identity"
            );
        }
        let total = self
            .call(Request {
                filter: "part = 2".into(),
                limit: 1,
                offset: 99,
                sort: "amount".into(),
                ..self.request("count")
            })
            .await?;
        ensure!(total.rows == vec![vec![json!(3)]]);
        let empty = self
            .call(Request {
                filter: "part = 3".into(),
                ..self.request("count")
            })
            .await?;
        ensure!(empty.rows == vec![vec![json!(0)]]);
        let page = self
            .call(Request {
                sort: "amount".into(),
                desc: true,
                filter: "part = 2".into(),
                offset: 1,
                limit: 1,
                ..self.request("browse")
            })
            .await?;
        ensure!(page.rows.len() == 1 && page.more);
        let row = &page.rows[0];
        ensure!(
            row[0] == "9007199254740992" && row[1] == 2,
            "bad key {row:?}"
        );
        ensure!(
            row[2] == text && row[3] == "2300.10" && row[4] == "0x00FF41",
            "bad values {row:?}"
        );
        let update = Request {
            data: json!({"note": null}),
            key: json!({"id": row[0], "part": row[1]}),
            original: snapshot(&page, 0),
            confirmed: true,
            ..self.request("update")
        };
        ensure!(
            self.call(Request {
                confirmed: false,
                ..update.clone()
            })
            .await
            .is_err()
        );
        ensure!(
            self.call(Request {
                key: json!({"id": 1}),
                ..update.clone()
            })
            .await
            .is_err()
        );
        ensure!(
            self.call(Request {
                data: json!({"note=123": "x"}),
                ..update.clone()
            })
            .await
            .is_err()
        );
        ensure!(self.call(update.clone()).await?.affected == Some(1));
        for action in ["update", "delete"] {
            let stale = Request {
                action: action.into(),
                data: json!({"amount":"999.90"}),
                ..update.clone()
            };
            let err = self.call(stale).await.unwrap_err();
            ensure!(format!("{err:#}").contains("다른 작업"), "{err:#}");
        }
        let fresh = self.call(self.request("browse")).await?;
        let rows = &fresh.rows;
        ensure!(rows.len() == 3 && rows[1][2].is_null() && rows[2][2] == text);
        ensure!(rows[1][3] == "2300.10");
        let delete = Request {
            key: update.key,
            original: snapshot(&fresh, 1),
            confirmed: true,
            ..self.request("delete")
        };
        ensure!(self.call(delete.clone()).await?.affected == Some(1));
        let err = self.call(delete).await.unwrap_err();
        ensure!(format!("{err:#}").contains("원본 행"), "{err:#}");
        let out = self
            .console(format!("UPDATE {} SET note = 'new value'", self.name))
            .await?;
        ensure!(out.affected == Some(2), "bad count {out:?}");
        let out = self
            .console(format!("SELECT * FROM {} WHERE 1 = 0", self.name))
            .await?;
        ensure!(out.rows.is_empty() && out.columns.len() == 6);
        let out = self
            .call(Request {
                query: format!("SELECT * FROM {}", self.name),
                limit: 1,
                ..self.request("execute")
            })
            .await?;
        ensure!(out.rows.len() == 1 && out.more && out.columns[0].kind == "bigint");
        let out = self
            .console("SELECT 1 AS value_a; SELECT 2 AS value_b;".into())
            .await?;
        // A PostgreSQL simple-query batch has column names and text values,
        // with no type information. Never guess types from a string's content.
        let scalar = |n: i32| if pg { json!(n.to_string()) } else { json!(n) };
        ensure!(out.rows == vec![vec![scalar(1)]] && out.columns[0].name == "value_a");
        ensure!(out.extra_results.len() == 1 && out.message.is_empty());
        let second = &out.extra_results[0];
        ensure!(second.rows == vec![vec![scalar(2)]] && second.columns[0].name == "value_b");
        let batch = self
            .call(Request {
                confirmed: true,
                limit: 1,
                query: "SELECT 0 AS empty_col WHERE 1 = 0;
                    SELECT 1 AS limited_col UNION ALL SELECT 2;
                    SELECT 'a;b' AS text_col, NULL AS nullable_col;"
                    .into(),
                ..self.request("execute")
            })
            .await?;
        ensure!(batch.rows.is_empty() && !batch.more && batch.columns[0].name == "empty_col");
        ensure!(batch.extra_results.len() == 2);
        let second = &batch.extra_results[0];
        ensure!(second.rows.len() == 1 && second.more);
        let third = &batch.extra_results[1];
        ensure!(!third.more && third.rows == vec![vec![json!("a;b"), Value::Null]]);
        let mixed = self
            .console(format!(
                "UPDATE {} SET note='batch'; SELECT 3 AS after_write; SELECT 4 AS last_col",
                self.name
            ))
            .await?;
        ensure!(mixed.rows == vec![vec![scalar(3)]] && mixed.extra_results.len() == 1);
        ensure!(mixed.extra_results[0].rows == vec![vec![scalar(4)]]);
        ensure!(mixed.affected == if is_ms { None } else { Some(2) });
        let failed = self.console("SELECT 1; SELECT missing_col;".into()).await;
        ensure!(
            failed.is_err(),
            "a later statement failed but the batch succeeded"
        );
        if is_ms {
            let out = self
                .console(
                    "SELECT CAST('2025-01-01T12:30:00+09:00' AS datetimeoffset),
                 CAST('2024-04-22' AS date), CAST(1 AS bit), CAST(4 AS decimal(10,0)),
                 CAST('2024-04-22T13:45:20.007' AS datetime),
                 CAST('2024-04-22T13:45:20.1234567' AS datetime2)"
                        .into(),
                )
                .await?;
            ensure!(
                out.rows[0]
                    == vec![
                        json!("2025-01-01T12:30:00+09:00"),
                        json!("2024-04-22"),
                        json!(true),
                        json!("4"),
                        json!("2024-04-22 13:45:20.007"),
                        json!("2024-04-22 13:45:20.1234567")
                    ],
                "{out:?}"
            );
        } else if pg {
            let out=self.console("SELECT 9007199254740993::bigint, -12.3400::numeric(12,4), true, ARRAY[1,2], '0007'::text".into()).await?;
            ensure!(
                out.rows[0]
                    == vec![
                        json!("9007199254740993"),
                        json!("-12.3400"),
                        json!(true),
                        json!("{1,2}"),
                        json!("0007")
                    ],
                "{out:?}"
            );
        } else {
            let out = self
                .console(
                    "SELECT CAST(18446744073709551615 AS UNSIGNED), CAST('2024-04-22' AS DATE)"
                        .into(),
                )
                .await?;
            ensure!(
                out.rows[0] == vec![json!("18446744073709551615"), json!("2024-04-22")],
                "{out:?}"
            );
            let unconfirmed = Request {
                query: format!("DELETE FROM {}", self.name),
                ..self.request("execute")
            };
            ensure!(self.call(unconfirmed).await.is_err());
        }
        Ok(())
    }

    async fn references(&self) -> Result<()> {
        // Two declared keys share a source column. Neither may duplicate a
        // grid column or produce a single-column lookup.
        let child = format!("{}_link", self.name);
        self.console(format!(
            "CREATE TABLE {child} (parent_id bigint, part_a int, part_b int,
              FOREIGN KEY (parent_id, part_a) REFERENCES {0}(id, part),
              FOREIGN KEY (parent_id, part_b) REFERENCES {0}(id, part))",
            self.name
        ))
        .await?;
        let result: Result<()> = async {
            for action in ["describe", "browse"] {
                let data = self
                    .call(Request {
                        object: child.clone(),
                        ..self.request(action)
                    })
                    .await?;
                ensure!(
                    data.columns.len() == 3 && data.foreign_keys.len() == 2,
                    "{data:?}"
                );
                for field in ["part_a", "part_b"] {
                    ensure!(
                        data.foreign_keys.iter().any(|key| key.table == self.name
                            && key.columns.len() == 2
                            && key.columns[0].source == "parent_id"
                            && key.columns[0].target == "id"
                            && key.columns[1].source == field
                            && key.columns[1].target == "part"),
                        "{data:?}"
                    );
                }
            }
            Ok(())
        }
        .await;
        self.console(format!("DROP TABLE {child}")).await?;
        result
    }

    async fn racing_edits(&self) -> Result<()> {
        self.call(Request {
            data: json!({"name": "base", "started": "2026-01-01 09:10:11.100", "ratio": "1.0"}),
            confirmed: true,
            ..self.request("insert")
        })
        .await?;
        let page = self.call(self.request("browse")).await?;
        ensure!(page.columns[0].primary && page.columns[0].generated);
        let mut original = snapshot(&page, 0);
        original["ratio"] = json!(1); // JS round trip for 1.0.
        let change = |name: &str| Request {
            data: json!({"name": name}),
            key: json!({"id": page.rows[0][0]}),
            original: original.clone(),
            confirmed: true,
            ..self.request("update")
        };
        // Each request opens a different connection. Exactly one can win.
        let (left, right) = tokio::join!(self.call(change("left")), self.call(change("right")));
        let loser = match (left, right) {
            (Ok(winner), Err(loser)) | (Err(loser), Ok(winner)) if winner.affected == Some(1) => {
                loser
            }
            result => anyhow::bail!("unexpected race result: {result:?}"),
        };
        ensure!(format!("{loser:#}").contains("다른 작업"), "{loser:#}");
        let out = self.call(self.request("browse")).await?;
        ensure!(out.rows[0][1] == "left" || out.rows[0][1] == "right");
        // Legacy calls without original still work.
        self.call(Request {
            original: Value::Null,
            ..change("legacy")
        })
        .await?;
        ensure!(self.call(self.request("browse")).await?.rows[0][1] == "legacy");
        Ok(())
    }
}

async fn exercise(engine: Engine, port: u16) -> Result<()> {
    let is_ms = engine == Engine::Sqlserver;
    let pg = engine == Engine::Postgresql;
    let fixture = Fixture {
        profile: Profile {
            tls: matches!(engine, Engine::Mysql | Engine::Sqlserver),
            trust_cert: matches!(engine, Engine::Mysql | Engine::Sqlserver),
            engine,
            port,
            username: if pg {
                "postgres"
            } else if is_ms {
                "sa"
            } else {
                "root"
            }
            .into(),
            database: DATABASE.into(),
            read_only: false,
            ..Default::default()
        },
        name: format!("quarry_test_{}", Uuid::new_v4().simple()),
        schema: if pg {
            "public"
        } else if is_ms {
            "dbo"
        } else {
            ""
        }
        .into(),
    };
    ensure!(
        !fixture
            .call(fixture.request("test"))
            .await?
            .message
            .is_empty()
    );
    ensure!(
        fixture
            .call(fixture.request("databases"))
            .await?
            .objects
            .iter()
            .any(|o| o.name == DATABASE)
    );
    let raw = if pg { "bytea" } else { "varbinary(8)" };
    let note_type = if pg {
        "varchar(255)"
    } else if is_ms {
        "nvarchar(255)"
    } else {
        "varchar(255) CHARACTER SET utf8mb4"
    };
    let computed = if pg {
        "int GENERATED ALWAYS AS (part + 1) STORED"
    } else if is_ms {
        "AS (part + 1)"
    } else {
        "int AS (part + 1) STORED"
    };
    fixture
        .console(format!(
            "CREATE TABLE {} (id bigint NOT NULL, part int NOT NULL, note {note_type} NULL,
         amount decimal(12,2), raw_bytes {raw}, computed_part {computed}, PRIMARY KEY (id,part))",
            fixture.name
        ))
        .await?;
    let verified = async {
        fixture.verify().await?;
        fixture.references().await
    }
    .await;
    fixture
        .console(format!("DROP TABLE {}", fixture.name))
        .await?;
    verified?;
    let identity = if pg {
        "GENERATED BY DEFAULT AS IDENTITY"
    } else if is_ms {
        "IDENTITY(1,1)"
    } else {
        "AUTO_INCREMENT"
    };
    let timestamp = if pg {
        "timestamp(3)"
    } else if is_ms {
        "datetime2(3)"
    } else {
        "datetime(3)"
    };
    fixture.console(format!(
        "CREATE TABLE {} (id int {identity} PRIMARY KEY, name {note_type}, started {timestamp}, ratio float)", fixture.name
    )).await?;
    let race = fixture.racing_edits().await;
    fixture
        .console(format!("DROP TABLE {}", fixture.name))
        .await?;
    race
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn mysql() -> Result<()> {
    exercise(Engine::Mysql, 13306).await
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn mariadb() -> Result<()> {
    exercise(Engine::Mariadb, 13307).await
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn sqlserver() -> Result<()> {
    exercise(Engine::Sqlserver, 11433).await
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn postgresql() -> Result<()> {
    exercise(Engine::Postgresql, 15432).await
}

#[tokio::test]
#[ignore = "requires seeded dev Docker stack"]
async fn demo_profiles_through_dispatch() -> Result<()> {
    use dbtool_lib::{dispatch, store::Store};
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let mut store = Store::open(dir.clone())?;
    store.add_demos()?;
    std::fs::remove_dir_all(dir)?;
    for id in ["demo-13306", "demo-13307", "demo-11433", "demo-15432"] {
        let p = store.find(id)?;
        let secret = store.password(p)?;
        let out = dispatch(
            p,
            &secret,
            Request {
                action: "browse".into(),
                object: "orders".into(),
                filter: "status = 'paid'".into(),
                sort: "total_krw".into(),
                desc: true,
                ..Default::default()
            },
        )
        .await?;
        ensure!(out.columns[0].name == "id" && out.columns[0].primary && out.columns[0].generated);
        let out = dispatch(
            p,
            &secret,
            Request {
                action: "execute".into(),
                query: "SELECT COUNT(*) AS n FROM orders;".into(),
                ..Default::default()
            },
        )
        .await?;
        ensure!(out.rows[0][0].is_number());
    }
    Ok(())
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn postgresql_schema_types_and_returning() -> Result<()> {
    let f = Fixture {
        name: "Mixed \"Name".to_owned(),
        schema: format!("판매 {}", Uuid::new_v4().simple()),
        profile: Profile {
            engine: Engine::Postgresql,
            port: 15432,
            username: "postgres".into(),
            database: DATABASE.into(),
            read_only: false,
            ..Default::default()
        },
    };
    let schema = format!("\"{}\"", f.schema);
    let table = format!(r#"{schema}."Mixed ""Name""#);
    f.console(format!("CREATE SCHEMA {schema}")).await?;
    let result:Result<()> = async {
        f.console(format!(r#"CREATE TYPE {schema}.state AS ENUM ('ok','next');
        CREATE TABLE {table} (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          ref uuid UNIQUE DEFAULT gen_random_uuid(),
          active boolean NOT NULL, tags text[], amounts numeric(12,2)[], payload jsonb, n numeric(3,-2), ratio numeric(3,5),
          stage {schema}.state DEFAULT 'ok', stamp timestamptz DEFAULT CURRENT_TIMESTAMP, region char(3), bin bytea,
          "이름" text, large numeric(36,6), parent integer REFERENCES public.orders(id)
        );
        CREATE VIEW {schema}.summary AS SELECT "이름" FROM {table}"#)).await?;
        let objects=f.call(f.request("objects")).await?.objects;
        ensure!(objects.iter().any(|o|o.name==f.name && o.schema==f.schema));
        ensure!(objects.iter().any(|o|o.name=="summary" && o.schema==f.schema && o.kind=="view"));
        let insert= Request {
            data:json!({"active":true,"tags":"{a,b}","amounts":"{123456.00,NULL,-45.67}","payload":r#"{"zone":"서울","large":9007199254740993}"#,
              "n":"12300","ratio":"0.00123","region":"A","bin":"0x00AAFF","이름":"O'Brien $1; 📦",
              "parent":1,"large":"-12345678901234567890.123400"}),
            confirmed:true,..f.request("insert")
        };
        for (field,v) in [("n","12301"),("ratio","0.03123")] {
            let mut r=insert.clone();r.data[field]=json!(v);
            ensure!(f.call(r).await.is_err(),"lossy rounding accepted for {field}");
        }
        let created=f.call(insert).await?;
        ensure!(created.inserted_key==Some(json!({"id":"1"})));
        let read= Request{filter:"active AND payload #>> '{zone}' = '서울' AND bin = pg_catalog.decode('00AAFF', 'hex') AND \"이름\" ILIKE 'o%'".into(),..f.request("browse")};
        let page=f.call(read).await?;
        ensure!(page.rows.len()==1&&page.foreign_keys.iter().any(|k| k.schema=="public"&&k.table=="orders"));
        let before=snapshot(&page,0);
        ensure!(before["active"]==true&&before["tags"]=="{a,b}"&&before["ratio"]=="0.00123"&&before["n"]=="12300"&&before["bin"]=="0x00AAFF"&&before["large"]=="-12345678901234567890.123400","{before}");
        ensure!(before["amounts"] == "{123456.00,NULL,-45.67}");
        ensure!(before["payload"].as_str().unwrap().contains("9007199254740993"));
        f.call(Request{key:json!({"id":"1"}),original:before,confirmed:true,data:json!({"active":"false","stage":"next","payload":null}),..f.request("update")}).await?;
        let after=snapshot(&f.call(f.request("browse")).await?,0);
        ensure!(after["active"]==false && after["stage"]=="next" && after["payload"].is_null());
        let grid=f.console(format!("UPDATE {table} SET stage='ok' RETURNING id,active,large,bin")).await?;
        ensure!(grid.rows[0]==[json!(1),json!(false),json!("-12345678901234567890.123400"),json!("0x00AAFF")]);
        let batch=f.console("SELECT '001' AS v; SELECT '0012.00' AS v;".into()).await?;
        ensure!(batch.rows[0][0]=="001" && batch.extra_results[0].rows[0][0]=="0012.00");
        let mut read_only=f.profile.clone();
        read_only.read_only=true;
        let write=Request{confirmed:true,query:format!("DELETE FROM {table}"),..f.request("execute")};
        ensure!(run(&read_only,PASSWORD,&write).await.is_err());
        ensure!(f.call(f.request("browse")).await?.rows.len()==1);
        Ok(())
    }.await;
    f.console(format!("DROP SCHEMA {schema} CASCADE")).await?;
    result
}
