//! One local, per-user Windows Credential Manager entry per connection.
use super::SERVICE;
use anyhow::{Context, Result, ensure};
use std::{io, ptr, slice};
use windows_sys::Win32::{
    Foundation::ERROR_NOT_FOUND,
    Security::Credentials::{
        CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW,
        CredDeleteW, CredFree, CredReadW, CredWriteW,
    },
};

fn target(id: &str) -> Result<Vec<u16>> {
    ensure!(!id.contains('\0'), "연결 ID를 확인하세요.");
    Ok(format!("{SERVICE}/{id}\0").encode_utf16().collect())
}

// A passwordless profile has no entry. Other errors, including an unavailable
// user session, must never silently turn a saved password into an empty one.
fn allow_missing() -> Result<()> {
    let err = io::Error::last_os_error();
    if err.raw_os_error() == Some(ERROR_NOT_FOUND as i32) {
        Ok(())
    } else {
        Err(err).context("Windows 자격 증명 관리자에 접근하지 못했습니다.")
    }
}

pub(super) fn read(id: &str) -> Result<String> {
    let name = target(id)?;
    let mut entry = ptr::null_mut();
    // SAFETY: name is NUL-terminated and entry is a writable out parameter.
    if unsafe { CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut entry) } == 0 {
        allow_missing()?;
        return Ok(String::new());
    }
    // SAFETY: CredReadW returns one allocation containing both the credential
    // and its blob. Copy the bytes before freeing it, including on invalid UTF-8.
    let bytes = unsafe {
        let len = (*entry).CredentialBlobSize as usize;
        let bytes = if len == 0 {
            Vec::new()
        } else {
            slice::from_raw_parts((*entry).CredentialBlob, len).to_vec()
        };
        CredFree(entry.cast());
        bytes
    };
    String::from_utf8(bytes).context("저장된 비밀번호를 읽을 수 없습니다. 다시 입력하세요.")
}

pub(super) fn write(id: &str, password: &str) -> Result<()> {
    ensure!(
        password.len() <= CRED_MAX_CREDENTIAL_BLOB_SIZE as usize,
        "Windows에 저장할 수 있는 비밀번호는 UTF-8 기준 최대 {CRED_MAX_CREDENTIAL_BLOB_SIZE}바이트입니다."
    );
    let mut name = target(id)?;
    let entry = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: name.as_mut_ptr(),
        CredentialBlobSize: password.len() as u32,
        CredentialBlob: password.as_ptr().cast_mut(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // SAFETY: CredWriteW only reads the buffers; both live through the call.
    if unsafe { CredWriteW(&entry, 0) } == 0 {
        return Err(io::Error::last_os_error())
            .context("Windows에 비밀번호를 저장하지 못했습니다.");
    }
    Ok(())
}

pub(super) fn delete(id: &str) -> Result<()> {
    let name = target(id)?;
    // SAFETY: name is NUL-terminated and lives through the call.
    if unsafe { CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
        allow_missing()?;
    }
    Ok(())
}
