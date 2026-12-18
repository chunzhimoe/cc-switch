//! 应用自更新的版本来源：fork 自己的 GitHub Releases（`chunzhimoe/cc-switch`），含 prerelease。
//!
//! 上游 Tauri updater 指向 farion1231 的签名端点；fork 的发布不签名、且以 prerelease 形式发出
//! （`/releases/latest` 永远停在旧版），所以这里直接读 GitHub API 列发布、按版本号挑最新，
//! 安装包先走 GitHub 下载代理、失败再回退直连。包没有签名可验，完整性靠发布资产自带的
//! sha256 摘要核对。

use serde::Serialize;
use sha2::{Digest, Sha256};

/// fork 的发布仓库。
pub const RELEASE_REPO: &str = "chunzhimoe/cc-switch";
/// GitHub 文件下载代理：把完整的 github.com 下载地址拼在后面（只代理 github.com，不代理 API）。
pub const GITHUB_DOWNLOAD_PROXY: &str = "https://gh.lovemoe.net/";
/// 发布页（prerelease 不在 `/latest` 里，手动下载都落到列表页）。
pub const RELEASES_PAGE: &str = "https://github.com/chunzhimoe/cc-switch/releases";

/// 一个可安装（或可跳转）的发布版本。`download_url` 是 github.com 原始地址，代理在下载时拼。
#[derive(Debug, Clone, PartialEq)]
pub struct ReleaseUpdate {
    pub version: String,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub asset_name: String,
    pub download_url: String,
    pub size: u64,
    pub sha256: String,
}

/// 「有新版」的轻量信息：不要求本机架构的安装包存在，用于 macOS/Linux 跳发布页手动下载。
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseUpdateInfo {
    pub version: String,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub release_url: String,
}

/// 手写版本号：`MAJOR.MINOR.PATCH`，可选 `-pre` 后缀；解析不了的 tag 跳过。
#[derive(Debug, Clone, PartialEq, Eq)]
struct Version {
    core: [u64; 3],
    pre: Option<String>,
}

fn parse_version(tag: &str) -> Option<Version> {
    let tag = tag.trim().trim_start_matches('v');
    let (core, pre) = match tag.split_once('-') {
        Some((core, pre)) => (core, Some(pre.to_string())),
        None => (tag, None),
    };
    let mut parts = core.split('.');
    let mut nums = [0u64; 3];
    for slot in &mut nums {
        *slot = parts.next()?.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some(Version { core: nums, pre })
}

/// 数字核心先比；同核心时有预发布后缀的排在正式版后面；两个后缀按字符串比。
fn version_cmp(a: &Version, b: &Version) -> std::cmp::Ordering {
    a.core.cmp(&b.core).then_with(|| match (&a.pre, &b.pre) {
        (None, None) => std::cmp::Ordering::Equal,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (Some(_), None) => std::cmp::Ordering::Less,
        (Some(pa), Some(pb)) => pa.cmp(pb),
    })
}

/// 从 GitHub API 的 release JSON 里抽出需要的字段。
struct ReleaseEntry {
    tag: String,
    version: Version,
    notes: Option<String>,
    pub_date: Option<String>,
    assets: Vec<serde_json::Value>,
}

fn parse_release(value: &serde_json::Value) -> Option<ReleaseEntry> {
    if value
        .get("draft")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let tag = value.get("tag_name")?.as_str()?.to_string();
    let version = parse_version(&tag)?;
    let notes = value
        .get("body")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let pub_date = value
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let assets = value
        .get("assets")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    Some(ReleaseEntry {
        tag,
        version,
        notes,
        pub_date,
        assets,
    })
}

fn parse_releases(releases_json: &[serde_json::Value]) -> Vec<ReleaseEntry> {
    let mut entries: Vec<ReleaseEntry> = releases_json.iter().filter_map(parse_release).collect();
    entries.sort_by(|a, b| version_cmp(&a.version, &b.version));
    entries
}

/// 比当前版本新的最高版本（含 prerelease，跳过 draft 和解析不了的 tag）。
fn newest_newer_than<'a>(
    entries: &'a [ReleaseEntry],
    current_version: &str,
) -> Option<&'a ReleaseEntry> {
    let current = parse_version(current_version)?;
    entries
        .iter()
        .rev()
        .find(|entry| version_cmp(&entry.version, &current) == std::cmp::Ordering::Greater)
}

fn release_url(tag: &str) -> String {
    format!("https://github.com/{RELEASE_REPO}/releases/tag/{tag}")
}

/// 「有没有新版」：只看版本号，不要求安装包。返回 None 表示已是最新（或当前版本号解析不了）。
pub fn latest_version(
    releases_json: &[serde_json::Value],
    current_version: &str,
) -> Option<ReleaseUpdateInfo> {
    let entries = parse_releases(releases_json);
    let entry = newest_newer_than(&entries, current_version)?;
    Some(ReleaseUpdateInfo {
        version: entry.tag.trim_start_matches('v').to_string(),
        notes: entry.notes.clone(),
        pub_date: entry.pub_date.clone(),
        release_url: release_url(&entry.tag),
    })
}

/// 当前机器的 Windows MSI 架构参数（`x86_64` / `aarch64`）。
#[cfg(target_os = "windows")]
pub fn windows_msi_arch() -> Option<&'static str> {
    Some(std::env::consts::ARCH)
}

/// 当前机器的 Windows MSI 架构参数；非 Windows 返回 None —— 这些机器上没有可自动安装的
/// 资产（`std::env::consts::ARCH` 在 macOS 上也是 `aarch64`，单看架构会错配 Windows arm64 的包）。
#[cfg(not(target_os = "windows"))]
pub fn windows_msi_arch() -> Option<&'static str> {
    None
}

/// Windows MSI 资产名：x64 无后缀，arm64 带 `-arm64`；其它平台没有可自动安装的资产。
fn msi_asset_name(version: &str, arch: &str) -> Option<String> {
    let suffix = match arch {
        "x86_64" => "",
        "aarch64" => "-arm64",
        _ => return None,
    };
    Some(format!("CC-Switch-v{version}-Windows{suffix}.msi"))
}

fn asset_sha256(asset: &serde_json::Value) -> Option<String> {
    asset
        .get("digest")
        .and_then(|v| v.as_str())
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .map(str::to_string)
}

/// 挑一个可自动安装的更新：严格新于当前版本的最高版本，且本机架构的 MSI 资产齐全
/// （带 sha256 摘要）。资产不齐时向更低版本继续找是不允许的——那会装回旧版。
pub fn select_update(
    releases_json: &[serde_json::Value],
    current_version: &str,
    arch: &str,
) -> Option<ReleaseUpdate> {
    let entries = parse_releases(releases_json);
    let entry = newest_newer_than(&entries, current_version)?;
    let version = entry.tag.trim_start_matches('v').to_string();
    let asset_name = msi_asset_name(&version, arch)?;
    let asset = entry
        .assets
        .iter()
        .find(|asset| asset.get("name").and_then(|v| v.as_str()) == Some(asset_name.as_str()))?;
    let sha256 = asset_sha256(asset)?;
    let download_url = asset
        .get("browser_download_url")
        .and_then(|v| v.as_str())
        .map(str::to_string)?;
    let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
    Some(ReleaseUpdate {
        version,
        notes: entry.notes.clone(),
        pub_date: entry.pub_date.clone(),
        asset_name,
        download_url,
        size,
        sha256,
    })
}

/// 代理下载地址：完整 github.com 地址直接拼在代理前缀后。
pub fn proxied_download_url(download_url: &str) -> String {
    format!("{GITHUB_DOWNLOAD_PROXY}{download_url}")
}

/// 核对下载到的字节：长度和 sha256 都必须和发布时的摘要一致（没有签名可验，这是唯一完整性保证）。
pub fn verify_bytes(bytes: &[u8], size: u64, sha256: &str) -> Result<(), String> {
    if bytes.len() as u64 != size {
        return Err(format!(
            "安装包大小不符：期望 {size} 字节，实到 {} 字节",
            bytes.len()
        ));
    }
    let actual = format!("{:x}", Sha256::digest(bytes));
    if !actual.eq_ignore_ascii_case(sha256) {
        return Err(format!("安装包 sha256 不符：期望 {sha256}，实算 {actual}"));
    }
    Ok(())
}

/// 列出 fork 的发布（含 prerelease）。直连 GitHub API：代理不转发 api.github.com。
/// 未登录限额 60 次/小时/IP，后台 6 小时一次远在限额内。
pub async fn fetch_releases() -> Result<Vec<serde_json::Value>, String> {
    let url = format!("https://api.github.com/repos/{RELEASE_REPO}/releases?per_page=20");
    let response = crate::proxy::http_client::get()
        .get(&url)
        .header(
            "User-Agent",
            concat!("cc-switch/", env!("CARGO_PKG_VERSION")),
        )
        .header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("请求 GitHub 发布列表失败: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let detail: String = body.chars().take(200).collect();
        return Err(format!(
            "GitHub 发布列表请求返回 {status}{}",
            if detail.is_empty() {
                String::new()
            } else {
                format!(": {detail}")
            }
        ));
    }
    response
        .json::<Vec<serde_json::Value>>()
        .await
        .map_err(|e| format!("解析 GitHub 发布列表失败: {e}"))
}

/// 从单个地址流式下载并核对完整性。
async fn download_from(
    url: &str,
    update: &ReleaseUpdate,
    progress: &mut (dyn FnMut(u64, Option<u64>) + Send),
) -> Result<Vec<u8>, String> {
    use futures::StreamExt;
    let response = crate::proxy::http_client::get()
        .get(url)
        .header(
            "User-Agent",
            concat!("cc-switch/", env!("CARGO_PKG_VERSION")),
        )
        .timeout(std::time::Duration::from_secs(30 * 60))
        .send()
        .await
        .map_err(|e| format!("下载失败: {e}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("下载地址返回 {status}"));
    }
    let total = response.content_length().or(Some(update.size));
    let mut bytes = Vec::with_capacity(update.size as usize);
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("下载中断: {e}"))?;
        bytes.extend_from_slice(&chunk);
        progress(bytes.len() as u64, total);
    }
    verify_bytes(&bytes, update.size, &update.sha256)?;
    Ok(bytes)
}

/// 下载安装包：先走 GitHub 代理，任何失败（网络、非 2xx、大小或哈希不符）记录后直连重试一次。
pub async fn download(
    update: &ReleaseUpdate,
    mut progress: impl FnMut(u64, Option<u64>) + Send,
) -> Result<Vec<u8>, String> {
    let proxied = proxied_download_url(&update.download_url);
    let proxy_error = match download_from(&proxied, update, &mut progress).await {
        Ok(bytes) => return Ok(bytes),
        Err(e) => {
            log::warn!("经代理下载应用更新失败（{e}），回退直连 GitHub");
            e
        }
    };
    match download_from(&update.download_url, update, &mut progress).await {
        Ok(bytes) => Ok(bytes),
        Err(direct_error) => Err(format!(
            "代理下载失败（{proxy_error}），直连下载也失败（{direct_error}）"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(name: &str, size: u64, with_digest: bool) -> serde_json::Value {
        serde_json::json!({
            "name": name,
            "size": size,
            "browser_download_url": format!("https://github.com/chunzhimoe/cc-switch/releases/download/v4.0.61/{name}"),
            "digest": if with_digest { "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" } else { "" },
        })
    }

    fn release(
        tag: &str,
        draft: bool,
        prerelease: bool,
        assets: Vec<serde_json::Value>,
    ) -> serde_json::Value {
        serde_json::json!({
            "tag_name": tag,
            "draft": draft,
            "prerelease": prerelease,
            "body": format!("notes for {tag}"),
            "published_at": "2026-12-18T00:00:00Z",
            "assets": assets,
        })
    }

    fn fixture() -> Vec<serde_json::Value> {
        vec![
            release(
                "v4.0.61",
                false,
                true,
                vec![
                    asset("CC-Switch-v4.0.61-Windows.msi", 100, true),
                    asset("CC-Switch-v4.0.61-Windows-arm64.msi", 200, true),
                    asset("CC-Switch-v4.0.61-Windows-Portable.zip", 300, true),
                ],
            ),
            release(
                "v4.0.60",
                false,
                true,
                vec![asset("CC-Switch-v4.0.60-Windows.msi", 100, true)],
            ),
        ]
    }

    #[test]
    fn version_ordering_numeric_then_suffix() {
        let a = parse_version("v4.0.60").unwrap();
        let b = parse_version("4.0.61").unwrap();
        let beta = parse_version("v4.0.61-beta.1").unwrap();
        let beta2 = parse_version("v4.0.61-beta.2").unwrap();
        assert_eq!(version_cmp(&a, &b), std::cmp::Ordering::Less);
        assert_eq!(version_cmp(&beta, &b), std::cmp::Ordering::Less);
        assert_eq!(version_cmp(&b, &beta), std::cmp::Ordering::Greater);
        assert_eq!(version_cmp(&beta, &beta2), std::cmp::Ordering::Less);
        assert_eq!(version_cmp(&b, &b), std::cmp::Ordering::Equal);
    }

    #[test]
    fn unparsable_tags_are_skipped() {
        assert!(parse_version("latest").is_none());
        assert!(parse_version("v4.0").is_none());
        assert!(parse_version("v4.0.60.1").is_none());
        let releases = vec![
            release("not-a-version", false, false, vec![]),
            release(
                "v4.0.61",
                false,
                true,
                vec![asset("CC-Switch-v4.0.61-Windows.msi", 100, true)],
            ),
        ];
        let info = latest_version(&releases, "4.0.60").expect("v4.0.61 wins over garbage tag");
        assert_eq!(info.version, "4.0.61");
    }

    #[test]
    fn drafts_are_skipped_and_prereleases_included() {
        let releases = vec![
            release("v4.0.62", true, false, vec![]),
            release(
                "v4.0.61",
                false,
                true,
                vec![asset("CC-Switch-v4.0.61-Windows.msi", 100, true)],
            ),
        ];
        let info = latest_version(&releases, "4.0.60").expect("prerelease counts");
        assert_eq!(info.version, "4.0.61");
        assert_eq!(
            info.release_url,
            "https://github.com/chunzhimoe/cc-switch/releases/tag/v4.0.61"
        );
    }

    #[test]
    fn no_update_when_newest_is_not_newer() {
        let releases = fixture();
        assert!(latest_version(&releases, "4.0.61").is_none());
        assert!(latest_version(&releases, "4.0.62").is_none());
        assert!(select_update(&releases, "4.0.61", "x86_64").is_none());
    }

    #[test]
    fn asset_is_picked_per_arch() {
        let releases = fixture();
        let x64 = select_update(&releases, "4.0.60", "x86_64").expect("x64 msi");
        assert_eq!(x64.asset_name, "CC-Switch-v4.0.61-Windows.msi");
        assert_eq!(x64.size, 100);
        let arm = select_update(&releases, "4.0.60", "aarch64").expect("arm64 msi");
        assert_eq!(arm.asset_name, "CC-Switch-v4.0.61-Windows-arm64.msi");
        assert_eq!(arm.size, 200);
        assert_eq!(
            arm.download_url,
            "https://github.com/chunzhimoe/cc-switch/releases/download/v4.0.61/CC-Switch-v4.0.61-Windows-arm64.msi"
        );
        assert!(arm.notes.as_deref().is_some_and(|n| n.contains("4.0.61")));
    }

    #[test]
    fn missing_digest_or_asset_gives_no_installable_update() {
        let no_digest = vec![release(
            "v4.0.61",
            false,
            true,
            vec![asset("CC-Switch-v4.0.61-Windows.msi", 100, false)],
        )];
        assert!(select_update(&no_digest, "4.0.60", "x86_64").is_none());
        let no_asset = vec![release("v4.0.61", false, true, vec![])];
        assert!(select_update(&no_asset, "4.0.60", "x86_64").is_none());
        // 但「有新版」仍然成立：macOS/Linux 可以手动去发布页下
        assert!(latest_version(&no_asset, "4.0.60").is_some());
    }

    #[test]
    fn proxy_url_wraps_the_full_github_url() {
        assert_eq!(
            proxied_download_url("https://github.com/chunzhimoe/cc-switch/releases/download/v4.0.61/x.msi"),
            "https://gh.lovemoe.net/https://github.com/chunzhimoe/cc-switch/releases/download/v4.0.61/x.msi"
        );
    }

    #[test]
    fn verify_bytes_rejects_size_and_hash_mismatch() {
        let bytes = b"hello";
        let good = format!("{:x}", Sha256::digest(bytes));
        assert!(verify_bytes(bytes, 5, &good).is_ok());
        assert!(verify_bytes(bytes, 6, &good).is_err());
        assert!(verify_bytes(bytes, 5, "0".repeat(64).as_str()).is_err());
    }
}
