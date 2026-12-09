// 在 Windows 上始终不弹出控制台窗口（含 debug 打包），避免启动时附带 cmd 黑窗口。
// 日志仍经 tracing 输出（dev 终端可见），不影响调试。DO NOT REMOVE!!
#![cfg_attr(windows, windows_subsystem = "windows")]

fn main() {
    purenote_lib::run()
}
