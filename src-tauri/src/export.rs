//! A full export is a fresh read. It never sends a row through the webview,
//! replays a confirmed command, or writes directly into the destination file.
use crate::{
    drivers::{mongo, redis, sql},
    guard,
    model::{Engine, Profile, Request},
};
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    time::{Duration, Instant},
};
use tokio::{
    fs::File,
    io::{AsyncBufReadExt, AsyncSeekExt, AsyncWriteExt, BufReader, BufWriter},
};

type Progress<'a> = &'a (dyn Fn(u64) + Sync);

pub async fn save(
    profile: &Profile,
    password: &str,
    mut request: Request,
    format: &str,
    dest: &Path,
    progress: Progress<'_>,
) -> Result<u64> {
    ensure!(
        matches!(format, "json" | "csv"),
        "지원하지 않는 파일 형식입니다."
    );
    ensure!(
        matches!(request.action.as_str(), "browse" | "execute"),
        "조회 결과만 내보낼 수 있습니다."
    );
    // Never accept a confirmation override from a caller. Apply the same read
    // classification to the exact statement that the driver will receive.
    let mut read = profile.clone();
    read.read_only = true;
    request.confirmed = false;
    request.cursor.clear();
    request.offset = 0;
    request.limit = 256;
    if request.action == "execute" && profile.engine.is_sql() {
        ensure!(request.query.len() <= 2_000_000, "쿼리가 너무 깁니다.");
        ensure!(
            guard::single_sql(&profile.engine, &request.query),
            "전체 내보내기는 단일 조회문만 지원합니다. 원하는 문장만 선택해서 실행하세요."
        );
    }
    guard::check(&read, &mut request)?;
    let dir = dest.parent().context("저장 위치를 확인하세요.")?;
    // Same directory for atomic replacement, including across mount points.
    // Dropping this future on cancellation also drops the temporary path.
    let (file, path) = tempfile::Builder::new()
        .prefix(".quarry-")
        .tempfile_in(dir)?
        .into_parts();
    let mut writer =
        Writer::new(file, format, dir, read.engine == Engine::Mongodb, progress).await?;
    let result = match read.engine {
        Engine::Mysql | Engine::Mariadb | Engine::Sqlserver | Engine::Postgresql => {
            sql::export(&read, password, &request, &mut writer).await
        }
        Engine::Mongodb => mongo::export(&read, password, &request, &mut writer).await,
        Engine::Redis | Engine::RedisCluster => {
            redis::export(&read, password, request, &mut writer).await
        }
    };
    result.map_err(|e| {
        let mut message = format!("{e:#}");
        if !password.is_empty() {
            message = message.replace(password, "••••");
        }
        anyhow::anyhow!(message)
    })?;
    let rows = writer.finish().await?;
    path.persist(dest)
        .context("파일을 저장할 수 없습니다. 다른 앱에서 파일을 사용 중인지 확인하세요.")?;
    Ok(rows)
}

// Match core.ts csv(): UTF-8 BOM, CRLF, quoted fields, and protection against
// spreadsheet formulas (including unsafe column aliases, but not numeric -1).
fn csv_field(line: &mut String, text: &str, string: bool) {
    line.push('"');
    if string
        && (text.starts_with(['\t', '\r'])
            || text
                .trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .starts_with(['=', '+', '@', '-']))
    {
        line.push('\'');
    }
    for c in text.chars() {
        if c == '"' {
            line.push('"');
        }
        line.push(c);
    }
    line.push('"');
}

fn decimal_text(text: &str) -> bool {
    let unsigned = text.strip_prefix('-').unwrap_or(text);
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    match unsigned.split_once('.') {
        Some((whole, fraction)) => digits(whole) && digits(fraction),
        None => digits(unsigned),
    }
}

fn csv_row<'a>(fields: impl Iterator<Item = &'a Value>, numeric: &[bool]) -> String {
    let mut line = String::from("\r\n");
    for (i, field) in fields.enumerate() {
        if i > 0 {
            line.push(',');
        }
        match field {
            Value::Null => {}
            // Exact SQL decimals and large integers are represented as
            // strings. A leading minus in those columns is a numeric sign.
            Value::String(s) => csv_field(
                &mut line,
                s,
                numeric.get(i) != Some(&true) || !decimal_text(s),
            ),
            other => csv_field(&mut line, &other.to_string(), false),
        }
    }
    line
}

// Match core.ts exportNames. SQL aliases always take precedence over
// generated suffixes, regardless of which column appears first.
fn unique_names(names: &mut [String]) {
    let reserved: HashSet<_> = names.iter().cloned().collect();
    let mut next = HashMap::new();
    for name in names {
        let suffix = next.entry(name.clone()).or_insert(1usize);
        if *suffix == 1 {
            *suffix = 2;
            continue;
        }
        loop {
            let candidate = format!("{name}_{suffix}");
            *suffix += 1;
            if !reserved.contains(&candidate) {
                *name = candidate;
                break;
            }
        }
    }
}

pub(crate) struct Writer<'a> {
    out: BufWriter<File>,
    json: bool,
    names: Vec<String>,
    numeric: Vec<bool>,
    // Only MongoDB CSV needs a second pass. A private, unlinked spool retains
    // the exact cursor results while discovering fields in later documents.
    spool: Option<BufWriter<File>>,
    seen: HashSet<String>,
    header_bytes: usize,
    rows: u64,
    progress: Progress<'a>,
    last: Instant,
}

impl<'a> Writer<'a> {
    async fn new(
        file: std::fs::File,
        format: &str,
        dir: &Path,
        documents: bool,
        progress: Progress<'a>,
    ) -> Result<Self> {
        let json = format == "json";
        let mut out = BufWriter::with_capacity(256 * 1024, File::from_std(file));
        out.write_all(if json { b"[" } else { b"\xef\xbb\xbf" })
            .await?;
        let spool = if documents && !json {
            Some(BufWriter::with_capacity(
                256 * 1024,
                File::from_std(tempfile::tempfile_in(dir)?),
            ))
        } else {
            None
        };
        progress(0);
        Ok(Self {
            out,
            json,
            names: Vec::new(),
            numeric: Vec::new(),
            spool,
            seen: HashSet::new(),
            header_bytes: 0,
            rows: 0,
            progress,
            last: Instant::now(),
        })
    }

    async fn header(&mut self) -> Result<()> {
        let mut line = String::new();
        for (i, name) in self.names.iter().enumerate() {
            if i > 0 {
                line.push(',');
            }
            csv_field(&mut line, name, true);
        }
        self.out.write_all(line.as_bytes()).await?;
        Ok(())
    }

    pub(crate) async fn columns(&mut self, columns: Vec<(String, bool)>) -> Result<()> {
        ensure!(
            self.names.is_empty() && !columns.is_empty(),
            "하나의 조회 결과만 내보낼 수 있습니다."
        );
        (self.names, self.numeric) = columns.into_iter().unzip();
        // Name-based CSV readers also discard duplicated headers. Use the
        // same stable names as JSON, including collisions with an existing suffix.
        unique_names(&mut self.names);
        if !self.json {
            self.header().await?;
        }
        Ok(())
    }

    async fn json_record(&mut self, value: &Value) -> Result<()> {
        if self.rows > 0 {
            self.out.write_all(b",\n").await?;
        }
        self.out.write_all(&serde_json::to_vec(value)?).await?;
        Ok(())
    }

    pub(crate) async fn row(&mut self, values: Vec<Value>) -> Result<()> {
        ensure!(
            !self.names.is_empty() && values.len() == self.names.len(),
            "내보내기 중 열 구성이 변경되었습니다."
        );
        if self.json {
            let object = self.names.iter().cloned().zip(values).collect();
            self.json_record(&Value::Object(object)).await?;
        } else {
            self.out
                .write_all(csv_row(values.iter(), &self.numeric).as_bytes())
                .await?;
        }
        self.recorded().await;
        Ok(())
    }

    pub(crate) async fn document(&mut self, doc: Value) -> Result<()> {
        if let Some(spool) = &mut self.spool {
            for key in doc.as_object().context("올바르지 않은 문서입니다.")?.keys() {
                if !self.seen.contains(key) {
                    // Unrelated documents can introduce an unbounded number
                    // of distinct fields, even with a bounded cursor batch.
                    self.header_bytes += key.len();
                    ensure!(
                        self.seen.len() < 16_384 && self.header_bytes <= 16 * 1024 * 1024,
                        "CSV 열 구성이 너무 큽니다. JSON으로 내보내세요."
                    );
                    self.seen.insert(key.clone());
                    self.names.push(key.clone());
                }
            }
            spool.write_all(&serde_json::to_vec(&doc)?).await?;
            spool.write_all(b"\n").await?;
        } else {
            self.json_record(&doc).await?;
        }
        self.recorded().await;
        Ok(())
    }

    async fn recorded(&mut self) {
        self.rows += 1;
        if self.last.elapsed() >= Duration::from_millis(150) {
            (self.progress)(self.rows);
            self.last = Instant::now();
        }
        // Keep cancellation responsive even with an already-buffered cursor.
        if self.rows.is_multiple_of(256) {
            tokio::task::yield_now().await;
        }
    }

    async fn finish(mut self) -> Result<u64> {
        (self.progress)(self.rows);
        if let Some(mut spool) = self.spool.take() {
            self.header().await?;
            spool.flush().await?;
            let mut source = spool.into_inner();
            source.rewind().await?;
            let mut lines = BufReader::new(source).lines();
            while let Some(line) = lines.next_line().await? {
                let doc: Value = serde_json::from_str(&line)?;
                let row = csv_row(self.names.iter().map(|name| &doc[name]), &[]);
                self.out.write_all(row.as_bytes()).await?;
            }
        } else if self.json {
            self.out.write_all(b"]").await?;
        }
        self.out.flush().await?;
        self.out.get_ref().sync_all().await?;
        Ok(self.rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn mongodb_csv_unions_late_fields_and_protects_formulas() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("test.csv");
        let file = std::fs::File::create(&path)?;
        let mut writer = Writer::new(file, "csv", dir.path(), true, &|_| {}).await?;
        writer
            .document(json!({"=a":"\t2","b":"a\"b\n한글"}))
            .await?;
        writer.document(json!({"c":-1,"d":" +1"})).await?;
        assert_eq!(writer.finish().await?, 2);
        assert_eq!(
            std::fs::read_to_string(path)?,
            "\u{feff}\"'=a\",\"b\",\"c\",\"d\"\r\n\"'\t2\",\"a\"\"b\n한글\",,\r\n,,\"-1\",\"' +1\""
        );
        Ok(())
    }

    #[tokio::test]
    async fn json_preserves_duplicate_column_values_and_empty_results() -> Result<()> {
        for n in [0, 1] {
            let dir = tempfile::tempdir()?;
            let path = dir.path().join("test.json");
            let file = std::fs::File::create(&path)?;
            let mut writer = Writer::new(file, "json", dir.path(), false, &|_| {}).await?;
            writer
                .columns(vec![
                    ("a".into(), false),
                    ("a".into(), false),
                    ("a_2".into(), false),
                ])
                .await?;
            if n > 0 {
                writer.row(vec![json!(1), json!(2), Value::Null]).await?;
            }
            assert_eq!(writer.finish().await?, n);
            let values: Value = serde_json::from_slice(&std::fs::read(path)?)?;
            if n == 0 {
                assert_eq!(values, json!([]));
            } else {
                assert_eq!(values, json!([{"a":1,"a_3":2,"a_2":null}]));
            }
        }
        Ok(())
    }

    #[tokio::test]
    async fn rejects_writes_and_batches_even_if_confirmed() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("old.json");
        std::fs::write(&path, "preserve")?;
        for (engine, query) in [
            (Engine::Mysql, "SELECT 1; SELECT 2"),
            (Engine::Mysql, "DELETE FROM orders"),
            (Engine::Sqlserver, "SELECT * INTO another FROM orders"),
            (
                Engine::Mongodb,
                r#"{"aggregate":"orders","pipeline":[{"$out":"results"}]}"#,
            ),
            (Engine::Redis, "FLUSHDB"),
        ] {
            let p = Profile {
                engine,
                read_only: false,
                ..Default::default()
            };
            let request = Request {
                action: "execute".into(),
                query: query.into(),
                confirmed: true,
                ..Default::default()
            };
            assert!(
                save(&p, "", request, "json", &path, &|_| panic!(
                    "must not start"
                ))
                .await
                .is_err()
            );
        }
        assert_eq!(std::fs::read_to_string(&path)?, "preserve");
        assert_eq!(std::fs::read_dir(dir.path())?.count(), 1);
        Ok(())
    }
}
