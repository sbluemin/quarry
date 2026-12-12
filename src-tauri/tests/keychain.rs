//! Uses a fresh UUID and a disposable test secret. Never opens saved profiles.
use dbtool_lib::{model::Profile, store::Store};
use std::fs;
use uuid::Uuid;
#[test]
#[ignore = "Requires an unlocked macOS login keychain"]
fn keychain_roundtrip() -> anyhow::Result<()> {
    let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let mut store = Store::open(dir.clone())?;
    let secret = Uuid::new_v4().to_string();
    let p = store.save(
        Profile {
            name: "quarry-credential-roundtrip".into(),
            ..Default::default()
        },
        Some(secret.clone()),
    )?;
    let loaded = Store::open(dir.clone())?.password(&p);
    let mut changed = p.clone();
    changed.host = "example.invalid".into();
    let refused = store.password(&changed).is_err();
    let file = fs::read_to_string(dir.join("connections.json"));
    store.remove(&p.id)?;
    fs::remove_dir_all(dir)?;
    assert!(refused);
    assert!(!file?.contains(&secret));
    assert!(loaded? == secret);
    Ok(())
}
