//! GitHub decides which stable release is Latest. Resolve that tag once per
//! operation, then pin both manifest and package to it, even across a rollout.
use super::{Failure, Progress, Result};
use reqwest::{Client, StatusCode};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri_plugin_updater::{Update, UpdaterExt};

pub(super) const RELEASES: &str = "https://github.com/sbluemin/quarry/releases";
const LATEST: &str = "https://api.github.com/repos/sbluemin/quarry/releases/latest";
const MAX_FILE: u64 = 128 * 1024 * 1024;
const MAX_MANIFEST: u64 = 64 * 1024;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    state: String,
    size: u64,
}

#[derive(Debug, Serialize)]
pub(crate) struct Offer {
    pub(super) version: String,
    pub(super) size: u64,
    #[serde(skip)]
    pub(super) file: String,
}
impl Offer {
    fn url(&self, name: &str) -> String {
        format!("{RELEASES}/download/v{}/{name}", self.version)
    }
}

fn platform_file(target: &str, version: &Version) -> Result<String> {
    let suffix = match target {
        "darwin-aarch64" => "macos-arm64.app.tar.gz",
        "windows-x86_64" => "windows-x64-setup.exe",
        "windows-aarch64" => "windows-arm64-setup.exe",
        _ => return Err(Failure::Unsupported),
    };
    Ok(format!("Quarry-v{version}-{suffix}"))
}

impl Release {
    fn asset_size(&self, name: &str, limit: u64) -> Result<u64> {
        let mut matches = self.assets.iter().filter(|a| a.name == name);
        let asset = matches.next().ok_or(Failure::Incomplete)?;
        if matches.next().is_some()
            || asset.state != "uploaded"
            || !(1..=limit).contains(&asset.size)
        {
            return Err(Failure::Incomplete);
        }
        Ok(asset.size)
    }

    fn offer(&self, current: &Version, target: &str) -> Result<Option<Offer>> {
        let version = self
            .tag_name
            .strip_prefix('v')
            .and_then(|s| Version::parse(s).ok())
            .ok_or(Failure::Invalid)?;
        if self.draft || self.prerelease || !version.pre.is_empty() || !version.build.is_empty() {
            return Err(Failure::Invalid);
        }
        // Older stable releases predate the updater and have no manifest.
        if version.cmp_precedence(current).is_le() {
            return Ok(None);
        }
        let file = platform_file(target, &version)?;
        self.asset_size("latest.json", MAX_MANIFEST)?;
        let size = self.asset_size(&file, MAX_FILE)?;
        Ok(Some(Offer {
            version: version.to_string(),
            file,
            size,
        }))
    }
}

pub(super) fn client() -> Result<Client> {
    Client::builder()
        .user_agent(concat!("Quarry/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .connect_timeout(Duration::from_secs(8))
        .read_timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| Failure::Network)
}

async fn fetch(
    client: &Client,
    url: &str,
    limit: u64,
    progress: Option<&Channel<Progress>>,
) -> Result<Vec<u8>> {
    let mut response = client
        .get(url)
        .timeout(Duration::from_secs(if progress.is_some() {
            240
        } else {
            16
        }))
        .send()
        .await
        .map_err(|_| Failure::Network)?;
    match response.status() {
        StatusCode::OK => (),
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => return Err(Failure::Limited),
        StatusCode::NOT_FOUND => return Err(Failure::Incomplete),
        _ => return Err(Failure::Network),
    }
    if response.content_length().is_some_and(|n| n > limit) {
        return Err(Failure::Invalid);
    }
    let mut bytes = Vec::new();
    let mut percent = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| Failure::Network)? {
        if (bytes.len() + chunk.len()) as u64 > limit {
            return Err(Failure::Invalid);
        }
        bytes.extend_from_slice(&chunk);
        if let Some(channel) = progress {
            let next = bytes.len() as u64 * 100 / limit;
            if next > percent {
                percent = next;
                channel
                    .send(Progress::Downloading(percent))
                    .map_err(|_| Failure::Cancelled)?;
            }
        }
    }
    if bytes.is_empty() || (progress.is_some() && bytes.len() as u64 != limit) {
        return Err(Failure::Invalid);
    }
    Ok(bytes)
}

pub(super) async fn latest(client: &Client, app: &tauri::AppHandle) -> Result<Option<Offer>> {
    let data = fetch(client, LATEST, 1024 * 1024, None).await?;
    let release: Release = serde_json::from_slice(&data).map_err(|_| Failure::Invalid)?;
    let target = tauri_plugin_updater::target().ok_or(Failure::Unsupported)?;
    release.offer(&app.package_info().version, &target)
}

pub(super) async fn download(
    app: &tauri::AppHandle,
    requested: &str,
    progress: &Channel<Progress>,
) -> Result<(Update, Vec<u8>)> {
    // A stale user confirmation must never authorize a different release.
    let client = client()?;
    let offer = latest(&client, app)
        .await?
        .filter(|o| o.version == requested)
        .ok_or(Failure::Changed)?;
    let manifest = fetch(&client, &offer.url("latest.json"), MAX_MANIFEST, None).await?;
    let json = serde_json::from_slice(&manifest).map_err(|_| Failure::Invalid)?;
    let builder = app.updater_builder();
    // Bind NSIS to this installation even if another copy registered last.
    // NSIS requires the unquoted /D argument last, including for spaces.
    #[cfg(windows)]
    let builder = {
        let exe = std::env::current_exe().map_err(|_| Failure::Install)?;
        let mut dest = std::ffi::OsString::from("/D=");
        dest.push(exe.parent().ok_or(Failure::Install)?);
        builder.installer_arg("/QUARRYMCP").installer_arg(dest)
    };
    let update = builder
        .build()
        .map_err(|_| Failure::Unsupported)?
        .restore_update(json)
        .map_err(|_| Failure::Invalid)?
        .ok_or(Failure::Invalid)?;
    let url = offer.url(&offer.file);
    if update.version != offer.version || update.download_url.as_str() != url {
        return Err(Failure::Invalid);
    }
    let bytes = fetch(&client, &url, offer.size, Some(progress)).await?;
    progress
        .send(Progress::Verifying)
        .map_err(|_| Failure::Cancelled)?;
    // Tauri validates the key, package contents and signed version. Check the
    // authenticated filename too: x64 and ARM64 can share a version and key.
    update.verify(&bytes).map_err(|_| Failure::Invalid)?;
    verify_file(&update.signature, &offer.file)?;
    Ok((update, bytes))
}

fn verify_file(encoded: &str, expected: &str) -> Result<()> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let raw = STANDARD.decode(encoded).map_err(|_| Failure::Invalid)?;
    let text = std::str::from_utf8(&raw).map_err(|_| Failure::Invalid)?;
    let sig = minisign_verify::Signature::decode(text).map_err(|_| Failure::Invalid)?;
    let mut names = sig
        .trusted_comment()
        .split('\t')
        .filter_map(|part| part.strip_prefix("file:"));
    if names.next() != Some(expected) || names.next().is_some() {
        return Err(Failure::Invalid);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Release {
        serde_json::from_value(json!({
            "tag_name":"v1.10.0", "draft":false, "prerelease":false,
            "assets":[
                {"name":"latest.json", "state":"uploaded", "size":1024},
                {"name":"Quarry-v1.10.0-macos-arm64.app.tar.gz", "state":"uploaded", "size":1500},
                {"name":"Quarry-v1.10.0-windows-x64-setup.exe", "state":"uploaded", "size":1600},
                {"name":"Quarry-v1.10.0-windows-arm64-setup.exe", "state":"uploaded", "size":1700}
            ]
        }))
        .unwrap()
    }

    #[test]
    fn resolves_only_the_correct_binary_and_does_not_expose_download_urls() {
        let release = sample();
        for (target, size) in [
            ("darwin-aarch64", 1500),
            ("windows-x86_64", 1600),
            ("windows-aarch64", 1700),
        ] {
            let offer = release
                .offer(&Version::new(1, 9, 99), target)
                .unwrap()
                .unwrap();
            assert_eq!(
                serde_json::to_value(&offer).unwrap(),
                json!({"version":"1.10.0","size":size})
            );
            assert_eq!(
                offer.url("latest.json"),
                format!("{RELEASES}/download/v1.10.0/latest.json")
            );
        }
        assert_eq!(
            release
                .offer(&Version::new(0, 1, 0), "darwin-x86_64")
                .unwrap_err(),
            Failure::Unsupported
        );
    }

    #[test]
    fn skips_old_releases_and_rejects_nonstable_or_malformed_tags() {
        let mut release = sample();
        let target = "windows-aarch64";
        let current = Version::new(1, 10, 0);
        release.assets.clear();
        assert!(release.offer(&current, target).unwrap().is_none());
        assert!(
            release
                .offer(&Version::new(2, 0, 0), target)
                .unwrap()
                .is_none()
        );
        for (draft, prerelease, tag) in [
            (true, false, "v2.0.0"),
            (false, true, "v2.0.0"),
            (false, false, "v2.0.0-rc.1"),
            (false, false, "v2.0.0+build"),
            (false, false, "v2.0.0/../bad"),
            (false, false, "2.0.0"),
        ] {
            release.draft = draft;
            release.prerelease = prerelease;
            release.tag_name = tag.into();
            assert_eq!(
                release.offer(&current, target).unwrap_err(),
                Failure::Invalid
            );
        }
    }

    #[test]
    fn incomplete_or_ambiguous_uploads_are_not_offered() {
        let check = |release: &Release| {
            assert_eq!(
                release
                    .offer(&Version::new(1, 0, 0), "windows-aarch64")
                    .unwrap_err(),
                Failure::Incomplete
            );
        };
        let mut release = sample();
        release.assets[0].state = "starter".into();
        check(&release);
        let mut release = sample();
        release.assets[0].size = MAX_MANIFEST + 1;
        check(&release);
        let mut release = sample();
        release.assets[3].size = 0;
        check(&release);
        release.assets[3].size = MAX_FILE + 1;
        check(&release);
        release.assets.pop();
        check(&release);
        let mut release = sample();
        release.assets.push(sample().assets.pop().unwrap());
        check(&release);
    }
}
