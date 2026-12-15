//! Connection metadata on disk, secrets in the signed-in user's credential store.
//! Demo credentials are only usable with the fixed Docker loopback endpoints.
use crate::model::{Engine, Profile};
use anyhow::{Context, Result, ensure};
use std::{fs, path::PathBuf};
use uuid::Uuid;
pub(crate) const SERVICE: &str = "dev.sbluemin.quarry";

#[cfg(windows)]
#[path = "store/windows.rs"]
mod credentials;

#[cfg(target_os = "macos")]
mod credentials {
    use super::SERVICE;
    use anyhow::Result;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    const NOT_FOUND: i32 = -25300;

    pub(super) fn read(id: &str) -> Result<String> {
        match get_generic_password(SERVICE, id) {
            Ok(secret) => Ok(String::from_utf8(secret)?),
            Err(e) if e.code() == NOT_FOUND => Ok(String::new()),
            Err(e) => Err(e.into()),
        }
    }

    pub(super) fn write(id: &str, password: &str) -> Result<()> {
        Ok(set_generic_password(SERVICE, id, password.as_bytes())?)
    }

    pub(super) fn delete(id: &str) -> Result<()> {
        match delete_generic_password(SERVICE, id) {
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            other => Ok(other?),
        }
    }
}

pub struct Store {
    path: PathBuf,
    pub profiles: Vec<Profile>,
}

fn demos() -> Vec<Profile> {
    use Engine::*;
    [
        (Mysql, "MySQL", 13306, "root"),
        (Mariadb, "MariaDB", 13307, "root"),
        (Sqlserver, "SQL Server", 11433, "sa"),
        (Postgresql, "PostgreSQL", 15432, "postgres"),
        (Redis, "Redis", 16379, ""),
        (RedisCluster, "Redis Cluster", 17000, ""),
        (Mongodb, "MongoDB", 27018, "root"),
    ]
    .into_iter()
    .map(|(engine, name, port, user)| Profile {
        id: format!("demo-{port}"),
        name: format!("Local {name}"),
        port,
        username: user.into(),
        database: if user.is_empty() { "0" } else { "quarry_demo" }.into(),
        read_only: false,
        tls: engine == Sqlserver,
        trust_cert: engine == Sqlserver,
        engine,
        ..Profile::default()
    })
    .collect()
}

pub fn validate(p: &Profile) -> Result<()> {
    ensure!(
        !p.name.trim().is_empty() && p.name.len() <= 256,
        "연결 이름을 입력하세요."
    );
    ensure!(
        p.port != 0
            && !p.host.is_empty()
            && !p.host.contains(['/', '\\', '@', '?', '#', ',', ';'])
            && !p.host.contains(char::is_whitespace),
        "호스트와 포트를 확인하세요. 호스트에는 주소만 입력하세요."
    );
    ensure!(!p.trust_cert || p.tls, "TLS 설정을 확인하세요.");
    Ok(())
}
fn same_endpoint(p: &Profile, other: &Profile) -> bool {
    p.engine == other.engine
        && p.host == other.host
        && p.port == other.port
        && p.username == other.username
        && p.tls == other.tls
        && p.trust_cert == other.trust_cert
        && p.auth_source == other.auth_source
}
impl Store {
    pub fn open(dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&dir)?;
        let path = dir.join("connections.json");
        let profiles = if path.try_exists()? {
            serde_json::from_slice(&fs::read(&path)?)?
        } else {
            vec![]
        };
        Ok(Self { path, profiles })
    }
    fn commit(&mut self, profiles: Vec<Profile>) -> Result<()> {
        let tmp = self.path.with_extension("tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&profiles)?)?;
        fs::rename(tmp, &self.path)?;
        self.profiles = profiles;
        Ok(())
    }
    pub fn add_demos(&mut self) -> Result<()> {
        let mut next = self.profiles.clone();
        next.extend(
            demos()
                .into_iter()
                .filter(|p| !self.profiles.iter().any(|a| a.id == p.id)),
        );
        self.commit(next)
    }
    pub fn find(&self, id: &str) -> Result<&Profile> {
        self.profiles
            .iter()
            .find(|p| p.id == id)
            .context("연결이 존재하지 않습니다.")
    }
    fn check_endpoint(&self, p: &Profile) -> Result<()> {
        let other = self.find(&p.id)?;
        ensure!(
            same_endpoint(p, other),
            "접속 정보가 변경되었습니다. 비밀번호를 다시 입력하거나 비밀번호 없음을 선택하세요."
        );
        Ok(())
    }
    pub fn password(&self, p: &Profile) -> Result<String> {
        if p.id.is_empty() {
            return Ok(String::new());
        }
        self.check_endpoint(p)?;
        if p.id.starts_with("demo-") {
            ensure!(
                demos().iter().any(|a| a.id == p.id && same_endpoint(p, a)),
                "로컬 데모 접속 정보가 일치하지 않습니다."
            );
            return Ok(if p.username.is_empty() {
                ""
            } else {
                "QuarryDev_2026!"
            }
            .into());
        }
        credentials::read(&p.id)
    }
    pub fn save(&mut self, mut p: Profile, password: Option<String>) -> Result<Profile> {
        validate(&p)?;
        let new = p.id.is_empty();
        if new {
            p.id = Uuid::new_v4().to_string()
        } else {
            self.find(&p.id)?;
            if password.is_none() || p.id.starts_with("demo-") {
                self.check_endpoint(&p)?
            }
        }
        let mut next = self.profiles.clone();
        if new {
            next.push(p.clone())
        } else {
            *next.iter_mut().find(|a| a.id == p.id).unwrap() = p.clone()
        }
        if let Some(pass) = password {
            ensure!(
                !p.id.starts_with("demo-"),
                "데모 연결의 비밀번호는 고정되어 있습니다."
            );
            if !pass.is_empty() {
                credentials::write(&p.id, &pass)?
            } else if !new {
                credentials::delete(&p.id)?
            }
        }
        self.commit(next)?;
        Ok(p)
    }
    pub fn remove(&mut self, id: &str) -> Result<()> {
        self.find(id)?;
        if !id.starts_with("demo-") {
            credentials::delete(id)?
        }
        self.commit(
            self.profiles
                .iter()
                .filter(|p| p.id != id)
                .cloned()
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn demo_profiles_are_scoped_and_persistent() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let mut s = Store::open(dir.clone()).unwrap();
        s.add_demos().unwrap();
        s.add_demos().unwrap();
        assert_eq!(s.profiles.len(), 7);
        let mut p = s.profiles[0].clone();
        assert!(s.password(&p).is_ok());
        p.host = "example.com".into();
        assert!(s.password(&p).is_err());
        assert!(s.save(p, None).is_err());
        s.remove("demo-13306").unwrap();
        assert_eq!(Store::open(dir.clone()).unwrap().profiles.len(), 6);
        assert!(!fs::read_to_string(s.path).unwrap().contains("QuarryDev"));
        fs::remove_dir_all(dir).unwrap();
    }
}
