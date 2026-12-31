pub(super) mod http;
use super::Server;
use serde_json::{Value, json};
use std::io;
use tokio::{
    io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader},
    task::{AbortHandle, JoinSet},
};

const VERSION: &str = "2026-07-28";
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const PROTOCOL: &str = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES: &str = "io.modelcontextprotocol/clientCapabilities";
const MAX_LINE: usize = 1024 * 1024;
const MAX_CALLS: usize = 8;

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0", "id":id, "error":{"code":code,"message":message}})
}

fn success(id: &Value, modern: bool, mut result: Value) -> Value {
    if modern {
        result["resultType"] = json!("complete");
    }
    json!({"jsonrpc":"2.0","id":id,"result":result})
}

fn tool_result(id: &Value, modern: bool, output: anyhow::Result<Value>) -> Value {
    let (text, failed) = match output {
        Ok(data) => {
            let text = data.to_string();
            if text.len() <= 40 * 1024 {
                (text, false)
            } else if data["ok"] == true {
                (json!({"ok":true,"truncated":"Command succeeded. Verify separately before retrying."}).to_string(),false)
            } else {
                (
                    "Response too large. Reduce limit, filter objects or request fewer fields."
                        .into(),
                    true,
                )
            }
        }
        Err(e) => {
            let mut msg = e.to_string();
            if msg.len() > 4096 {
                msg.truncate(msg.floor_char_boundary(4096));
                msg.push('…');
            }
            (msg, true)
        }
    };
    success(
        id,
        modern,
        json!({"content":[{"type":"text","text":text}],"isError":failed}),
    )
}

fn protocol(method: &str, params: &Value, legacy: bool, id: &Value) -> Result<bool, Value> {
    let meta = &params["_meta"];
    if params.get("_meta").is_some() && !meta.is_object() {
        return Err(error(id, -32602, "Invalid _meta"));
    }
    if method != "server/discover"
        && meta.get(PROTOCOL).is_none()
        && meta.get(CAPABILITIES).is_none()
        && (legacy || method == "initialize" || method == "ping")
    {
        return Ok(false);
    }
    let Some(requested) = meta[PROTOCOL]
        .as_str()
        .filter(|_| meta[CAPABILITIES].is_object())
    else {
        return Err(error(
            id,
            -32602,
            "Expected protocolVersion and clientCapabilities in _meta",
        ));
    };
    if requested != VERSION {
        let mut response = error(id, -32022, "Unsupported protocol version");
        response["error"]["data"] = json!({"supported":[VERSION],"requested":requested});
        return Err(response);
    }
    Ok(true)
}

#[derive(Default)]
struct Session {
    legacy: bool,
    tasks: JoinSet<Value>,
    active: Vec<(Value, AbortHandle)>,
}

impl Session {
    fn dispatch(&mut self, server: &Server, msg: Value) -> Option<Value> {
        let invalid = || Some(error(&Value::Null, -32600, "Invalid request"));
        let Some(method) = msg["method"].as_str() else {
            return invalid();
        };
        if msg["jsonrpc"] != "2.0" {
            return invalid();
        }
        let params = &msg["params"];
        let Some(id) = msg.get("id") else {
            if method == "notifications/cancelled"
                && let Some(i) = self
                    .active
                    .iter()
                    .position(|(key, _)| key == &params["requestId"])
            {
                self.active.swap_remove(i).1.abort();
            }
            return None;
        };
        if !(id.is_string() || id.is_i64() || id.is_u64())
            || self.active.iter().any(|(key, _)| key == id)
        {
            return invalid();
        }
        if msg.get("params").is_some() && !params.is_object() {
            return Some(error(id, -32602, "Expected object params"));
        }
        let modern = match protocol(method, params, self.legacy, id) {
            Ok(value) => value,
            Err(response) => return Some(response),
        };
        let info = json!({"name":"quarry","version":env!("CARGO_PKG_VERSION")});
        let result = match method {
            "initialize" if !modern => {
                let Some(requested) = params["protocolVersion"].as_str() else {
                    return Some(error(id, -32602, "Missing protocolVersion"));
                };
                self.legacy = true;
                let version = if LEGACY.contains(&requested) {
                    requested
                } else {
                    LEGACY[0]
                };
                json!({"protocolVersion":version,"serverInfo":info,"capabilities":{"tools":{}},"instructions":server.instructions()})
            }
            "server/discover" => json!({
                "supportedVersions":[VERSION],"capabilities":{"tools":{}},
                "ttlMs":3600000,"cacheScope":"private",
                "_meta":{"io.modelcontextprotocol/serverInfo":info},"instructions":server.instructions()
            }),
            "ping" if !modern => json!({}),
            "tools/list" if params.get("cursor").is_none() => {
                let mut list = json!({"tools":server.tools()});
                if modern {
                    list["ttlMs"] = json!(3600000);
                    list["cacheScope"] = json!("private");
                }
                list
            }
            "tools/list" => return Some(error(id, -32602, "Invalid cursor")),
            "tools/call" => {
                let Some(name) = params["name"].as_str() else {
                    return Some(error(id, -32602, "Expected tool name"));
                };
                if !server
                    .tools()
                    .as_array()
                    .is_some_and(|tools| tools.iter().any(|t| t["name"] == name))
                {
                    return Some(error(id, -32602, "Unknown tool"));
                }
                let args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                if !args.is_object() {
                    return Some(tool_result(
                        id,
                        modern,
                        Err(anyhow::anyhow!("Expected object arguments")),
                    ));
                }
                if self.tasks.len() >= MAX_CALLS {
                    return Some(tool_result(
                        id,
                        modern,
                        Err(anyhow::anyhow!("Too many concurrent calls. Retry later.")),
                    ));
                }
                let server = server.clone();
                let name = name.to_owned();
                let key = id.clone();
                let handle = self.tasks.spawn(async move {
                    tool_result(&key, modern, server.call(&name, args).await)
                });
                self.active.push((id.clone(), handle));
                return None;
            }
            _ => return Some(error(id, -32601, "Method not found")),
        };
        Some(success(id, modern, result))
    }
}

// Keep consuming an oversized frame up to its delimiter so the next request stays aligned.
async fn frame(input: &mut (impl AsyncBufRead + Unpin)) -> io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    loop {
        let bytes = input.fill_buf().await?;
        if bytes.is_empty() {
            return Ok((!line.is_empty()).then_some(line));
        }
        let newline = bytes.iter().position(|b| *b == b'\n');
        let count = newline.unwrap_or(bytes.len());
        line.extend_from_slice(&bytes[..count.min(MAX_LINE + 1 - line.len())]);
        input.consume(count + usize::from(newline.is_some()));
        if newline.is_some() {
            return Ok(Some(line));
        }
    }
}

pub(super) async fn serve(server: Server) -> anyhow::Result<()> {
    let mut input = BufReader::new(tokio::io::stdin());
    let mut output = tokio::io::stdout();
    let mut session = Session::default();
    loop {
        // Preserve partially consumed frames while tool calls finish.
        let next = frame(&mut input);
        tokio::pin!(next);
        let mut eof = false;
        let grace = tokio::time::sleep(std::time::Duration::ZERO);
        tokio::pin!(grace);
        loop {
            if eof && session.tasks.is_empty() {
                return Ok(());
            }
            let (response, consumed) = tokio::select! {
                _ = &mut grace, if eof => {
                    session.tasks.shutdown().await;
                    return Ok(());
                }
                line = &mut next, if !eof => {
                    let Some(line) = line? else {
                        // Let short piped calls complete without hanging on a disconnected client.
                        eof = true;
                        grace.as_mut().reset(tokio::time::Instant::now() + std::time::Duration::from_secs(1));
                        continue;
                    };
                    let reply = if line.len() > MAX_LINE {
                        Some(error(&Value::Null,-32600,"Request too large"))
                    } else {
                        match serde_json::from_slice(&line) {
                            Ok(msg) => session.dispatch(&server,msg),
                            Err(_) => Some(error(&Value::Null,-32700,"Parse error")),
                        }
                    };
                    (reply,true)
                }
                Some(done) = session.tasks.join_next_with_id(), if !session.tasks.is_empty() => {
                    let task = match &done { Ok((task,_)) => *task, Err(e) => e.id() };
                    // A task may have finished just before cancellation. Suppress its reply too.
                    let Some(i) = session.active.iter().position(|(_,handle)| handle.id() == task) else {continue};
                    let (id,_) = session.active.swap_remove(i);
                    (Some(match done {
                        Ok((_,value)) => value,
                        Err(_) => error(&id,-32603,"Tool execution failed"),
                    }),false)
                }
            };
            if let Some(response) = response {
                let mut bytes = serde_json::to_vec(&response)?;
                bytes.push(b'\n');
                output.write_all(&bytes).await?;
                output.flush().await?;
            }
            if consumed {
                break;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_and_legacy_initialization() {
        let server = Server::new(std::env::temp_dir(), true);
        let mut session = Session::default();
        let reply = session
            .dispatch(
                &server,
                json!({
                    "jsonrpc":"2.0","id":"d","method":"server/discover",
                    "params":{"_meta":{(PROTOCOL):VERSION,(CAPABILITIES):{}}}
                }),
            )
            .unwrap();
        assert_eq!(reply["result"]["supportedVersions"], json!([VERSION]));
        assert_eq!(
            reply["result"]["_meta"]["io.modelcontextprotocol/serverInfo"]["name"],
            "quarry"
        );
        assert!(!session.legacy);
        let init = session.dispatch(&server,json!({
            "jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":LEGACY[1]}
        })).unwrap();
        assert_eq!(init["result"]["protocolVersion"], LEGACY[1]);
        assert!(
            session
                .dispatch(
                    &server,
                    json!({"jsonrpc":"2.0","method":"notifications/initialized"})
                )
                .is_none()
        );
        let bad = session
            .dispatch(
                &server,
                json!({"jsonrpc":"2.0","method":"tools/call","id":2,"params":{"name":"unknown"}}),
            )
            .unwrap();
        assert_eq!(bad["error"]["code"], -32602);
    }

    #[test]
    fn modern_requests_require_both_fields_even_without_discovery() {
        let id = json!(1);
        let mut params = json!({"_meta":{(PROTOCOL): VERSION}});
        assert_eq!(
            protocol("tools/list", &params, false, &id).unwrap_err()["error"]["code"],
            -32602
        );
        params["_meta"][CAPABILITIES] = json!({});
        assert!(protocol("tools/list", &params, false, &id).unwrap());
        params["_meta"][PROTOCOL] = json!("future");
        let reply = protocol("server/discover", &params, false, &id).unwrap_err();
        assert_eq!(reply["error"]["code"], -32022);
        assert_eq!(
            reply["error"]["data"],
            json!({"supported":[VERSION],"requested":"future"})
        );
        assert!(!protocol("tools/list", &json!({}), true, &id).unwrap());
    }

    #[test]
    fn tool_replies_are_single_text_blocks() {
        let reply = tool_result(&json!("r"), true, Ok(json!({"rows":[1]})));
        assert_eq!(
            reply["result"],
            json!({"resultType":"complete","content":[{"type":"text","text":r#"{"rows":[1]}"#}],"isError":false})
        );
        let failed = tool_result(&json!(2), false, Err(anyhow::anyhow!("bad args")));
        assert_eq!(failed["result"]["isError"], true);
        assert!(failed["result"].get("resultType").is_none());
    }

    #[tokio::test]
    async fn oversized_frame_does_not_swallow_next_request() {
        let mut data = vec![b'x'; MAX_LINE * 2];
        data.extend_from_slice(b"\n{}\n");
        let mut input = BufReader::with_capacity(257, &data[..]);
        assert_eq!(
            frame(&mut input).await.unwrap().unwrap().len(),
            MAX_LINE + 1
        );
        assert_eq!(frame(&mut input).await.unwrap().unwrap(), b"{}");
        assert!(frame(&mut input).await.unwrap().is_none());
    }
}
