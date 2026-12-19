//! Read-only full exports from the local Compose stack, with a throwaway
//! profile store and directory. No desktop save dialog or Keychain access.
use anyhow::Result;
use dbtool_lib::{
    export::save,
    model::{Engine, Request},
    store::Store,
};
use serde_json::Value;
use std::{fs, sync::Mutex, time::Duration};

fn browse(object: &str) -> Request {
    Request {
        action: "browse".into(),
        object: object.into(),
        // An export must ignore an active UI page and start at the first row.
        offset: 100,
        limit: 1,
        cursor: "not-a-cursor".into(),
        ..Default::default()
    }
}

fn sql(query: &str) -> Request {
    Request {
        action: "execute".into(),
        query: query.into(),
        limit: 1,
        ..Default::default()
    }
}

#[tokio::test]
#[ignore = "Requires the seeded Docker demo databases"]
async fn streamed_export_across_engines() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut store = Store::open(dir.path().into())?;
    store.add_demos()?;
    let path = dir.path().join("export");
    for p in &store.profiles {
        let password = store.password(p)?;
        let progress = Mutex::new(Vec::<u64>::new());
        let report = |count| progress.lock().unwrap().push(count);
        let (request, count) = match p.engine {
            Engine::Mysql | Engine::Mariadb | Engine::Sqlserver | Engine::Postgresql => (
                Request {
                    filter: "status = 'paid' AND channel = 'Web'".into(),
                    sort: "id".into(),
                    desc: true,
                    ..browse("orders")
                },
                29,
            ),
            Engine::Mongodb => (
                Request {
                    filter: r#"{"status":"paid"}"#.into(),
                    sort: "orderNo".into(),
                    desc: true,
                    ..browse("orders")
                },
                48,
            ),
            Engine::Redis | Engine::RedisCluster => (browse("inventory:SKU-104"), 5),
        };
        let n = save(p, &password, request.clone(), "json", &path, &report).await?;
        assert_eq!(n, count, "{:?}", p.engine);
        assert_eq!(progress.lock().unwrap().first(), Some(&0));
        assert_eq!(progress.lock().unwrap().last(), Some(&count));
        let rows: Vec<Value> = serde_json::from_slice(&fs::read(&path)?)?;
        assert_eq!(rows.len() as u64, n);
        let n = save(p, &password, request, "csv", &path, &report).await?;
        assert_eq!(n, count);
        let csv = fs::read_to_string(&path)?;
        assert!(csv.starts_with('\u{feff}'));
        assert_eq!(csv.lines().count() as u64, n + 1);
        match p.engine {
            Engine::Mysql | Engine::Mariadb | Engine::Sqlserver | Engine::Postgresql => {
                assert!(
                    rows.iter()
                        .all(|row| row["channel"] == "Web" && row["status"] == "paid")
                );
                assert_eq!(rows.last().unwrap()["id"], 1);
                save(p, &password, sql("SELECT CAST('-9007199254740993.0300' AS DECIMAL(24,4)) AS amount, '-2+1' AS note"), "csv", &path, &report).await?;
                assert_eq!(
                    fs::read_to_string(&path)?.lines().nth(1),
                    Some("\"-9007199254740993.0300\",\"'-2+1\"")
                );
                // A literal id_2 belongs to the customer even when a second
                // id (here, a shipment) precedes it in the result.
                let aliases = sql("SELECT 231 AS id, 105 AS id, 21 AS id_2, 17 AS id");
                save(p, &password, aliases.clone(), "csv", &path, &report).await?;
                assert_eq!(
                    fs::read_to_string(&path)?.lines().next(),
                    Some("\u{feff}\"id\",\"id_3\",\"id_2\",\"id_4\"")
                );
                save(p, &password, aliases, "json", &path, &report).await?;
                let json: Value = serde_json::from_slice(&fs::read(&path)?)?;
                assert_eq!(
                    json,
                    serde_json::json!([{"id":231, "id_3":105, "id_2":21, "id_4":17}])
                );
                // 30 x 256, beyond both the 1,000 row UI maximum and a single buffer.
                let n = save(
                    p,
                    &password,
                    sql("SELECT o.id, c.id, o.order_no, c.name FROM orders o CROSS JOIN customers c"),
                    "csv",
                    &path,
                    &report,
                )
                .await?;
                assert_eq!(n, 7680);
                let data = fs::read_to_string(&path)?;
                assert_eq!(data.lines().count(), 7681);
                assert_eq!(
                    data.lines().next(),
                    Some("\u{feff}\"id\",\"id_2\",\"order_no\",\"name\"")
                );
            }
            Engine::Mongodb => {
                assert!(rows.iter().all(|row| row["status"] == "paid"));
                assert_eq!(rows.last().unwrap()["orderNo"], "Q-10001");
                let n = save(
                    p,
                    &password,
                    sql(r#"{"find":"orders","skip":1,"limit":2}"#),
                    "json",
                    &path,
                    &report,
                )
                .await?;
                assert_eq!(n, 2);
            }
            Engine::Redis | Engine::RedisCluster => {
                assert!(rows.iter().any(|row| row["field"] == "name"));
                for (key, n) in [
                    ("leaderboard:products", 5),
                    ("queue:shipping", 4),
                    ("users:active", 6),
                    ("checkout:welcome", 1),
                    ("events:orders", 1),
                ] {
                    assert_eq!(
                        save(p, &password, browse(key), "json", &path, &report).await?,
                        n
                    );
                }
            }
        }
    }
    Ok(())
}

#[tokio::test]
#[ignore = "Requires the seeded MySQL Docker demo"]
async fn cancellation_and_database_failure_preserve_existing_file() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut store = Store::open(dir.path().into())?;
    store.add_demos()?;
    let p = store.find("demo-13306")?;
    let password = store.password(p)?;
    let path = dir.path().join("backup.json");
    fs::write(&path, "original")?;
    let original_files = fs::read_dir(dir.path())?.count();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let report = |n| {
        let _ = tx.send(n);
    };
    let query = sql(
        "SELECT o.id, o.order_no, c.name FROM orders o CROSS JOIN customers c CROSS JOIN customers more_rows",
    );
    tokio::select! {
        biased;
        n = async { let _ = rx.recv().await; rx.recv().await } => assert!(n.unwrap()>0),
        res = save(p, &password, query, "json", &path, &report) => panic!("export finished before cancellation: {res:?}"),
        _ = tokio::time::sleep(Duration::from_secs(10)) => panic!("missing progress event"),
    }
    assert_eq!(fs::read_to_string(&path)?, "original");
    assert_eq!(fs::read_dir(dir.path())?.count(), original_files);
    let bad_query = sql("SELECT no_such_field FROM orders");
    assert!(
        save(p, &password, bad_query, "csv", &path, &report)
            .await
            .is_err()
    );
    assert_eq!(fs::read_to_string(path)?, "original");
    assert_eq!(fs::read_dir(dir.path())?.count(), original_files);
    Ok(())
}
