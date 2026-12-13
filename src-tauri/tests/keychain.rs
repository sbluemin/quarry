//! Uses a fresh UUID and a disposable test secret. Never opens saved profiles.
use dbtool_lib::{model::Profile, store::Store};
use std::fs;
use uuid::Uuid;
#[test]
#[ignore = "Requires access to the signed-in user's credential store"]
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
    let refused = store.password(&changed).is_err() && store.save(changed, None).is_err();
    let mut renamed = p.clone();
    renamed.name.push_str("-renamed");
    store.save(renamed.clone(), None)?;
    let retained = store.password(&renamed);

    let updated = format!("암호🔑-{}", Uuid::new_v4());
    store.save(renamed.clone(), Some(updated.clone()))?;
    #[cfg(windows)]
    let rejected = store.save(renamed.clone(), Some("a".repeat(2561))).is_err();
    let reopened = Store::open(dir.clone())?;
    let rotated = reopened.password(&renamed);
    let file = fs::read_to_string(dir.join("connections.json"));

    store.save(renamed.clone(), Some(String::new()))?;
    let cleared = store.password(&renamed);
    store.save(renamed.clone(), Some(String::new()))?;
    store.save(renamed.clone(), Some(updated.clone()))?;
    store.remove(&p.id)?;
    // A separate store still knows the endpoint, but must see the deletion.
    let deleted = reopened.password(&renamed);
    fs::remove_dir_all(dir)?;
    assert!(refused);
    let file = file?;
    assert!(!file.contains(&secret) && !file.contains(&updated));
    assert!(loaded? == secret);
    assert!(retained? == secret);
    #[cfg(windows)]
    assert!(rejected);
    assert!(rotated? == updated);
    assert!(cleared?.is_empty() && deleted?.is_empty());
    Ok(())
}
