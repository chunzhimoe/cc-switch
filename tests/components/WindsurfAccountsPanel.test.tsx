import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { createTestQueryClient } from "../utils/testQueryClient";

const {
  switchAccount,
  settings,
  idleAction,
  getByokStatus,
  restoreByok,
  syncByok,
  getByokEditDocument,
  saveByokEdit,
} = vi.hoisted(() => ({
  switchAccount: vi.fn(),
  settings: { windsurfAppPath: "/Applications/Windsurf.app" },
  idleAction: { isPending: false, mutateAsync: vi.fn() },
  getByokStatus: vi.fn().mockResolvedValue({
    path: "/fixture/config.json",
    localExists: true,
    enabled: true,
    providerCount: 1,
    hasSnapshot: true,
  }),
  restoreByok: vi.fn().mockResolvedValue(undefined),
  syncByok: vi.fn().mockResolvedValue(undefined),
  getByokEditDocument: vi.fn().mockResolvedValue({
    revision: "fixture-revision",
    text: '{"providers":[{"apiKey":"fake-secret"}]}',
  }),
  saveByokEdit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const text = String(options?.defaultValue ?? key);
      return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(options?.[name] ?? ""),
      );
    },
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useWindsurf", () => ({
  windsurfKeys: { all: ["windsurf"] },
  useWindsurfAccounts: () => ({
    data: [
      {
        id: "account-b",
        label: "Account B",
        tokenType: "api-key",
        maskedToken: "sk-ws-***",
        tags: [],
        createdAt: 0,
        lastUsed: 0,
      },
    ],
    isLoading: false,
  }),
  useWindsurfStatus: () => ({
    data: { currentAccountId: "account-a", running: true },
  }),
  useWindsurfActions: () => ({
    switchAccount: { isPending: false, mutateAsync: switchAccount },
    deleteAccount: idleAction,
    detectAppPath: idleAction,
    importLocal: idleAction,
    addByToken: idleAction,
    addByPassword: idleAction,
    addByDevinCode: idleAction,
  }),
}));

vi.mock("@/hooks/useSettings", () => ({
  useSettings: () => ({
    settings,
    updateSettings: vi.fn(),
    saveSettings: vi.fn(),
  }),
}));

vi.mock("@/lib/api", () => ({
  settingsApi: { openExternal: vi.fn() },
}));

vi.mock("@/lib/api/windsurf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/windsurf")>();
  return {
    ...actual,
    windsurfApi: {
      ...actual.windsurfApi,
      getByokStatus,
      restoreByok,
      syncByok,
      getByokEditDocument,
      saveByokEdit,
    },
  };
});

vi.mock("@/components/ConfirmDialog", () => ({
  ConfirmDialog: ({
    isOpen,
    confirmText,
    onConfirm,
  }: {
    isOpen: boolean;
    confirmText?: string;
    onConfirm: () => void;
  }) =>
    isOpen ? (
      <button onClick={onConfirm}>
        {confirmText === "windsurf.byok.restore"
          ? "Confirm restore"
          : "Confirm switch"}
      </button>
    ) : null,
}));

import WindsurfAccountsPanel from "@/components/windsurf/WindsurfAccountsPanel";

function renderPanel() {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <WindsurfAccountsPanel />
    </QueryClientProvider>,
  );
}

function confirmSwitch() {
  renderPanel();
  fireEvent.click(screen.getByRole("button", { name: "切换并重启" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm switch" }));
}

describe("WindsurfAccountsPanel switch feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    switchAccount.mockReset();
  });

  it("reports success only when the backend confirms restart", async () => {
    switchAccount.mockResolvedValue({
      accountId: "account-b",
      restarted: true,
      processId: 42,
      warning: null,
    });
    confirmSwitch();

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "会话写入已校验，Windsurf 已启动；请在客户端确认账号",
      ),
    );
    expect(switchAccount).toHaveBeenCalledWith("account-b");
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("does not report success for restarted false without a warning", async () => {
    switchAccount.mockResolvedValue({
      accountId: "account-b",
      restarted: false,
      processId: null,
    });
    confirmSwitch();

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        expect.stringContaining("未确认 Windsurf 已启动"),
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "shows launch diagnostics rather than success when restarted is %s and warning is set",
    async (restarted) => {
      switchAccount.mockResolvedValue({
        accountId: "account-b",
        restarted,
        warning: "No matching Windsurf process",
      });
      confirmSwitch();

      await waitFor(() =>
        expect(toast.warning).toHaveBeenCalledWith(
          "会话写入已校验，但 Windsurf 未能自动启动：No matching Windsurf process",
        ),
      );
      expect(toast.success).not.toHaveBeenCalled();
    },
  );

  it.each([
    "APP_PATH_NOT_FOUND:windsurf",
    "Windsurf credential refresh failed; the client was not changed",
    "Cannot read the target Devin Safe Storage key",
    "Windsurf login-state verification failed after writing",
  ])("does not report success after failure: %s", async (error) => {
    switchAccount.mockRejectedValue(error);
    confirmSwitch();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(error));
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

describe("WindsurfAccountsPanel BYOK", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncs the shown BYOK path without opening the editor document", async () => {
    renderPanel();
    const syncButton = await screen.findByRole("button", {
      name: "windsurf.byok.sync",
    });
    await waitFor(() => expect(syncButton).toBeEnabled());
    fireEvent.click(syncButton);

    await waitFor(() =>
      expect(syncByok).toHaveBeenCalledWith("/fixture/config.json"),
    );
    expect(getByokEditDocument).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "submits exact edit and handles a conflict (conflict=%s)",
    async (conflict) => {
      renderPanel();
      const editButton = await screen.findByRole("button", {
        name: "windsurf.byok.edit",
      });
      await waitFor(() => expect(editButton).toBeEnabled());
      fireEvent.click(editButton);
      const textbox = await screen.findByRole("textbox", {
        name: "windsurf.byok.edit",
      });
      const edited =
        '{"providers":[{"id":"fixture","apiKey":"fake-secret-edit"}],"presets":[]}';
      fireEvent.change(textbox, { target: { value: edited } });
      if (conflict) {
        saveByokEdit.mockRejectedValueOnce("changed outside CC Switch");
      }

      fireEvent.click(screen.getByRole("button", { name: "common.save" }));

      await waitFor(() =>
        expect(saveByokEdit).toHaveBeenCalledWith(
          "/fixture/config.json",
          "fixture-revision",
          edited,
        ),
      );
      if (conflict) {
        await screen.findByText(/changed outside CC Switch/);
        expect(
          screen.getByRole("textbox", { name: "windsurf.byok.edit" }),
        ).toHaveValue(edited);
      } else {
        await waitFor(() =>
          expect(
            screen.queryByRole("textbox", { name: "windsurf.byok.edit" }),
          ).toBeNull(),
        );
      }
    },
  );

  it("restores only after explicit confirmation and binds it to the shown BYOK path", async () => {
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: "windsurf.byok.restore" }),
    );
    expect(restoreByok).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
    await waitFor(() =>
      expect(restoreByok).toHaveBeenCalledWith("/fixture/config.json"),
    );
  });
});

describe("WindsurfAccountsPanel Devin authorization code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    idleAction.mutateAsync.mockReset();
  });

  it("submits the pasted code through the Devin code action", async () => {
    idleAction.mutateAsync.mockResolvedValue({ label: "Devin User" });
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Devin 授权码" }));
    fireEvent.change(screen.getByPlaceholderText("粘贴 Devin 授权码"), {
      target: { value: "  devin-code-fixture  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交授权码" }));

    await waitFor(() =>
      expect(idleAction.mutateAsync).toHaveBeenCalledWith({
        code: "devin-code-fixture",
        label: undefined,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Windsurf 账号已添加"),
    );
  });
});
