//! Passive NSIS can force-close processes that use the executable. Query the
//! same Restart Manager resource first, without asking it to stop anything.
use super::{Failure, Result};
use std::{os::windows::ffi::OsStrExt, ptr::null};
use windows_sys::Win32::{
    Foundation::{ERROR_MORE_DATA, ERROR_SUCCESS},
    System::RestartManager::{
        CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmCritical, RmEndSession, RmGetList,
        RmRegisterResources, RmStartSession,
    },
};

struct Session(u32);
impl Drop for Session {
    fn drop(&mut self) {
        // SAFETY: owned handle returned by a successful RmStartSession.
        unsafe {
            RmEndSession(self.0);
        }
    }
}

fn blocks_update(info: &RM_PROCESS_INFO) -> bool {
    if info.Process.dwProcessId == std::process::id() {
        return false;
    }
    // On Windows on Arm the translation cache holds the x64 image until
    // Quarry exits. It appears alongside us even with no other Quarry open.
    let service = info
        .strServiceShortName
        .iter()
        .copied()
        .take_while(|c| *c != 0);
    !(info.ApplicationType == RmCritical && service.eq("XtaCache".encode_utf16()))
}

pub(super) fn ensure_unused() -> Result<()> {
    let path: Vec<u16> = std::env::current_exe()
        .map_err(|_| Failure::Install)?
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect();
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    let mut handle = 0;
    // SAFETY: the session key buffer includes the required terminator.
    if unsafe { RmStartSession(&mut handle, 0, key.as_mut_ptr()) } != ERROR_SUCCESS {
        return Err(Failure::Install);
    }
    let session = Session(handle);
    // SAFETY: one live, null-terminated file path and no process/service arrays.
    if unsafe { RmRegisterResources(session.0, 1, &path.as_ptr(), 0, null(), 0, null()) }
        != ERROR_SUCCESS
    {
        return Err(Failure::Install);
    }
    // Room for this process plus the OS translation service. The caller retries
    // in fresh sessions while cooperative MCP servers release this image.
    // Never force-close an owner that remains after the deadline.
    let mut owners = [RM_PROCESS_INFO::default(); 2];
    let (mut needed, mut count, mut reasons) = (0, owners.len() as u32, 0);
    // SAFETY: count is the number of initialized records in owners.
    match unsafe {
        RmGetList(
            session.0,
            &mut needed,
            &mut count,
            owners.as_mut_ptr(),
            &mut reasons,
        )
    } {
        ERROR_SUCCESS if !owners[..count as usize].iter().any(blocks_update) => Ok(()),
        ERROR_MORE_DATA | ERROR_SUCCESS => Err(Failure::InUse),
        _ => Err(Failure::Install),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_current_app_and_the_translation_service_can_release_together() {
        let mut owner = RM_PROCESS_INFO::default();
        owner.Process.dwProcessId = std::process::id();
        assert!(!blocks_update(&owner));
        owner.Process.dwProcessId = 0;
        assert!(blocks_update(&owner));
        for (slot, c) in owner
            .strServiceShortName
            .iter_mut()
            .zip("XtaCache".encode_utf16())
        {
            *slot = c;
        }
        assert!(blocks_update(&owner));
        owner.ApplicationType = RmCritical;
        assert!(!blocks_update(&owner));
        owner.strServiceShortName[8] = b'2' as u16;
        assert!(blocks_update(&owner));
    }
}
