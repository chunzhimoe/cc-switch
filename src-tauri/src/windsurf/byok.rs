use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::config::{atomic_write_private, get_app_config_dir, stage_write};
use crate::error::AppError;

const MAX_BYTES: u64 = 8 * 1024 * 1024;
const SNAPSHOT: &str = "devin_fusion_byok.json";
const PRE_RESTORE: &str = "devin_fusion_byok_before_restore.json";
const PRE_EDIT: &str = "devin_fusion_byok_before_edit.json";
static WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ByokStatus {
    path: String,
    local_exists: bool,
    enabled: Option<bool>,
    provider_count: Option<usize>,
    has_snapshot: bool,
}

#[derive(Serialize)]
pub struct ByokEditDocument {
    text: String,
    revision: String,
}

fn config_under(profile: &Path) -> PathBuf {
    profile
        .join("User")
        .join("globalStorage")
        .join("local.devin-fusion-byok")
        .join("config.json")
}

fn pick_path_or(profiles: &[PathBuf], fallback: &Path) -> PathBuf {
    let paths = || profiles.iter().map(|profile| config_under(profile));
    paths()
        .find(|path| path.is_file())
        .or_else(|| paths().find(|path| path.parent().is_some_and(Path::is_dir)))
        .unwrap_or_else(|| config_under(fallback))
}

pub(crate) fn config_path() -> Result<PathBuf, AppError> {
    let profiles = super::paths::user_data_candidates()?;
    let fallback = profiles
        .first()
        .ok_or_else(|| AppError::Config("No Devin/Windsurf profile".into()))?;
    Ok(pick_path_or(&profiles, fallback))
}

pub(crate) fn config_path_checked(expected_path: &str) -> Result<PathBuf, AppError> {
    let path = config_path()?;
    if path.to_string_lossy() != expected_path {
        return Err(AppError::localized(
            "windsurf.byok.pathChanged",
            "Devin Fusion BYOK 配置路径已改变，请刷新后重试",
            "The Devin Fusion BYOK config path changed; refresh and try again",
        ));
    }
    Ok(path)
}

fn invalid_config(path: &Path) -> AppError {
    AppError::localized(
        "windsurf.byok.invalid",
        format!("Devin Fusion BYOK 配置无效：{}", path.display()),
        format!(
            "Invalid Devin Fusion BYOK configuration: {}",
            path.display()
        ),
    )
}

pub(crate) fn missing_config(path: &Path) -> AppError {
    AppError::localized(
        "windsurf.byok.missing",
        format!("未找到 Devin Fusion BYOK 配置：{}", path.display()),
        format!(
            "Devin Fusion BYOK configuration not found: {}",
            path.display()
        ),
    )
}

fn read_bytes(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => {
            return Err(AppError::InvalidInput(format!(
                "Not a regular file: {}",
                path.display()
            )));
        }
        Ok(_) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(AppError::io(path, error)),
    }

    let mut data = Vec::new();
    File::open(path)
        .map_err(|error| AppError::io(path, error))?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(|error| AppError::io(path, error))?;
    if data.len() as u64 > MAX_BYTES {
        return Err(AppError::InvalidInput(
            "Devin Fusion BYOK config exceeds 8 MiB".into(),
        ));
    }
    Ok(Some(data))
}

fn parse(bytes: &[u8], path: &Path) -> Result<Value, AppError> {
    let value: Value = serde_json::from_slice(bytes).map_err(|_| invalid_config(path))?;
    if value.get("providers").and_then(Value::as_array).is_none() {
        return Err(invalid_config(path));
    }
    Ok(value)
}

fn require_bytes(path: &Path) -> Result<Vec<u8>, AppError> {
    read_bytes(path)?.ok_or_else(|| missing_config(path))
}

fn revision(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn edit_document_at(path: &Path) -> Result<ByokEditDocument, AppError> {
    let bytes = require_bytes(path)?;
    let revision = revision(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| invalid_config(path))?;
    Ok(ByokEditDocument { text, revision })
}

fn edit_conflict() -> AppError {
    AppError::localized(
        "windsurf.byok.editConflict",
        "Devin Fusion BYOK 配置已被其他程序修改。请先复制需要保留的改动，再关闭编辑器重新打开。",
        "The Devin Fusion BYOK config was changed by another program. Copy any edits you want to keep, then close and reopen the editor.",
    )
}

fn edit_at(
    path: &Path,
    storage: &Path,
    expected_revision: &str,
    text: &str,
) -> Result<(), AppError> {
    let data = text.as_bytes();
    if data.len() as u64 > MAX_BYTES {
        return Err(AppError::InvalidInput(
            "Devin Fusion BYOK config exceeds 8 MiB".into(),
        ));
    }
    parse(data, path)?;
    let current = require_bytes(path)?;
    if revision(&current) != expected_revision {
        return Err(edit_conflict());
    }
    if current == data {
        return Ok(());
    }
    let staged = stage_write(path, data, Some(0o600), false)?;
    let ready = atomic_write_private(&storage.join(PRE_EDIT), &current).and_then(|()| {
        if require_bytes(path)? != current {
            return Err(edit_conflict());
        }
        Ok(())
    });
    if let Err(error) = ready {
        staged.discard();
        return Err(error);
    }
    staged.commit()
}

fn is_enabled(document: &Value) -> bool {
    document.get("enabled").and_then(Value::as_bool) != Some(false)
}

fn status_at(path: &Path, storage: &Path) -> Result<ByokStatus, AppError> {
    let data = read_bytes(path)?;
    let parsed = data.as_deref().map(|bytes| parse(bytes, path));
    let (enabled, provider_count) = match parsed {
        Some(Ok(document)) => (
            Some(is_enabled(&document)),
            document
                .get("providers")
                .and_then(Value::as_array)
                .map(|providers| providers.len()),
        ),
        Some(Err(_)) | None => (None, None),
    };

    Ok(ByokStatus {
        path: path.to_string_lossy().to_string(),
        local_exists: data.is_some(),
        enabled,
        provider_count,
        has_snapshot: storage.join(SNAPSHOT).is_file(),
    })
}

pub(crate) fn status() -> Result<ByokStatus, AppError> {
    status_at(&config_path()?, &get_app_config_dir())
}

fn snapshot_at(path: &Path, storage: &Path) -> Result<(), AppError> {
    let data = require_bytes(path)?;
    parse(&data, path)?;
    atomic_write_private(&storage.join(SNAPSHOT), &data)
}

fn restore_at(path: &Path, storage: &Path) -> Result<(), AppError> {
    let snapshot_path = storage.join(SNAPSHOT);
    let data = require_bytes(&snapshot_path)?;
    parse(&data, &snapshot_path)?;

    let _parent = path.parent().filter(|parent| parent.is_dir()).ok_or_else(|| {
        AppError::localized(
            "windsurf.byok.parentMissing",
            format!(
                "Devin Fusion BYOK 配置目录不存在，请先在 Devin/Windsurf 中初始化扩展：{}",
                path.display()
            ),
            format!(
                "The Devin Fusion BYOK config directory is missing; initialize the extension in Devin/Windsurf first: {}",
                path.display()
            ),
        )
    })?;
    if let Some(current) = read_bytes(path)? {
        if current == data {
            return Ok(());
        }
        atomic_write_private(&storage.join(PRE_RESTORE), &current)?;
    }
    atomic_write_private(path, &data)
}

fn set_enabled_at(path: &Path, enabled: bool) -> Result<(), AppError> {
    let data = require_bytes(path)?;
    let mut document = parse(&data, path)?;
    if is_enabled(&document) == enabled {
        return Ok(());
    }
    document["enabled"] = Value::Bool(enabled);
    let bytes = serde_json::to_vec_pretty(&document)
        .map_err(|source| AppError::JsonSerialize { source })?;
    atomic_write_private(path, &bytes)
}

pub(crate) fn snapshot(expected_path: &str) -> Result<(), AppError> {
    let _guard = WRITE_LOCK.lock()?;
    let storage = get_app_config_dir();
    snapshot_at(&config_path_checked(expected_path)?, &storage)
}

pub(crate) fn restore(expected_path: &str) -> Result<(), AppError> {
    let _guard = WRITE_LOCK.lock()?;
    let storage = get_app_config_dir();
    restore_at(&config_path_checked(expected_path)?, &storage)
}

pub(crate) fn set_enabled(expected_path: &str, enabled: bool) -> Result<(), AppError> {
    let _guard = WRITE_LOCK.lock()?;
    set_enabled_at(&config_path_checked(expected_path)?, enabled)
}

pub(crate) fn edit_document(expected_path: &str) -> Result<ByokEditDocument, AppError> {
    edit_document_at(&config_path_checked(expected_path)?)
}

pub(crate) fn save_edit(
    expected_path: &str,
    expected_revision: &str,
    text: &str,
) -> Result<(), AppError> {
    let _guard = WRITE_LOCK.lock()?;
    edit_at(
        &config_path_checked(expected_path)?,
        &get_app_config_dir(),
        expected_revision,
        text,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn write_config(root: &Path, bytes: &[u8]) -> PathBuf {
        let path = root.join("config.json");
        fs::write(&path, bytes).expect("write config");
        path
    }

    fn valid_config() -> &'static [u8] {
        br#"{"providers":[{"id":"one","apiKey":"fake-key","custom":true}],"models":{"x":1},"presets":[],"keys":{"nested":"kept"}}"#
    }

    #[test]
    fn snapshot_round_trips_exact_bytes_with_unknown_fields() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        let storage = temp.path().join("storage");
        fs::create_dir_all(&live_dir).expect("live dir");
        fs::create_dir_all(&storage).expect("storage dir");
        let live = write_config(&live_dir, valid_config());

        snapshot_at(&live, &storage).expect("snapshot");

        assert_eq!(
            fs::read(storage.join(SNAPSHOT)).expect("read snapshot"),
            valid_config()
        );
    }

    #[test]
    fn restore_saves_existing_live_bytes_before_overwriting() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        let storage = temp.path().join("storage");
        fs::create_dir_all(&live_dir).expect("live dir");
        fs::create_dir_all(&storage).expect("storage dir");
        let live = write_config(&live_dir, b"corrupt but recoverable live bytes");
        fs::write(storage.join(SNAPSHOT), valid_config()).expect("write snapshot");

        restore_at(&live, &storage).expect("restore");

        assert_eq!(fs::read(&live).expect("read live"), valid_config());
        assert_eq!(
            fs::read(storage.join(PRE_RESTORE)).expect("read pre-restore"),
            b"corrupt but recoverable live bytes"
        );
    }

    #[test]
    fn corrupt_snapshot_leaves_live_bytes_unchanged() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        let storage = temp.path().join("storage");
        fs::create_dir_all(&live_dir).expect("live dir");
        fs::create_dir_all(&storage).expect("storage dir");
        let live = write_config(&live_dir, valid_config());
        fs::write(storage.join(SNAPSHOT), b"not json").expect("write snapshot");

        assert!(restore_at(&live, &storage).is_err());

        assert_eq!(fs::read(&live).expect("read live"), valid_config());
        assert!(!storage.join(PRE_RESTORE).exists());
    }

    #[test]
    fn set_enabled_updates_only_flag_and_preserves_secrets_and_unknown_fields() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        fs::create_dir_all(&live_dir).expect("live dir");
        let live = write_config(&live_dir, valid_config());

        set_enabled_at(&live, false).expect("disable");

        let updated: Value =
            serde_json::from_slice(&fs::read(&live).expect("read live")).expect("updated json");
        assert_eq!(updated.get("enabled").and_then(Value::as_bool), Some(false));
        assert_eq!(
            updated["providers"][0]
                .get("apiKey")
                .and_then(Value::as_str),
            Some("fake-key")
        );
        assert_eq!(
            updated["providers"][0]
                .get("custom")
                .and_then(Value::as_bool),
            Some(true)
        );
        assert!(updated.get("models").is_some());
        assert!(updated.get("presets").is_some());
        assert!(updated.get("keys").is_some());

        let before = fs::read(&live).expect("read live before no-op");
        set_enabled_at(&live, false).expect("disable no-op");
        assert_eq!(fs::read(&live).expect("read live after no-op"), before);
    }

    #[test]
    fn edit_can_repair_malformed_config_and_save_original_bytes() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        let storage = temp.path().join("storage");
        fs::create_dir_all(&live_dir).expect("live dir");
        fs::create_dir_all(&storage).expect("storage dir");
        let live = write_config(&live_dir, b"{");

        let document = edit_document_at(&live).expect("edit document");
        edit_at(
            &live,
            &storage,
            &document.revision,
            std::str::from_utf8(valid_config()).expect("valid utf8"),
        )
        .expect("repair edit");

        assert_eq!(fs::read(&live).expect("read live"), valid_config());
        assert_eq!(
            fs::read(storage.join(PRE_EDIT)).expect("read pre-edit"),
            b"{"
        );
    }

    #[test]
    fn invalid_or_stale_edit_does_not_overwrite_live_config() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        let storage = temp.path().join("storage");
        fs::create_dir_all(&live_dir).expect("live dir");
        fs::create_dir_all(&storage).expect("storage dir");
        let live = write_config(&live_dir, valid_config());
        let document = edit_document_at(&live).expect("edit document");

        assert!(edit_at(&live, &storage, &document.revision, "{").is_err());
        assert!(edit_at(&live, &storage, &document.revision, r#"{"foo":[]}"#).is_err());
        assert_eq!(fs::read(&live).expect("read live"), valid_config());

        let external = br#"{"providers":[],"external":true}"#;
        fs::write(&live, external).expect("write external config");
        let error = edit_at(
            &live,
            &storage,
            &document.revision,
            std::str::from_utf8(valid_config()).expect("valid utf8"),
        )
        .expect_err("stale edit must conflict");

        assert!(matches!(
            error,
            AppError::Localized {
                key: "windsurf.byok.editConflict",
                ..
            }
        ));
        assert_eq!(fs::read(&live).expect("read live"), external);
        assert!(!storage.join(PRE_EDIT).exists());
    }

    #[test]
    fn malformed_status_has_none_fields_and_missing_config_creates_no_snapshot() {
        let temp = tempdir().expect("tempdir");
        let live_dir = temp.path().join("live");
        let storage = temp.path().join("storage");
        fs::create_dir_all(&live_dir).expect("live dir");
        fs::create_dir_all(&storage).expect("storage dir");
        let malformed = write_config(&live_dir, b"{");

        let status = status_at(&malformed, &storage).expect("status");
        assert!(status.local_exists);
        assert_eq!(status.enabled, None);
        assert_eq!(status.provider_count, None);
        assert!(!status.has_snapshot);

        let missing = live_dir.join("missing.json");
        assert!(snapshot_at(&missing, &storage).is_err());
        assert!(!storage.join(SNAPSHOT).exists());
    }

    #[test]
    fn pick_path_respects_candidate_order_and_fallback() {
        let temp = tempdir().expect("tempdir");
        let first = temp.path().join("Devin");
        let second = temp.path().join("Windsurf");
        let candidates = vec![first.clone(), second.clone()];

        assert_eq!(
            pick_path_or(&candidates, &first),
            config_under(&first),
            "no installed extension falls back to the first candidate"
        );

        fs::create_dir_all(config_under(&second).parent().expect("parent"))
            .expect("create second parent");
        fs::write(config_under(&second), valid_config()).expect("second config");
        assert_eq!(pick_path_or(&candidates, &first), config_under(&second));

        fs::create_dir_all(config_under(&first).parent().expect("parent"))
            .expect("create first parent");
        assert_eq!(
            pick_path_or(&candidates, &first),
            config_under(&second),
            "an initialized first candidate without config does not beat a real second config"
        );
        fs::write(config_under(&first), valid_config()).expect("first config");
        assert_eq!(pick_path_or(&candidates, &first), config_under(&first));
    }
}
