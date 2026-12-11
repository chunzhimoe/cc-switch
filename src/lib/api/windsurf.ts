import { invoke } from "@tauri-apps/api/core";
import { generateUUID } from "@/utils/uuid";

export interface WindsurfAccountSummary {
  id: string;
  label: string;
  email?: string | null;
  tokenType: string;
  maskedToken: string;
  tags: string[];
  createdAt: number;
  lastUsed: number;
}

export interface WindsurfSwitchResult {
  accountId: string;
  restarted: boolean;
  processId?: number | null;
  warning?: string | null;
}

export interface WindsurfStatus {
  currentAccountId?: string | null;
  running: boolean;
  appPath?: string | null;
  userDataDir: string;
  stateDbPath: string;
  mcpConfigPath?: string | null;
  rulesPath: string;
}

interface WindsurfByokStatus {
  path: string;
  localExists: boolean;
  enabled: boolean | null;
  providerCount: number | null;
  hasSnapshot: boolean;
}

export function createDevinAuthorizationUrl(): string {
  const url = new URL("https://app.devin.ai/auth/windsurf/show-auth-code");
  url.search = new URLSearchParams({
    prompt: "select_account",
    state: generateUUID(),
    intent: "windsurf",
    workflow: "",
    from: "redirect",
  }).toString();
  return url.toString();
}

export const windsurfApi = {
  async listAccounts(): Promise<WindsurfAccountSummary[]> {
    return await invoke("list_windsurf_accounts");
  },

  async importFromLocal(): Promise<WindsurfAccountSummary> {
    return await invoke("import_windsurf_from_local");
  },

  async addByToken(
    token: string,
    label?: string,
  ): Promise<WindsurfAccountSummary> {
    return await invoke("add_windsurf_account_with_token", {
      token,
      label: label ?? null,
    });
  },

  async addByPassword(
    email: string,
    password: string,
    label?: string,
  ): Promise<WindsurfAccountSummary> {
    return await invoke("add_windsurf_account_with_password", {
      email,
      password,
      label: label ?? null,
    });
  },

  async addByDevinCode(
    code: string,
    label?: string,
  ): Promise<WindsurfAccountSummary> {
    return await invoke("add_windsurf_account_with_devin_code", {
      code,
      label: label ?? null,
    });
  },

  async deleteAccount(accountId: string): Promise<boolean> {
    return await invoke("delete_windsurf_account", { accountId });
  },

  async switchAccount(accountId: string): Promise<WindsurfSwitchResult> {
    return await invoke("switch_windsurf_account", { accountId });
  },

  async detectAppPath(force = false): Promise<string | null> {
    return await invoke("detect_windsurf_app_path", { force });
  },

  async setAppPath(path: string | null): Promise<void> {
    await invoke("set_windsurf_app_path", { path });
  },

  async setUserDataDir(path: string | null): Promise<void> {
    await invoke("set_windsurf_user_data_dir", { path });
  },

  async getStatus(): Promise<WindsurfStatus> {
    return await invoke("get_windsurf_status");
  },

  getByokStatus: () => invoke<WindsurfByokStatus>("get_windsurf_byok_status"),

  getByokEditDocument: (expectedPath: string) =>
    invoke<{ text: string; revision: string }>(
      "get_windsurf_byok_edit_document",
      { expectedPath },
    ),

  saveByokEdit: (
    expectedPath: string,
    expectedRevision: string,
    text: string,
  ) =>
    invoke<void>("save_windsurf_byok_edit", {
      expectedPath,
      expectedRevision,
      text,
    }),

  syncByok: (expectedPath: string) =>
    invoke<void>("sync_windsurf_byok", { expectedPath }),

  restoreByok: (expectedPath: string) =>
    invoke<void>("restore_windsurf_byok", { expectedPath }),

  setByokEnabled: (expectedPath: string, enabled: boolean) =>
    invoke<void>("set_windsurf_byok_enabled", { expectedPath, enabled }),

  openByokConfig: (expectedPath: string) =>
    invoke<void>("open_windsurf_byok_config", { expectedPath }),
};
