//! Real local Redis integration tests. Only ephemeral, uniquely named keys are
//! changed, so tests can run alongside the demo data.
use anyhow::Result;
use dbtool_lib::{
    dispatch,
    model::{Engine, Output, Profile, Request},
};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use uuid::Uuid;

fn request(action: &str, object: &str, data: Value) -> Request {
    Request {
        action: action.into(),
        object: object.into(),
        data,
        confirmed: true,
        limit: 1,
        ..Default::default()
    }
}

async fn exercise(p: Profile) -> Result<()> {
    let call = |r| dispatch(&p, "", r);
    let cluster = p.engine == Engine::RedisCluster;
    assert!(
        call(request("test", "", Value::Null))
            .await?
            .message
            .contains("Redis")
    );
    let dbs = call(request("databases", "", Value::Null)).await?;
    assert_eq!(dbs.objects.len(), if cluster { 1 } else { 16 });
    assert_eq!(dbs.objects[0].name, "0");
    if cluster {
        let mut invalid = request("test", "", Value::Null);
        invalid.database = "1".into();
        assert!(call(invalid).await.is_err());
    }
    let id = format!("quarry-test:{}", Uuid::new_v4());
    let mut expected = BTreeMap::new();
    // Hash tags 0 through 5 cover all three primaries of the test cluster.
    for (index, kind) in ["string", "hash", "list", "set", "zset", "stream"]
        .iter()
        .enumerate()
    {
        let key = format!("{id}:{{{index}}}:{kind}");
        let row = |s: &str, score: i64| json!({"type":kind,"value":s,"field":s,"score":score});
        let mut first = row("first", 1);
        first["ttl"] = json!(120);
        let insert = request("insert", &key, first);
        let mut denied = insert.clone();
        denied.confirmed = false;
        assert!(call(denied).await.is_err());
        assert_eq!(call(insert.clone()).await?.affected, Some(1));
        assert!(call(insert).await.is_err());
        if matches!(*kind, "hash" | "set" | "zset") {
            let mut duplicate = row("first", 99);
            if *kind == "hash" {
                duplicate["value"] = json!("other");
            }
            duplicate["onlyIfAbsent"] = json!(true);
            duplicate["ttl"] = json!(5);
            let err = call(request("update", &key, duplicate)).await.unwrap_err();
            if *kind == "set" {
                assert_eq!(dbtool_lib::ui_error(err)["current"]["memberExists"], true);
            }
            let unchanged = call(request("browse", &key, Value::Null)).await?;
            assert!(unchanged.documents[0]["ttl"].as_i64().unwrap() > 60);
            assert_eq!(unchanged.rows[0][0], "first");
            if *kind == "hash" {
                assert_eq!(unchanged.rows[0][1], "first");
            }
            if *kind == "zset" {
                assert_eq!(unchanged.rows[0][1], "1");
            }
        }
        expected.insert(key.clone(), kind.to_string());
        let edit = request("update", &key, row("두 번째", 2));
        assert_eq!(call(edit).await?.affected, Some(1));
        let mut browse = request("browse", &key, Value::Null);
        let page = call(browse.clone()).await?;
        assert_eq!(page.documents[0]["type"], *kind);
        assert!(page.documents[0]["ttl"].as_i64().unwrap() > 0);
        assert_eq!(page.rows.len(), 1);
        let query = |query: String| Request {
            query,
            action: "execute".into(),
            limit: 1,
            ..Default::default()
        };
        if *kind == "string" {
            assert!(!page.more);
            assert_eq!(page.rows[0][0], "두 번째");
            assert_eq!(
                call(query(format!("get '{key}'"))).await?.rows[0][0],
                "두 번째"
            );
            assert!(call(query(format!("getdel '{key}'"))).await.is_err());
            assert_eq!(
                call(query(format!("mget '{key}'"))).await?.rows[0],
                vec![json!(key), json!("두 번째")]
            );
            if !cluster {
                let mut other = query(format!("get '{key}'"));
                other.database = "1".into();
                assert_eq!(call(other).await?.rows[0][0], Value::Null);
            }
            let ttl = request("update", &key, json!({"ttl":-1}));
            call(ttl).await?;
            assert_eq!(call(browse.clone()).await?.documents[0]["ttl"], -1);
            call(request("update", &key, json!({"ttl":120}))).await?;
        } else {
            assert!(page.more);
            assert_eq!(page.documents[0]["size"], 2);
            assert!(
                page.documents[0]["digest"].is_string(),
                "missing {kind} digest"
            );
            if matches!(*kind, "hash" | "zset") {
                let command = if *kind == "hash" {
                    format!("HGETALL {key}")
                } else {
                    format!("ZRANGE {key} 0 -1 WITHSCORES")
                };
                let pairs = call(query(command)).await?;
                assert_eq!(pairs.columns.len(), 2);
                assert_eq!(pairs.rows.len(), 1);
                assert_eq!(pairs.rows[0].len(), 2);
                assert!(pairs.more);
            }
            browse.cursor = page.cursor;
            browse.offset = 1;
            let next = call(browse.clone()).await?;
            assert!(!next.more);
            assert_eq!(next.rows.len(), 1);
            assert_ne!(page.rows, next.rows);
            if matches!(*kind, "hash" | "set" | "zset") {
                let remove = |name: &str, score: i32| Request {
                    original: json!({"field":name,"member":name,"value":name,"score":score}),
                    ..request("removeEntry", &key, json!({"type":kind}))
                };
                let mut denied = remove("first", 1);
                denied.confirmed = false;
                assert!(call(denied).await.is_err());
                assert!(
                    dispatch(
                        &Profile {
                            read_only: true,
                            ..p.clone()
                        },
                        "",
                        remove("first", 1)
                    )
                    .await
                    .is_err()
                );
                assert!(call(remove("없는 항목", 1)).await.is_err());
                let mut stale = remove("first", 99);
                stale.original["value"] = json!("changed");
                if *kind != "set" {
                    assert!(call(stale).await.is_err());
                }
                assert_eq!(call(remove("first", 1)).await?.affected, Some(1));
                assert!(
                    call(remove("두 번째", 2))
                        .await
                        .unwrap_err()
                        .to_string()
                        .contains("마지막")
                );
                let remaining = call(request("browse", &key, Value::Null)).await?;
                assert_eq!(remaining.rows[0][0], "두 번째");
                assert!(remaining.documents[0]["ttl"].as_i64().unwrap() > 0);
            }
            assert!(
                call(request(
                    "update",
                    &key,
                    json!({"type":"string","value":"oops"})
                ))
                .await
                .is_err()
            );
            if *kind == "list" {
                call(request(
                    "update",
                    &key,
                    json!({"type":"list","value":"new","index":1}),
                ))
                .await?;
                assert_eq!(call(browse).await?.rows[0], vec![json!(1), json!("new")]);
            }
        }
    }

    let mut seen = BTreeMap::new();
    let mut scan = request("objects", "", Value::Null);
    scan.filter = format!("{id}:*");
    for _ in 0..100 {
        let page = call(scan.clone()).await?;
        assert!(page.objects.len() <= scan.limit);
        for object in page.objects {
            seen.insert(object.name, object.kind);
        }
        if !page.more {
            break;
        }
        assert!(!page.cursor.is_empty());
        scan.cursor = page.cursor;
    }
    for key in expected.keys() {
        let mut delete = request("delete", key, Value::Null);
        let page = call(request("browse", key, Value::Null)).await?;
        delete.original = page.documents[0].clone();
        delete.original["rows"] = json!(page.rows);
        let mut changed = delete.clone();
        changed.original["size"] = json!(9876);
        assert!(call(changed).await.is_err());
        let mut stale = delete.clone();
        if expected[key] == "list" {
            stale.original["rows"][0][1] = json!("different");
        } else if expected[key] == "stream" {
            stale.original["rows"][0][1][0][1] = json!("different");
        } else {
            stale.original["rows"][0][0] = json!("different");
        }
        assert!(call(stale).await.is_err());
        let readonly = Profile {
            read_only: true,
            ..p.clone()
        };
        assert!(dispatch(&readonly, "", delete.clone()).await.is_err());
        assert_eq!(call(delete).await?.affected, Some(1));
        assert!(call(request("browse", key, Value::Null)).await.is_err());
    }
    assert_eq!(seen, expected);
    Ok(())
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn redis_standalone() -> Result<()> {
    exercise(Profile {
        engine: Engine::Redis,
        port: 16379,
        read_only: false,
        database: "0".into(),
        ..Default::default()
    })
    .await
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn redis_cluster() -> Result<()> {
    exercise(Profile {
        engine: Engine::RedisCluster,
        port: 17000,
        read_only: false,
        ..Default::default()
    })
    .await
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn compare_expiry_and_hidden_page_before_writing() -> Result<()> {
    for (engine, port) in [(Engine::Redis, 16379), (Engine::RedisCluster, 17000)] {
        let profile = Profile {
            engine,
            port,
            read_only: false,
            database: "0".into(),
            ..Default::default()
        };
        let key = format!("quarry-expiry:{{0}}:{}", Uuid::new_v4());
        let call = |q| dispatch(&profile, "", q);
        let list = |action, value| request(action, &key, value);
        let page = || list("browse", Value::Null);
        let delete = |out: &Output| {
            let mut req = list("delete", Value::Null);
            req.original = out.documents[0].clone();
            req.original["rows"] = json!(out.rows);
            req
        };
        call(list("insert", json!({"type":"list","value":"A","ttl":900}))).await?;
        call(list("update", json!({"type":"list","value":"B"}))).await?;
        let before = call(page()).await?;
        let expires = &before.documents[0]["expiresAt"];
        assert!(expires.is_number());
        assert!(before.documents[0]["digest"].is_string());
        call(list("update", json!({"type":"list","value":"C","index":1}))).await?;
        let after = call(page()).await?;
        assert_eq!(before.rows, after.rows);
        assert_ne!(before.documents[0]["digest"], after.documents[0]["digest"]);
        assert!(call(delete(&before)).await.is_err());
        call(list(
            "update",
            json!({"type":"list","ttl":1200,"expiresAt":expires}),
        ))
        .await?;
        assert!(
            call(delete(&after))
                .await
                .unwrap_err()
                .to_string()
                .contains("만료 시간")
        );
        for stale in [
            json!({"type":"list","ttl":-1,"expiresAt":expires}),
            json!({"type":"list","index":0,"value":"D","ttl":300,"expiresAt":expires}),
        ] {
            let err = call(list("update", stale)).await.unwrap_err();
            let remote = &dbtool_lib::ui_error(err)["current"];
            assert!(remote["ttl"].as_i64().unwrap() > 1100);
            assert_ne!(&remote["expiresAt"], expires);
        }
        let last = call(page()).await?;
        assert_eq!(last.rows, before.rows);
        call(delete(&last)).await?;
        assert!(call(page()).await.is_err());
    }
    Ok(())
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn check_list_position_before_a_guarded_write_or_expiry_change() -> Result<()> {
    for (engine, port) in [(Engine::Redis, 16379), (Engine::RedisCluster, 17000)] {
        let profile = Profile {
            engine,
            port,
            read_only: false,
            database: "0".into(),
            ..Default::default()
        };
        let key = format!("quarry-list:{{0}}:{}", Uuid::new_v4());
        let call = |q| dispatch(&profile, "", q);
        let list = |action, value| request(action, &key, value);
        let page = || Request {
            limit: 10,
            ..list("browse", Value::Null)
        };
        call(list(
            "insert",
            json!({"type":"list","value":"first","ttl":300}),
        ))
        .await?;
        for _ in 0..2 {
            call(list("update", json!({"type":"list","value":"pending"}))).await?;
        }
        let before = call(page()).await?;
        let deadline = &before.documents[0]["expiresAt"];
        let digest = &before.documents[0]["digest"];
        assert!(digest.is_string());
        let last_page = || Request {
            offset: 2,
            limit: 1,
            ..page()
        };
        let single = call(last_page()).await?;
        assert_eq!(single.rows, vec![vec![json!(2), json!("pending")]]);
        assert_eq!(&single.documents[0]["digest"], digest);
        let mut edit = list(
            "update",
            json!({"type":"list","index":2,"value":"processed","ttl":3600,"expiresAt":deadline}),
        );
        edit.original = json!({"index":2,"value":"pending"});
        assert!(call(edit.clone()).await.is_err());
        edit.original["size"] = json!(3);
        edit.original["nearby"] = json!([[0, "first"]]);
        for command in ["LPUSH", "RPOP"] {
            let query = if command == "LPUSH" {
                format!("LPUSH {key} inserted")
            } else {
                format!("RPOP {key}")
            };
            call(Request {
                query,
                ..list("execute", Value::Null)
            })
            .await?;
            let shifted = call(page()).await?;
            assert_eq!(shifted.rows[2][1], "pending");
            let err = call(edit.clone()).await.unwrap_err();
            assert_eq!(dbtool_lib::ui_error(err)["current"]["listMoved"], true);
            let mut proven = edit.clone();
            proven.original = json!({"size":3,"index":2,"value":"pending","digest":digest});
            let err = call(proven).await.unwrap_err();
            assert_eq!(dbtool_lib::ui_error(err)["current"]["listMoved"], true);
            let unchanged = call(page()).await?;
            assert_eq!(unchanged.rows, shifted.rows);
            assert_eq!(&unchanged.documents[0]["expiresAt"], deadline);
        }
        edit.original["nearby"] = json!([[0, "inserted"], [1, "first"]]);
        call(edit).await?;
        let updated = call(page()).await?;
        assert_eq!(updated.rows[2][1], "processed");
        assert!(updated.documents[0]["ttl"].as_i64().unwrap() > 3500);
        // A second value conflict must still be reviewable after accepting
        // the first. The page never included the independently changed head.
        let mut rebase = list("update", json!({"type":"list","index":2,"value":"mine"}));
        rebase.original =
            json!({"size":3,"index":2,"value":"processed","digest":updated.documents[0]["digest"]});
        for input in ["external", "다시 변경"] {
            call(list(
                "update",
                json!({"type":"list","index":2,"value":input}),
            ))
            .await?;
            let err = call(rebase.clone()).await.unwrap_err();
            assert_eq!(dbtool_lib::ui_error(err)["current"]["value"], input);
            rebase.original["snapshotValue"] = json!("processed");
            rebase.original["value"] = json!(input);
        }
        call(list(
            "update",
            json!({"type":"list","index":0,"value":"changed elsewhere"}),
        ))
        .await?;
        let err = call(rebase.clone()).await.unwrap_err();
        assert_eq!(dbtool_lib::ui_error(err)["current"]["listMoved"], true);
        let refreshed = call(last_page()).await?;
        assert_eq!(refreshed.rows[0][1], "다시 변경");
        rebase.original = json!({"size":3,"index":2,"value":"다시 변경","digest":refreshed.documents[0]["digest"]});
        call(rebase).await?;
        assert_eq!(call(last_page()).await?.rows[0][1], "mine");
        call(list("delete", Value::Null)).await?;
    }
    Ok(())
}

#[tokio::test]
#[ignore = "requires dev Docker stack"]
async fn compare_entries_before_applying_value_and_ttl() -> Result<()> {
    for (engine, port) in [(Engine::Redis, 16379), (Engine::RedisCluster, 17000)] {
        let p = Profile {
            engine,
            port,
            read_only: false,
            database: "0".into(),
            ..Default::default()
        };
        let call = |q| dispatch(&p, "", q);
        for (i, kind) in ["string", "list", "hash", "zset"]
            .iter()
            .copied()
            .enumerate()
        {
            let key = format!("quarry-compare:{{{i}}}:{}", Uuid::new_v4());
            let initial = json!({"type":kind,"field":"재고","value":"10","score":0.1,"ttl":300});
            call(request("insert", &key, initial)).await?;
            let get = || request("browse", &key, Value::Null);
            let page = call(get()).await?;
            let orig: Value = page
                .columns
                .iter()
                .map(|c| c.name.clone())
                .zip(page.rows[0].iter().cloned())
                .collect();
            let mut data = json!({"type":kind,"field":"재고","index":0,"value":"7"});
            if kind == "zset" {
                data["value"] = json!("10");
                data["score"] = json!(-7.125);
            }
            let mut first = request("update", &key, data.clone());
            first.original = orig.clone();
            if kind == "list" {
                first.original["size"] = page.documents[0]["size"].clone();
                first.original["digest"] = page.documents[0]["digest"].clone();
                assert!(first.original["digest"].is_string());
            }
            let mut second = first.clone();
            if kind == "zset" {
                second.data["score"] = json!(99.5);
            } else {
                second.data["value"] = json!("9");
            }
            second.data["ttl"] = json!(-1);
            if kind == "hash" {
                let other = json!({"type":"hash","field":"location","value":"서울"});
                call(request("update", &key, other)).await?;
            }
            // Both clients read 10. The first update wins even when another
            // field has been added, and a stale writer cannot change the TTL.
            call(first).await?;
            let conflict = call(second.clone()).await.unwrap_err();
            assert!(conflict.to_string().contains("변경"), "{kind}: {conflict}");
            let mut all = get();
            all.limit = 10;
            let after = call(all).await?;
            assert!(after.documents[0]["ttl"].as_i64().unwrap() > 0);
            match kind {
                "string" => assert_eq!(after.rows[0][0], "7"),
                "list" => assert_eq!(after.rows[0][1], "7"),
                "hash" => assert!(after.rows.contains(&vec![json!("재고"), json!("7")])),
                _ => assert_eq!(after.rows[0][1].as_str().unwrap().parse::<f64>()?, -7.125),
            }
            let mut ttl = request("update", &key, json!({"type":kind,"ttl":100}));
            ttl.original = orig;
            call(ttl).await?;
            let current = call(get()).await?;
            assert!(current.documents[0]["ttl"].as_i64().unwrap() <= 100);
            second.data["expiresAt"] = page.documents[0]["expiresAt"].clone();
            let err = call(second).await.unwrap_err();
            let both = &dbtool_lib::ui_error(err)["current"];
            assert_eq!(both["expiresAt"], current.documents[0]["expiresAt"]);
            if kind == "zset" {
                assert_eq!(both["score"], "-7.125");
            } else {
                assert_eq!(both["value"], "7");
            }
            let unchanged = call(get()).await?;
            assert_eq!(unchanged.rows, current.rows);
            assert_eq!(unchanged.documents[0]["expiresAt"], both["expiresAt"]);
            call(request("delete", &key, Value::Null)).await?;
        }
    }
    Ok(())
}
