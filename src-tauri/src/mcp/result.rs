use super::{Engine, Output, Result, Value, json};

// Bound the model context independently of the GUI driver's byte limit. Keep
// complete rows so truncation cannot silently change a value or a column.
pub(super) const MAX_BYTES: usize = 32 * 1024;

pub(super) fn compact(
    mut out: Output,
    engine: &Engine,
    write: bool,
    budget: usize,
) -> Result<Value> {
    let mut data = json!({});
    let mut more = out.more;
    if let Some(n) = out.affected {
        data["affected"] = json!(n);
    }
    if !out.extra_results.is_empty() {
        // The compact MCP response intentionally contains just one grid.
        data["note"] = json!("Only the first result set is shown.");
    } else if !out.message.is_empty() {
        data["note"] = Value::String(out.message);
    }
    if !out.cursor.is_empty() {
        data["cursor"] = Value::String(out.cursor);
    }
    let mongo = *engine == Engine::Mongodb;
    if mongo || !out.columns.is_empty() {
        let (key, mut rows) = if mongo {
            ("documents", out.documents)
        } else {
            if matches!(engine, Engine::Mysql | Engine::Mariadb | Engine::Sqlserver) {
                // SQL SUM over integers can have DECIMAL scale 0 in MySQL.
                // Normalize only exact, safely representable whole numbers.
                for (i, col) in out.columns.iter().enumerate() {
                    if !matches!(col.kind.as_str(), "decimal" | "numeric") {
                        continue;
                    }
                    for row in &mut out.rows {
                        if let Some(v) = row.get_mut(i)
                            && let Some(s) = v.as_str()
                            && let Ok(n) = s.parse::<i64>()
                            && n.unsigned_abs() < 1 << 53
                            && n.to_string() == s
                        {
                            *v = Value::from(n);
                        }
                    }
                }
                data["types"] = json!(out.columns.iter().map(|c| &c.kind).collect::<Vec<_>>());
            }
            data["columns"] = Value::Array(
                out.columns
                    .into_iter()
                    .enumerate()
                    .map(|(i, c)| {
                        Value::String(if c.name.is_empty() {
                            format!("column{}", i + 1)
                        } else {
                            c.name
                        })
                    })
                    .collect(),
            );
            ("rows", out.rows.into_iter().map(Value::Array).collect())
        };
        let mut bytes = serde_json::to_vec(&data)?.len();
        for (i, row) in rows.iter().enumerate() {
            bytes += serde_json::to_vec(row)?.len() + 1;
            if bytes > budget {
                rows.truncate(i);
                more = true;
                data["truncated"] = json!("Byte limit reached. Narrow the projection or range.");
                break;
            }
        }
        data[key] = Value::Array(rows);
    }
    if more {
        data["more"] = json!(true);
    }
    if write {
        data["ok"] = json!(true);
    }
    if data.as_object().unwrap().is_empty() {
        data["rows"] = json!([]);
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Column;

    #[test]
    fn extra_grids_do_not_expand_the_compact_response() {
        let out = Output {
            columns: vec![Column::default()],
            rows: vec![vec![json!(1)]],
            extra_results: vec![Output {
                columns: vec![Column::default()],
                rows: vec![vec![json!(2)]],
                ..Default::default()
            }],
            ..Default::default()
        };
        let data = compact(out, &Engine::Mysql, true, MAX_BYTES).unwrap();
        assert_eq!(data["rows"], json!([[1]]));
        assert!(data.get("extraResults").is_none());
        assert!(data["note"].is_string());
    }

    #[test]
    fn preserve_precision_and_name_unaliased_columns() {
        let out = Output {
            columns: vec![Column {
                kind: "decimal".into(),
                ..Default::default()
            }],
            rows: ["-45", "9007199254740992", "123.00"]
                .map(|s| vec![json!(s)])
                .to_vec(),
            ..Default::default()
        };
        let data = compact(out, &Engine::Mysql, false, MAX_BYTES).unwrap();
        assert_eq!(data["columns"], json!(["column1"]));
        assert_eq!(data["types"], json!(["decimal"]));
        assert_eq!(
            data["rows"],
            json!([[-45], ["9007199254740992"], ["123.00"]])
        );
    }

    #[test]
    fn result_budget_keeps_complete_documents_and_marks_truncation() {
        let out = Output {
            documents: vec![json!({"a":"서울"}), json!({"a":"나".repeat(200)})],
            ..Default::default()
        };
        let data = compact(out, &Engine::Mongodb, false, 100).unwrap();
        assert_eq!(data["documents"], json!([{"a":"서울"}]));
        assert_eq!(data["more"], true);
        assert!(data["truncated"].is_string());
    }
}
