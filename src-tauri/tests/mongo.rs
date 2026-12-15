use anyhow::Result;
use dbtool_lib::{
    drivers::mongo::{is_read_query, run},
    model::{Engine, Output, Profile, Request},
};
use serde_json::json;
use uuid::Uuid;

#[test]
fn read_only_classification_checks_command_and_pipeline() {
    for command in [
        r#"{"find":"orders","filter":{"status":"paid"}}"#,
        r#"{"count":"orders","query":{"status":"paid"}}"#,
        r#"{"aggregate":"orders","pipeline":[{"$group":{"_id":"$status","n":{"$sum":1}}}]}"#,
        r#"{"explain":{"find":"products"}}"#,
        r#"{"aggregate":"orders","pipeline":[{"$facet":{"a":[{"$count":"n"}]}}]}"#,
    ] {
        assert!(is_read_query(command), "{command}");
    }
    for command in [
        "db.orders.find({})",
        "[]",
        "{}",
        "oops",
        r#"{"delete":"orders","find":"orders"}"#,
        r#"{"findAndModify":"orders","remove":true}"#,
        r#"{"aggregate":"orders","pipeline":[{"$out":"other"}]}"#,
        r#"{"aggregate":"orders","pipeline":[{"$merge":"other"}]}"#,
        r#"{"aggregate":"orders","pipeline":[{"$lookup":{"from":"other","pipeline":[{"$out":"other"}]}}]}"#,
        r#"{"aggregate":"orders","pipeline":[{"$count":"n","$merge":"other"}]}"#,
        r#"{"aggregate":"orders","pipeline":[{"$futureStage":"n"}]}"#,
        r#"{"explain":{"update":"orders"}}"#,
    ] {
        assert!(!is_read_query(command), "{command}");
    }
}

const PASSWORD: &str = "QuarryDev_2026!";

async fn call(p: &Profile, request: &Request, action: &str) -> Result<Output> {
    let mut request = request.clone();
    request.action = action.to_string();
    run(p, PASSWORD, &request).await
}

#[tokio::test]
#[ignore = "local Docker MongoDB on 127.0.0.1:27018"]
async fn mongo_round_trip() -> Result<()> {
    let p = Profile {
        engine: Engine::Mongodb,
        username: "root".into(),
        port: 27018,
        database: "quarry_demo".into(),
        read_only: false,
        ..Profile::default()
    };
    let mut r = Request {
        object: format!("quarry_test_{}", Uuid::new_v4().simple()),
        limit: 2,
        ..Request::default()
    };
    assert!(call(&p, &r, "test").await?.message.starts_with("MongoDB"));
    assert!(
        run(
            &p,
            "wrong",
            &Request {
                action: "test".into(),
                ..Request::default()
            }
        )
        .await
        .is_err()
    );
    assert!(call(&p, &r, "insert").await.is_err());
    r.confirmed = true;
    let outcome = exercise(&p, &mut r).await;
    r.offset = 0;
    r.query = json!({"drop": r.object}).to_string();
    let cleanup = call(&p, &r, "execute").await;
    outcome?;
    cleanup?;
    Ok(())
}

async fn exercise(p: &Profile, r: &mut Request) -> Result<()> {
    for i in 0..4 {
        r.data = json!({
            "order": i,
            "customer": {"name":"김민서","vip":true},
            "tags": ["사무용품","Pen"],
            "createdAt":{"$date":"2026-10-01T07:01:02.003Z"},
            "size":{"$numberLong":"9223372036854775807"},
            "price":{"$numberDecimal":"1234567.123456789"},
            "ratio":{"$numberDouble":"2.0"},
        });
        let inserted = call(p, r, "insert").await?;
        assert_eq!(inserted.affected, Some(1));
        assert!(inserted.inserted_key.unwrap()["_id"]["$oid"].is_string());
    }
    assert!(
        call(p, r, "databases")
            .await?
            .objects
            .iter()
            .any(|o| o.name == p.database)
    );
    assert!(
        call(p, r, "objects")
            .await?
            .objects
            .iter()
            .any(|o| o.name == r.object && o.kind == "collection")
    );
    assert_eq!(call(p, r, "describe").await?.rows[0][0], "_id_");

    r.filter = r#"{"order":{"$gte":1},"customer.name":"김민서"}"#.into();
    r.sort = "order".into();
    r.desc = true;
    let list = call(p, r, "browse").await?;
    assert!(list.more);
    assert_eq!(list.documents[0]["order"], 3);
    assert_eq!(list.documents[1]["order"], 2);
    r.offset = 2;
    assert_eq!(call(p, r, "count").await?.rows[0][0], "3");
    let list = call(p, r, "browse").await?;
    assert!(!list.more);
    assert_eq!(list.documents.len(), 1);
    let doc = &list.documents[0];
    assert_eq!(doc["order"], 1);
    assert_eq!(doc["_id"]["$oid"].as_str().unwrap().len(), 24);
    for key in ["price", "ratio", "size", "createdAt"] {
        assert_eq!(doc[key], r.data[key]);
    }

    r.offset = 0;
    r.key = json!({"_id": doc["_id"], "original": doc});
    r.data = doc.clone();
    r.data["customer"]["name"] = json!("박민서");
    let mut read_only = p.clone();
    read_only.read_only = true;
    assert!(call(&read_only, r, "update").await.is_err());
    assert_eq!(call(p, r, "update").await?.affected, Some(1));
    assert!(call(p, r, "delete").await.is_err(), "stale document");

    r.query = json!({"find":r.object, "filter":{"_id":doc["_id"]}}).to_string();
    assert_eq!(
        call(&read_only, r, "execute").await?.documents,
        vec![r.data.clone()]
    );
    r.query = json!({"aggregate":r.object, "pipeline":[{"$match":{"customer.name":"김민서"}},{"$count":"matching"}]}).to_string();
    assert_eq!(
        call(&read_only, r, "execute").await?.documents[0]["matching"],
        3
    );

    r.query = json!({"insert": r.object, "documents":[r.data]}).to_string();
    assert!(call(p, r, "execute").await.is_err(), "duplicate _id");
    r.query = json!({"drop":r.object}).to_string();
    assert!(call(&read_only, r, "execute").await.is_err());
    r.key = json!({"_id": doc["_id"], "original": r.data});
    assert_eq!(call(p, r, "delete").await?.affected, Some(1));
    r.query = json!({"count": r.object}).to_string();
    assert_eq!(call(p, r, "execute").await?.documents[0]["n"], 3);
    Ok(())
}
