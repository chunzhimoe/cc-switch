import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  CheckCircle2,
  Download,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderIcon } from "@/components/ProviderIcon";
import { WindsurfByokSection } from "@/components/windsurf/WindsurfByokSection";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  useWindsurfAccounts,
  useWindsurfActions,
  useWindsurfStatus,
  windsurfKeys,
} from "@/hooks/useWindsurf";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/lib/api";
import type { WindsurfAccountSummary } from "@/lib/api/windsurf";
import { createDevinAuthorizationUrl, windsurfApi } from "@/lib/api/windsurf";

export default function WindsurfAccountsPanel() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: accounts = [], isLoading } = useWindsurfAccounts();
  const { data: status } = useWindsurfStatus();
  const actions = useWindsurfActions();
  const { settings: appSettings, updateSettings, saveSettings } = useSettings();
  const [appPath, setAppPath] = useState("");
  const [userDataDir, setUserDataDir] = useState("");
  const [skillsDir, setSkillsDir] = useState("");
  const [mcpDir, setMcpDir] = useState("");
  const [rulesDir, setRulesDir] = useState("");
  const [tokenDialogOpen, setTokenDialogOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [devinCodeDialogOpen, setDevinCodeDialogOpen] = useState(false);
  const [token, setToken] = useState("");
  const [label, setLabel] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [devinCode, setDevinCode] = useState("");
  const [devinAuthUrl, setDevinAuthUrl] = useState(createDevinAuthorizationUrl);
  const [devinCodeError, setDevinCodeError] = useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] =
    useState<WindsurfAccountSummary | null>(null);
  const [pendingDelete, setPendingDelete] =
    useState<WindsurfAccountSummary | null>(null);
  useEffect(() => {
    if (!appSettings) return;
    setAppPath(appSettings.windsurfAppPath ?? "");
    setUserDataDir(appSettings.windsurfUserDataDir ?? "");
    setSkillsDir(appSettings.windsurfSkillsDir ?? "");
    setMcpDir(appSettings.windsurfMcpDir ?? "");
    setRulesDir(appSettings.windsurfRulesDir ?? "");
  }, [appSettings]);

  const persistLocation = async (
    field:
      | "windsurfAppPath"
      | "windsurfUserDataDir"
      | "windsurfSkillsDir"
      | "windsurfMcpDir"
      | "windsurfRulesDir",
    value: string,
  ) => {
    const normalized = value.trim();
    const updates = { [field]: normalized || undefined } as Parameters<
      typeof updateSettings
    >[0];
    updateSettings(updates);
    try {
      // 可执行路径/用户数据目录走后端命令：应用路径会校验确为 Windsurf/Devin 可执行文件
      if (field === "windsurfAppPath") {
        await windsurfApi.setAppPath(normalized || null);
      } else if (field === "windsurfUserDataDir") {
        await windsurfApi.setUserDataDir(normalized || null);
        void queryClient.invalidateQueries({ queryKey: windsurfKeys.all });
      } else {
        await saveSettings(updates, { silent: true });
      }
      toast.success(
        t("windsurf.notifications.locationSaved", {
          defaultValue: "Windsurf 路径已保存",
        }),
      );
    } catch (error) {
      toast.error(String(error));
    }
  };
  const handleOpenDevinCodeDialog = () => {
    setLabel("");
    setDevinCode("");
    setDevinCodeError(null);
    setDevinAuthUrl(createDevinAuthorizationUrl());
    setDevinCodeDialogOpen(true);
  };

  const handleDevinCodeDialogChange = (open: boolean) => {
    setDevinCodeDialogOpen(open);
    if (!open) {
      setDevinCode("");
      setDevinCodeError(null);
    }
  };

  const handleAddDevinCode = async () => {
    const code = devinCode.trim();
    if (!code) return;
    setDevinCodeError(null);
    try {
      await actions.addByDevinCode.mutateAsync({
        code,
        label: label.trim() || undefined,
      });
      setDevinCode("");
      setLabel("");
      setDevinAuthUrl(createDevinAuthorizationUrl());
      setDevinCodeDialogOpen(false);
      toast.success(
        t("windsurf.notifications.added", {
          defaultValue: "Windsurf 账号已添加",
        }),
      );
    } catch (error) {
      setDevinCodeError(String(error));
    }
  };

  const handleImportLocal = async () => {
    try {
      const account = await actions.importLocal.mutateAsync();
      toast.success(
        t("windsurf.notifications.imported", {
          defaultValue: "已导入 Windsurf 账号：{{label}}",
          label: account.label,
        }),
      );
    } catch (error) {
      toast.error(String(error));
    }
  };

  const handleAddToken = async () => {
    if (!token.trim()) return;
    try {
      await actions.addByToken.mutateAsync({
        token: token.trim(),
        label: label.trim() || undefined,
      });
      setToken("");
      setLabel("");
      setTokenDialogOpen(false);
      toast.success(
        t("windsurf.notifications.added", {
          defaultValue: "Windsurf 账号已添加",
        }),
      );
    } catch (error) {
      toast.error(String(error));
    }
  };

  const handleAddPassword = async () => {
    if (!email.trim() || !password) return;
    try {
      await actions.addByPassword.mutateAsync({
        email: email.trim(),
        password,
        label: label.trim() || undefined,
      });
      setEmail("");
      setPassword("");
      setLabel("");
      setPasswordDialogOpen(false);
      toast.success(
        t("windsurf.notifications.added", {
          defaultValue: "Windsurf 账号已添加",
        }),
      );
    } catch (error) {
      toast.error(String(error));
    }
  };

  const handleSwitch = async (account: WindsurfAccountSummary) => {
    try {
      const result = await actions.switchAccount.mutateAsync(account.id);
      if (!result.restarted || result.warning) {
        toast.warning(
          t("windsurf.notifications.switchedWithWarning", {
            defaultValue:
              "会话写入已校验，但 Windsurf 未能自动启动：{{warning}}",
            warning:
              result.warning ||
              t("windsurf.notifications.restartUnconfirmed", {
                defaultValue: "未确认 Windsurf 已启动，请手动打开并检查账号",
              }),
          }),
        );
      } else {
        toast.success(
          t("windsurf.notifications.switched", {
            defaultValue: "会话写入已校验，Windsurf 已启动；请在客户端确认账号",
          }),
        );
      }
    } catch (error) {
      toast.error(String(error));
    } finally {
      setPendingSwitch(null);
    }
  };

  const handleDelete = async (account: WindsurfAccountSummary) => {
    try {
      await actions.deleteAccount.mutateAsync(account.id);
      toast.success(
        t("windsurf.notifications.deleted", {
          defaultValue: "Windsurf 账号已删除",
        }),
      );
    } catch (error) {
      toast.error(String(error));
    } finally {
      setPendingDelete(null);
    }
  };

  return (
    <div className="px-6 py-5 space-y-4">
      <section className="rounded-xl border border-border-default bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <ProviderIcon icon="windsurf" name="Windsurf" size={22} />
            <h2 className="whitespace-nowrap text-base font-semibold">
              {t("windsurf.title", { defaultValue: "Windsurf 账号" })}
            </h2>
            <Badge
              className="shrink-0 whitespace-nowrap"
              variant={status?.running ? "default" : "secondary"}
            >
              {status?.running
                ? t("windsurf.status.running", { defaultValue: "运行中" })
                : t("windsurf.status.stopped", { defaultValue: "未运行" })}
            </Badge>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={actions.detectAppPath.isPending}
              onClick={async () => {
                try {
                  const path = await actions.detectAppPath.mutateAsync();
                  path
                    ? toast.success(
                        t("windsurf.notifications.pathDetected", {
                          defaultValue: "已检测到 Windsurf：{{path}}",
                          path,
                        }),
                      )
                    : toast.warning(
                        t("windsurf.status.pathMissing", {
                          defaultValue: "尚未检测到 Windsurf/Devin 可执行文件",
                        }),
                      );
                } catch (error) {
                  toast.error(String(error));
                }
              }}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              {t("windsurf.actions.detect", { defaultValue: "重新检测" })}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={actions.importLocal.isPending}
              onClick={() => void handleImportLocal()}
            >
              <Download className="mr-2 h-4 w-4" />
              {t("windsurf.actions.importLocal", {
                defaultValue: "导入本机账号",
              })}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setLabel("");
                setPasswordDialogOpen(true);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              {t("windsurf.actions.addPassword", {
                defaultValue: "邮箱密码登录",
              })}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenDevinCodeDialog}
            >
              <Globe className="mr-2 h-4 w-4" />
              {t("windsurf.actions.addDevinCode", {
                defaultValue: "Devin 授权码",
              })}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setLabel("");
                setTokenDialogOpen(true);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              {t("windsurf.actions.addToken", { defaultValue: "添加 Token" })}
            </Button>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className="block text-xs text-muted-foreground">
            {t("windsurf.settings.appPath", {
              defaultValue: "安装目录 / 可执行文件",
            })}
            <Input
              value={appPath}
              onChange={(event) => setAppPath(event.target.value)}
              onBlur={() => void persistLocation("windsurfAppPath", appPath)}
              placeholder={
                status?.appPath ||
                t("windsurf.status.pathMissing", {
                  defaultValue: "选择或填写 Windsurf 可执行文件路径",
                })
              }
              className="mt-1 h-8 text-xs"
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            {t("windsurf.settings.userDataDir", {
              defaultValue: "用户数据目录",
            })}
            <Input
              value={userDataDir}
              onChange={(event) => setUserDataDir(event.target.value)}
              onBlur={() =>
                void persistLocation("windsurfUserDataDir", userDataDir)
              }
              placeholder={status?.userDataDir || "%APPDATA%/Devin"}
              className="mt-1 h-8 text-xs"
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            {t("windsurf.settings.skillsDir", {
              defaultValue: "Skills 目录",
            })}
            <Input
              value={skillsDir}
              onChange={(event) => setSkillsDir(event.target.value)}
              onBlur={() =>
                void persistLocation("windsurfSkillsDir", skillsDir)
              }
              placeholder="~/.codeium/windsurf/skills"
              className="mt-1 h-8 text-xs"
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            {t("windsurf.settings.mcpDir", {
              defaultValue: "MCP 配置目录",
            })}
            <Input
              value={mcpDir}
              onChange={(event) => setMcpDir(event.target.value)}
              onBlur={() => void persistLocation("windsurfMcpDir", mcpDir)}
              placeholder={status?.mcpConfigPath || "mcp_config.json 所在目录"}
              className="mt-1 h-8 text-xs"
            />
          </label>
          <label className="block text-xs text-muted-foreground">
            {t("windsurf.settings.rulesDir", {
              defaultValue: "Rules 目录",
            })}
            <Input
              value={rulesDir}
              onChange={(event) => setRulesDir(event.target.value)}
              onBlur={() => void persistLocation("windsurfRulesDir", rulesDir)}
              placeholder="~/.codeium/windsurf/memories"
              className="mt-1 h-8 text-xs"
            />
          </label>
        </div>
      </section>

      <WindsurfByokSection />

      <section className="space-y-2">
        {isLoading ? (
          <div className="flex justify-center py-12 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-default p-10 text-center text-sm text-muted-foreground">
            {t("windsurf.empty", {
              defaultValue:
                "还没有 Windsurf 账号。可导入本机登录态、邮箱密码登录、使用 Devin 授权码或添加 Token。",
            })}
          </div>
        ) : (
          accounts.map((account) => {
            const current = status?.currentAccountId === account.id;
            const pending =
              actions.switchAccount.isPending ||
              actions.deleteAccount.isPending;
            return (
              <article
                key={account.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-border-default bg-card px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">
                      {account.label}
                    </span>
                    {current && (
                      <Badge className="gap-1" variant="secondary">
                        <CheckCircle2 className="h-3 w-3" />
                        {t("windsurf.current", { defaultValue: "当前" })}
                      </Badge>
                    )}
                    <Badge variant="outline">{account.tokenType}</Badge>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    {account.email && <span>{account.email}</span>}
                    <span className="font-mono">{account.maskedToken}</span>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    variant={current ? "secondary" : "default"}
                    disabled={current || pending}
                    onClick={() => setPendingSwitch(account)}
                  >
                    {t("windsurf.actions.switch", {
                      defaultValue: "切换并重启",
                    })}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => setPendingDelete(account)}
                    aria-label={t("common.delete")}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </article>
            );
          })
        )}
      </section>

      <Dialog open={tokenDialogOpen} onOpenChange={setTokenDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("windsurf.addToken.title", {
                defaultValue: "添加 Windsurf Token",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("windsurf.addToken.description", {
                defaultValue:
                  "支持 sk-ws-*、cog_*、auth1_* 或 devin-session-token$*。Token 只保存在本机账号文件中。",
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-5">
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t("windsurf.addToken.label", {
                defaultValue: "账号名称（可选）",
              })}
            />
            <Input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={t("windsurf.addToken.token", {
                defaultValue: "Token",
              })}
              autoComplete="off"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTokenDialogOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!token.trim() || actions.addByToken.isPending}
              onClick={() => void handleAddToken()}
            >
              {actions.addByToken.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {t("common.add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={passwordDialogOpen} onOpenChange={setPasswordDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("windsurf.addPassword.title", {
                defaultValue: "邮箱密码登录 Windsurf",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("windsurf.addPassword.description", {
                defaultValue:
                  "通过 Devin Auth1 邮箱密码登录，换取本机可用的 IDE session。账号信息只保存在本机。",
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-5">
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t("windsurf.addPassword.label", {
                defaultValue: "账号名称（可选）",
              })}
            />
            <Input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t("windsurf.addPassword.email", {
                defaultValue: "邮箱",
              })}
              autoComplete="username"
            />
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t("windsurf.addPassword.password", {
                defaultValue: "密码",
              })}
              autoComplete="current-password"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPasswordDialogOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              disabled={
                !email.trim() || !password || actions.addByPassword.isPending
              }
              onClick={() => void handleAddPassword()}
            >
              {actions.addByPassword.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {t("common.add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={devinCodeDialogOpen}
        onOpenChange={handleDevinCodeDialogChange}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("windsurf.devinCode.title", {
                defaultValue: "通过 Devin 授权码登录 Windsurf",
              })}
            </DialogTitle>
            <DialogDescription>
              {t("windsurf.devinCode.description", {
                defaultValue:
                  "在浏览器中完成 Devin 授权，然后粘贴网页显示的授权码。",
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-6 py-5">
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t("windsurf.addPassword.label", {
                defaultValue: "账号名称（可选）",
              })}
            />
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">
                {t("windsurf.devinCode.linkLabel", {
                  defaultValue: "授权链接",
                })}
              </label>
              <Input
                value={devinAuthUrl}
                readOnly
                className="font-mono text-xs"
              />
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                void settingsApi.openExternal(devinAuthUrl).catch((error) => {
                  toast.error(String(error));
                });
              }}
            >
              <Globe className="mr-2 h-4 w-4" />
              {t("windsurf.devinCode.openBrowser", {
                defaultValue: "打开授权页面",
              })}
            </Button>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">
                {t("windsurf.devinCode.codeLabel", {
                  defaultValue: "Devin 授权码",
                })}
              </label>
              <Input
                type="password"
                value={devinCode}
                onChange={(event) => {
                  setDevinCode(event.target.value);
                  setDevinCodeError(null);
                }}
                placeholder={t("windsurf.devinCode.codePlaceholder", {
                  defaultValue: "粘贴 Devin 授权码",
                })}
                autoComplete="off"
              />
            </div>
            {devinCodeError && (
              <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {devinCodeError}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => handleDevinCodeDialogChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!devinCode.trim() || actions.addByDevinCode.isPending}
              onClick={() => void handleAddDevinCode()}
            >
              {actions.addByDevinCode.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {actions.addByDevinCode.isPending
                ? t("windsurf.devinCode.submitting", {
                    defaultValue: "正在提交…",
                  })
                : t("windsurf.devinCode.submit", {
                    defaultValue: "提交授权码",
                  })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        isOpen={Boolean(pendingSwitch)}
        title={t("windsurf.switchConfirm.title", {
          defaultValue: "切换 Windsurf 账号",
        })}
        message={t("windsurf.switchConfirm.message", {
          defaultValue:
            "将关闭 Windsurf/Devin、写入新账号登录态并重新启动。请先保存编辑器中的工作。",
        })}
        confirmText={t("windsurf.actions.switch", {
          defaultValue: "切换并重启",
        })}
        variant="info"
        onCancel={() => setPendingSwitch(null)}
        onConfirm={() => {
          if (pendingSwitch) void handleSwitch(pendingSwitch);
        }}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        title={t("windsurf.deleteConfirm.title", {
          defaultValue: "删除 Windsurf 账号",
        })}
        message={t("windsurf.deleteConfirm.message", {
          defaultValue:
            "将从 cc-switch 删除此账号，不会修改当前 Windsurf 登录态。",
        })}
        confirmText={t("common.delete")}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void handleDelete(pendingDelete);
        }}
      />
    </div>
  );
}
