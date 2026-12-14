//! Passive NSIS can force-close processes that use the executable. Query the
//! same Restart Manager resource first, without asking it to stop anything.
use super::{Failure, Result};
use std::{os::windows::ffi::OsStrExt, ptr::null};
use windows_sys::Win32::{
    Foundation::{ERROR_MORE_DATA, ERROR_SUCCESS},
    System::RestartManager::{
        CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmEndSession, RmGetList, RmRegisterResources,
        RmStartSession,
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
    // Only this process is allowed. We don't need names or a second call
    // when more than one process is using the file.
    let mut info = RM_PROCESS_INFO::default();
    let (mut needed, mut count, mut reasons) = (0, 1, 0);
    // SAFETY: count matches the single initialized record passed to RmGetList.
    match unsafe { RmGetList(session.0, &mut needed, &mut count, &mut info, &mut reasons) } {
        ERROR_SUCCESS if count == 0 || info.Process.dwProcessId == std::process::id() => Ok(()),
        ERROR_MORE_DATA | ERROR_SUCCESS => Err(Failure::InUse),
        _ => Err(Failure::Install),
    }
}
