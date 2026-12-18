import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";

export type UpdateChannel = "stable" | "beta";

export interface UpdateInfo {
  currentVersion: string;
  availableVersion: string;
  notes?: string;
  pubDate?: string;
  /** fork 发布页该版本的地址：装不了的机器（macOS/Linux/便携版）手动去这下 */
  releaseUrl?: string;
}

/** 自动更新在后台下好、等用户确认安装的版本（后端 `app_update::ReadyUpdate`）。 */
export interface ReadyUpdate {
  version: string;
  notes?: string | null;
}

/** 后端 `app_update::AutoUpdateStatus`。 */
export interface AutoUpdateStatus {
  /** 这台机器能不能自动安装（便携版、macOS、Linux 不行） */
  supported: boolean;
  /** 自动下载开关是否打开 */
  enabled: boolean;
  downloading: boolean;
  ready: ReadyUpdate | null;
  /** 有应用在用路由服务（重启会切断进行中的请求），随 refreshAutoUpdate 更新 */
  routingInUse: boolean;
}

/** 待安装版本变了的事件，载荷是 {@link ReadyUpdate}；null 表示下好的版本被撤回 */
export const UPDATE_READY_EVENT = "app-update-ready";

export interface CheckOptions {
  timeout?: number;
  channel?: UpdateChannel;
}

export async function getCurrentVersion(): Promise<string> {
  try {
    return await getVersion();
  } catch {
    return "";
  }
}

interface AppUpdateInfo {
  version: string;
  notes?: string | null;
  pubDate?: string | null;
  releaseUrl: string;
}

export async function checkForUpdate(
  _opts: CheckOptions = {},
): Promise<
  { status: "up-to-date" } | { status: "available"; info: UpdateInfo }
> {
  // 更新来源是 fork 的 GitHub Releases（含 prerelease），由后端 `check_app_update` 读取；
  // 不再走 Tauri updater 指向上游的签名端点。
  const update = await invoke<AppUpdateInfo | null>("check_app_update");

  if (!update) {
    return { status: "up-to-date" };
  }

  const info: UpdateInfo = {
    currentVersion: await getCurrentVersion(),
    availableVersion: update.version,
    notes: update.notes ?? undefined,
    pubDate: update.pubDate ?? undefined,
    releaseUrl: update.releaseUrl,
  };

  return { status: "available", info };
}
