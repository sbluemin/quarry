//! Exercise the same stdio binary an MCP host launches. Only the ignored
//! tests need the local Compose stack. Demo profiles never use OS credentials.
use anyhow::{Result, ensure};
use dbtool_lib::{model::Engine, store::Store};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::Duration,
};
use uuid::Uuid;

struct Client {
    home: PathBuf,
    store: Store,
    child: Child,
    lines: mpsc::Receiver<String>,
    modern: bool,
    id: usize,
}

impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.home);
    }
}

impl Client {
    fn start(modern: bool) -> Result<Self> {
        let home = std::env::temp_dir().join(format!("Quarry 테스트 {}", Uuid::new_v4()));
        fs::create_dir(&home)?;
        let mut store = Store::open(home.clone())?;
        store.add_demos()?;
        let mut child = Command::new(env!("CARGO_BIN_EXE_dbtool"))
            .args(["--mcp", "--demo-dir"])
            .arg(&home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let stdout = child.stdout.take().unwrap();
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::io::Result::ok)
            {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            home,
            store,
            child,
            lines,
            modern,
            id: 0,
        })
    }

    fn send(&mut self, msg: Value) -> Result<()> {
        // Accept clients that write Windows CRLF as well as the SDK's LF.
        writeln!(self.child.stdin.as_mut().unwrap(), "{msg}\r")?;
        Ok(())
    }

    fn request(&mut self, method: &str, mut params: Value) -> Result<Value> {
        if self.modern {
            params["_meta"] = json!({
                "io.modelcontextprotocol/protocolVersion":"2026-07-28",
                "io.modelcontextprotocol/clientCapabilities":{}
            });
        }
        self.id += 1;
        self.send(json!({"jsonrpc":"2.0","id":self.id,"method":method,"params":params}))?;
        let line = self.lines.recv_timeout(Duration::from_secs(30))?;
        let reply: Value = serde_json::from_str(&line)?;
        ensure!(
            reply["jsonrpc"] == "2.0" && reply["id"] == self.id,
            "{reply}"
        );
        ensure!(reply.get("error").is_none(), "{reply}");
        let result = &reply["result"];
        if self.modern {
            ensure!(result["resultType"] == "complete", "{result}");
        } else {
            ensure!(result.get("resultType").is_none());
        }
        Ok(result.clone())
    }

    fn call(&mut self, name: &str, arguments: Value) -> Result<Value> {
        let result = self.request("tools/call", json!({"name":name,"arguments":arguments}))?;
        let block = &result["content"][0];
        ensure!(block["type"] == "text");
        ensure!(result["isError"] == false, "{name}: {}", block["text"]);
        Ok(serde_json::from_value::<String>(block["text"].clone())
            .and_then(|s| serde_json::from_str(&s))?)
    }

    fn execute(&mut self, connection: &str, query: &str) -> Result<Value> {
        self.call("execute", json!({"connection":connection,"query":query}))
    }
}

#[test]
fn discover_and_list_saved_connections() -> Result<()> {
    let mut client = Client::start(true)?;
    let info = client.request("server/discover", json!({}))?;
    assert_eq!(info["supportedVersions"], json!(["2026-07-28"]));
    assert!(info["capabilities"]["tools"].is_object());
    let list = client.request("tools/list", json!({}))?;
    for response in [&info, &list] {
        assert_eq!(response["cacheScope"], "private");
        assert!(response["ttlMs"].is_u64());
    }
    let tools = list["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 5);
    for name in [
        "list_databases",
        "list_objects",
        "describe",
        "query",
        "execute",
    ] {
        let tool = tools.iter().find(|t| t["name"] == name).unwrap();
        assert_eq!(tool["annotations"]["readOnlyHint"], name != "execute");
        assert_eq!(tool["inputSchema"]["additionalProperties"], false);
    }
    let catalog = client.call("list_databases", json!({"offline":true}))?;
    let connections = catalog["connections"].as_array().unwrap();
    assert_eq!(connections.len(), 7);
    for p in &client.store.profiles {
        let item = connections.iter().find(|c| c["id"] == p.id).unwrap();
        assert_eq!(item["name"], p.name);
        assert_eq!(item["readOnly"], false);
        assert!(item.get("databases").is_none());
        assert!(item.get("error").is_none());
        assert!(item.get("password").is_none());
        assert!(item.get("username").is_none());
    }
    Ok(())
}

#[test]
fn legacy_client_observes_permission_changes() -> Result<()> {
    let mut client = Client::start(false)?;
    let init = client.request("initialize",json!({"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}))?;
    assert_eq!(init["protocolVersion"], "2025-11-25");
    client.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))?;
    for mut p in client.store.profiles.clone() {
        let write = match p.engine {
            Engine::Redis | Engine::RedisCluster => {
                format!("SET mcp_{} test NX EX 30", Uuid::new_v4())
            }
            Engine::Mongodb => {
                json!({"create":format!("mcp_{}",Uuid::new_v4().simple())}).to_string()
            }
            _ => format!("CREATE TABLE mcp_{} (id INT)", Uuid::new_v4().simple()),
        };
        let args = json!({"connection":p.id,"query":write});
        let error = client.call("query", args.clone()).unwrap_err().to_string();
        assert!(error.contains("single read"), "{error}");
        p.read_only = true;
        client.store.save(p.clone(), None)?;
        let catalog = client.call(
            "list_databases",
            json!({"connection":p.name,"offline":true}),
        )?;
        assert_eq!(catalog["connections"][0]["id"], p.id);
        assert_eq!(catalog["connections"][0]["readOnly"], true);
        let error = client
            .call("execute", args.clone())
            .unwrap_err()
            .to_string();
        assert!(error.contains("Read-only"), "{error}");
        let error = client.call("query", args).unwrap_err().to_string();
        assert!(
            error.contains("읽기 전용") || error.contains("Read-only"),
            "{error}"
        );
    }
    Ok(())
}

#[test]
#[ignore = "requires the local Docker demo databases"]
fn docker_round_trip() -> Result<()> {
    let mut client = Client::start(true)?;
    for p in client.store.profiles.clone() {
        let id = &p.id;
        let catalog = client.call("list_databases", json!({"connection":id}))?;
        ensure!(
            catalog["connections"][0]["databases"]
                .as_array()
                .is_some_and(|dbs| dbs.contains(&json!(p.database))),
            "{catalog}"
        );
        let key = format!("mcp_{}", Uuid::new_v4().simple());
        let (create, insert, read, cleanup) = match p.engine {
            Engine::Redis | Engine::RedisCluster => (
                format!("SET {key} first NX EX 120"),
                format!("SET {key} hello XX EX 120"),
                format!("GET {key}"),
                format!("DEL {key}"),
            ),
            Engine::Mongodb => (
                json!({"create":key}).to_string(),
                json!({"insert":key,"documents":[{"label":"hello"},{"label":"world"}]}).to_string(),
                json!({"find":key,"sort":{"label":1}}).to_string(),
                json!({"drop":key}).to_string(),
            ),
            _ => (
                format!("CREATE TABLE {key} (id INT PRIMARY KEY, label VARCHAR(20))"),
                format!("INSERT INTO {key} (id,label) VALUES (1,'hello'),(2,'world')"),
                format!("SELECT label FROM {key} ORDER BY id"),
                format!("DROP TABLE {key}"),
            ),
        };
        let created = client.execute(id, &create)?;
        if matches!(p.engine, Engine::Redis | Engine::RedisCluster) {
            ensure!(
                created["rows"][0][0] == "OK",
                "SET NX did not acquire {key}: {created}"
            );
        }
        let check = (|| -> Result<()> {
            let result = client.execute(id, &insert)?;
            let objects = client.call("list_objects", json!({"connection":id,"filter":key}))?;
            ensure!(objects["objects"][0][0] == key, "{id} {objects}");
            let description = client.call("describe", json!({"connection":id,"objects":[key]}))?;
            ensure!(description.get(&key).is_some(), "{id} {description}");
            let page = client.call("query", json!({"connection":id,"query":read,"limit":1}))?;
            match p.engine {
                Engine::Mongodb => {
                    ensure!(
                        page["documents"][0]["label"] == "hello" && page["more"] == true,
                        "{page}"
                    );
                }
                Engine::Redis | Engine::RedisCluster => {
                    ensure!(page["rows"] == json!([["hello"]]), "{page}")
                }
                _ => {
                    ensure!(result["affected"] == 2, "{result}");
                    ensure!(
                        page["columns"] == json!(["label"])
                            && page["rows"] == json!([["hello"]])
                            && page["more"] == true,
                        "{page}"
                    );
                }
            }
            Ok(())
        })();
        client.execute(id, &cleanup)?;
        check?;
    }
    Ok(())
}

#[test]
fn reject_unexpected_arguments_before_accessing_a_database() -> Result<()> {
    let mut c = Client::start(true)?;
    for (name, args) in [
        ("list_databases", json!({"unknown":true})),
        (
            "query",
            json!({"connection":"demo-13306","query":"","limit":1}),
        ),
        (
            "query",
            json!({"connection":"demo-13306","query":"SELECT 1","limit":501}),
        ),
        ("describe", json!({"connection":"demo-13306","objects":[]})),
        (
            "execute",
            json!({"connection":"demo-13306","query":"SELECT 1","compareWith":["demo-13307"]}),
        ),
        (
            "query",
            json!({"connection":"demo-13306","query":"SELECT 1","compareWith":["Local MySQL"]}),
        ),
    ] {
        let response = c.request("tools/call", json!({"name":name,"arguments":args}))?;
        ensure!(response["isError"] == true, "{response}");
    }
    Ok(())
}

#[test]
#[ignore = "requires the local Docker demo databases"]
fn compare_connections_and_inspect_nested_documents() -> Result<()> {
    let mut c = Client::start(true)?;
    let results = c.call(
        "query",
        json!({
            "connection":"Local MySQL","compareWith":["Local MariaDB","Local PostgreSQL","Local SQL Server"],
            "query":"SELECT SUM(a) AS total FROM (SELECT 1 AS a UNION ALL SELECT 2) t"
        }),
    )?;
    let entries = results["results"].as_array().unwrap();
    assert_eq!(entries.len(), 4);
    for item in entries {
        assert_eq!(item["rows"], json!([[3]]), "{item}");
        assert!(item["connection"].is_string());
        assert!(item["types"].is_array());
    }
    let pg = c.call(
        "describe",
        json!({"connection":"Local PostgreSQL","database":"quarry_demo","schema":"public","objects":["orders","order_items"]}),
    )?;
    for (table, column) in [("orders", "order_no"), ("order_items", "unit_price")] {
        ensure!(
            pg[table]["columns"]
                .as_array()
                .is_some_and(|fields| fields.iter().any(|c| c[0] == column)),
            "{pg}"
        );
    }
    let meta = c.call(
        "describe",
        json!({"connection":"Local MongoDB","objects":["orders"]}),
    )?;
    ensure!(
        meta["orders"]["sampledFields"]["customer.id"] == "ObjectId",
        "{meta}"
    );
    ensure!(
        meta["orders"]["sampledFields"]["items[].sku"].is_string(),
        "{meta}"
    );
    let result=c.call("query",json!({"connection":"Local MongoDB","query":{"find":"orders","projection":{"customer.id":1,"_id":0},"limit":1}}))?;
    ensure!(
        result["documents"][0]["customer"]["id"]["$oid"].is_string(),
        "{result}"
    );
    Ok(())
}

#[test]
fn catalog_continuation_and_single_statement_default() -> Result<()> {
    let mut c = Client::start(true)?;
    for index in 0..25 {
        let mut profile = c.store.profiles[0].clone();
        profile.id.clear();
        profile.name = format!("offline-{index}");
        c.store.save(profile, None)?;
    }
    let page = c.call("list_databases", json!({"offline":true}))?;
    let next = c.call(
        "list_databases",
        json!({"offline":true,"cursor":page["nextCursor"]}),
    )?;
    let ids = [&page, &next]
        .into_iter()
        .flat_map(|p| p["connections"].as_array().unwrap())
        .map(|p| p["id"].as_str().unwrap())
        .collect::<std::collections::HashSet<_>>();
    assert_eq!(ids.len(), c.store.profiles.len());
    assert!(next.get("nextCursor").is_none());
    let err = c
        .call(
            "query",
            json!({"connection":"offline-0", "query":"SELECT 1"}),
        )
        .unwrap_err();
    assert!(err.to_string().contains("Only demo connections"), "{err}");
    let err = c.execute("Local MySQL", "SELECT 1; SELECT 2").unwrap_err();
    assert!(err.to_string().contains("Not executed."), "{err}");
    Ok(())
}
