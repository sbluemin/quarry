//! Stateless Streamable HTTP. Each POST owns its own dispatch queue so IDs
//! from unrelated clients cannot collide or cancel each other's calls.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{HeaderMap, Request, Response, body::Incoming};
use subtle::ConstantTimeEq;
use tokio::time::{Duration, timeout};

type Reply = Response<Full<Bytes>>;

fn reply(status: u16, body: Option<Value>) -> Reply {
    let mut response = Response::builder()
        .status(status)
        .header("Cache-Control", "no-store");
    if status == 405 {
        response = response.header("Allow", "POST");
    }
    if status == 401 {
        response = response.header("WWW-Authenticate", "Bearer");
    }
    let bytes = if let Some(body) = body {
        response = response.header("Content-Type", "application/json");
        Bytes::from(body.to_string())
    } else {
        Bytes::new()
    };
    response.body(Full::new(bytes)).unwrap()
}

fn single<'a>(headers: &'a HeaderMap, key: &str) -> Option<&'a str> {
    let mut values = headers.get_all(key).iter();
    let value = values.next()?.to_str().ok()?;
    values.next().is_none().then_some(value)
}

fn decoded(name: &str) -> Option<String> {
    if let Some(encoded) = name
        .strip_prefix("=?base64?")
        .and_then(|s| s.strip_suffix("?="))
    {
        String::from_utf8(STANDARD.decode(encoded).ok()?).ok()
    } else {
        Some(name.into())
    }
}

fn matches_metadata(h: &HeaderMap, msg: &Value) -> bool {
    let method = &msg["method"];
    if single(h, "mcp-method") != method.as_str() || msg["params"]["_meta"][PROTOCOL] != VERSION {
        return false;
    }
    let expected = match method.as_str() {
        Some("tools/call" | "prompts/get") => &msg["params"]["name"],
        Some("resources/read") => &msg["params"]["uri"],
        _ => return !h.contains_key("mcp-name"),
    };
    single(h, "mcp-name")
        .and_then(decoded)
        .is_some_and(|name| expected == &name)
}

async fn dispatch(server: &Server, h: &HeaderMap, msg: Value) -> Reply {
    let id = &msg["id"];
    let bad = |code, message| reply(400, Some(error(id, code, message)));
    let Some(method) = msg["method"].as_str().filter(|_| msg["jsonrpc"] == "2.0") else {
        return bad(-32600, "Invalid request");
    };
    let legacy = match single(h, "mcp-protocol-version") {
        Some(VERSION) if matches_metadata(h, &msg) => false,
        None if !h.contains_key("mcp-protocol-version")
            && method == "initialize"
            && msg["params"]["_meta"].get(PROTOCOL).is_none() =>
        {
            true
        }
        Some("2025-11-25") if msg["params"]["_meta"].get(PROTOCOL).is_none() => true,
        Some(version) if version != VERSION && version != LEGACY[0] => {
            let mut body = error(id, -32022, "Unsupported protocol version");
            body["error"]["data"] = json!({"supported":[VERSION,LEGACY[0]],"requested":version});
            return reply(400, Some(body));
        }
        _ => return bad(-32020, "Header mismatch"),
    };
    if msg.get("id").is_none() {
        return if method.starts_with("notifications/") {
            reply(202, None)
        } else {
            bad(-32600, "Invalid notification")
        };
    }
    let mut session = Session {
        legacy,
        ..Default::default()
    };
    let result = match session.dispatch(server, msg) {
        Some(value) => value,
        None => match session.tasks.join_next().await {
            Some(Ok(value)) => value,
            _ => return reply(500, None),
        },
    };
    let status = match result["error"]["code"].as_i64() {
        Some(-32601) if !legacy => 404,
        Some(-32600 | -32022) => 400,
        _ => 200,
    };
    reply(status, Some(result))
}

pub(in crate::mcp) async fn handle(
    req: Request<Incoming>,
    server: &Server,
    host: &str,
    token: &str,
) -> Reply {
    let (parts, body) = req.into_parts();
    let h = &parts.headers;
    if single(h, "host") != Some(host)
        || parts.uri.authority().is_some()
        || (h.contains_key("origin") && single(h, "origin") != Some(&format!("https://{host}")))
    {
        return reply(403, None);
    }
    if !single(h, "authorization")
        .and_then(|s| s.strip_prefix("Bearer "))
        .is_some_and(|s| bool::from(s.as_bytes().ct_eq(token.as_bytes())))
    {
        return reply(401, None);
    }
    if parts.uri.path() != "/mcp" || parts.uri.query().is_some() {
        return reply(404, None);
    }
    if parts.method != "POST" {
        return reply(405, None);
    }
    if !single(h, "content-type").is_some_and(|v| {
        v.split(';')
            .next()
            .unwrap()
            .trim()
            .eq_ignore_ascii_case("application/json")
    }) {
        return reply(415, None);
    }
    let accepts = |mime: &str| {
        h.get_all("accept")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|v| v.split(','))
            .any(|s| {
                s.split(';')
                    .next()
                    .unwrap()
                    .trim()
                    .eq_ignore_ascii_case(mime)
            })
    };
    if !accepts("application/json") || !accepts("text/event-stream") {
        return reply(406, None);
    }
    let bytes = match timeout(
        Duration::from_secs(10),
        Limited::new(body, MAX_LINE).collect(),
    )
    .await
    {
        Ok(Ok(body)) => body.to_bytes(),
        Ok(Err(_)) => return reply(413, None),
        Err(_) => return reply(408, None),
    };
    match serde_json::from_slice(&bytes) {
        Ok(msg) => dispatch(server, h, msg).await,
        Err(_) => reply(400, Some(error(&Value::Null, -32700, "Parse error"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mirrored_headers_and_http_errors() {
        let dir = tempfile::tempdir().unwrap();
        let server = Server::new(dir.path().into(), true);
        let mut msg = json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{
            "name":"query","_meta":{(PROTOCOL):VERSION,(CAPABILITIES):{}}
        }});
        let mut h = HeaderMap::new();
        h.insert("mcp-protocol-version", VERSION.parse().unwrap());
        h.insert("mcp-method", "tools/call".parse().unwrap());
        for name in [None, Some("execute"), Some("=?base64?****?=")] {
            if let Some(value) = name {
                h.insert("mcp-name", value.parse().unwrap());
            }
            let r = dispatch(&server, &h, msg.clone()).await;
            assert_eq!(r.status(), 400);
            let body: Value =
                serde_json::from_slice(&r.into_body().collect().await.unwrap().to_bytes()).unwrap();
            assert_eq!(body["error"]["code"], -32020);
        }
        h.insert("mcp-name", "=?base64?cXVlcnk=?=".parse().unwrap());
        assert!(matches_metadata(&h, &msg));
        h.remove("mcp-name");
        msg["method"] = json!("missing");
        assert_eq!(dispatch(&server, &h, msg.clone()).await.status(), 400);
        h.insert("mcp-method", "missing".parse().unwrap());
        assert_eq!(dispatch(&server, &h, msg.clone()).await.status(), 404);
        h.insert("mcp-protocol-version", "2099-01-01".parse().unwrap());
        msg["params"]["_meta"][PROTOCOL] = json!("2099-01-01");
        let r = dispatch(&server, &h, msg).await;
        assert_eq!(r.status(), 400);
        let body: Value =
            serde_json::from_slice(&r.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["error"]["code"], -32022);
    }
}
