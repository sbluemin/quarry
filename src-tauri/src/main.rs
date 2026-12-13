#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp")) {
        if let Err(error) = dbtool_lib::mcp::run() {
            eprintln!("Quarry MCP: {error:#}");
            std::process::exit(1);
        }
    } else {
        dbtool_lib::launch()
    }
}
