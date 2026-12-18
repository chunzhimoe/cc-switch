//! MCP (Model Context Protocol) 服务器管理模块
//!
//! 本模块负责 MCP 服务器配置的验证、同步和导入导出。
//!
//! ## 模块结构
//!
//! - `validation` - 服务器配置验证
//! - `claude` - Claude MCP 同步和导入
//! - `codex` - Codex MCP 同步和导入（含 TOML 转换）
//! - `gemini` - Gemini MCP 同步和导入
//! - `opencode` - OpenCode MCP 同步和导入（含 local/remote 格式转换）
//! - `hermes` - Hermes MCP 同步和导入
//! - `omp` - Omp MCP 同步和导入
//! - `zcode` - ZCode MCP 同步和导入（标准 stdio 格式，直接透传）
//! - `windsurf` - Windsurf/Devin MCP 同步和导入
//! - `droid` - Factory Droid MCP 同步和导入（标准格式，启用状态是 `disabled`）

pub mod agy;
mod claude;
mod codex;
mod droid;
pub(crate) mod dsh;
mod gemini;
mod grokbuild;
mod hermes;
mod json_file;
pub(crate) mod omp;
mod opencode;
pub(crate) mod validation;
mod windsurf;

// 重新导出公共 API
pub use claude::{import_from_claude, remove_server_from_claude, sync_single_server_to_claude};
pub use codex::{import_from_codex, remove_server_from_codex, sync_single_server_to_codex};
pub use droid::{import_from_droid, remove_server_from_droid, sync_single_server_to_droid};
pub use gemini::{import_from_gemini, remove_server_from_gemini, sync_single_server_to_gemini};
pub use grokbuild::{
    import_from_grokbuild, remove_server_from_grokbuild, sync_single_server_to_grokbuild,
};
pub use hermes::{import_from_hermes, remove_server_from_hermes, sync_single_server_to_hermes};
pub use omp::{remove_server_from_omp, sync_single_server_to_omp};
pub use opencode::{
    import_from_opencode, remove_server_from_opencode, sync_single_server_to_opencode,
};
pub use windsurf::{
    get_windsurf_mcp_config_path, import_from_windsurf, remove_server_from_windsurf,
    replace_servers_in_windsurf, sync_single_server_to_windsurf,
};
pub use zcode::{import_from_zcode, remove_server_from_zcode, sync_single_server_to_zcode};

/// 导入范围：`None` 导入文件里的全部条目，`Some` 只导入列出的名字（MCP 页勾选导入）
pub(crate) type ImportSelection<'a> = Option<&'a std::collections::HashSet<String>>;

/// 这个名字不在勾选范围里，导入时整条跳过（连「已有同名、只勾上这个应用」也不做）
pub(crate) fn outside_selection(selection: ImportSelection<'_>, id: &str) -> bool {
    selection.is_some_and(|ids| !ids.contains(id))
}

pub(crate) mod codebuddy;
pub(crate) mod copilot;
pub(crate) mod kimi;
pub(crate) mod mcode;
pub(crate) mod pi;
pub(crate) mod workbuddy;
pub(crate) mod zcode;

pub mod qoder;
