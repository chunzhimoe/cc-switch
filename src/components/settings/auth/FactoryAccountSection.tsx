import React from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { authApi } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useManagedAuth } from "@/components/providers/forms/hooks/useManagedAuth";
import {
  ManagedAccountRemoveDialog,
  type ManagedAccountRemoveTarget,
} from "@/components/providers/forms/ManagedAccountRemoveDialog";
import { useManagedAccountUsers } from "@/components/providers/forms/hooks/useManagedAccountUsers";
import {
  ManagedAccountsGroup,
  type GroupAccountRow,
} from "@/components/settings/auth/ManagedAccountsGroup";
import { FactoryAccountQuota } from "@/components/settings/auth/AccountQuota";
import { signedInDate } from "@/components/settings/auth/accountDetails";

interface FactoryAccountSectionProps {
  helpSide?: "top" | "bottom";
}

/**
 * 授权中心的 Factory（Droid）账号组。「添加账号」走 Droid 同款的 WorkOS 设备码登录；
 * 也可以直接粘贴 `fk-` 开头的 Factory API Key。「默认」决定 Droid 官方卡查哪个号的额度。
 * 令牌只存在这台电脑上（factory_accounts.json），不替 Droid 登录、也不随云同步。
 */
export const FactoryAccountSection: React.FC<FactoryAccountSectionProps> = ({
  helpSide,
}) => {
  const { t, i18n } = useTranslation();
  const {
    accounts,
    defaultAccountId,
    isStatusSuccess,
    isStatusError,
    pollingState,
    deviceCode,
    error,
    isPolling,
    isAddingAccount,
    isRemovingAccount,
    isSettingDefaultAccount,
    addAccount,
    removeAccount,
    setDefaultAccount,
    cancelAuth,
    refetchStatus,
  } = useManagedAuth("factory_oauth");
  const accountUsers = useManagedAccountUsers(
    "factory_oauth",
    defaultAccountId,
  );
  const [removeTarget, setRemoveTarget] =
    React.useState<ManagedAccountRemoveTarget | null>(null);
  const [apiKeyInput, setApiKeyInput] = React.useState("");

  const addApiKey = useMutation({
    mutationFn: authApi.factoryAccountAddApiKey,
    onSuccess: async () => {
      setApiKeyInput("");
      toast.success(
        t("authCenter.toast.added", {
          defaultValue: "{{service}} account added.",
          service: "Factory",
        }),
      );
      await refetchStatus();
    },
    onError: (e) => {
      toast.error(e instanceof Error ? e.message : String(e));
    },
  });

  const confirmRemove = () => {
    const target = removeTarget;
    setRemoveTarget(null);
    if (target?.kind === "one") removeAccount(target.accountId);
  };

  const rows: GroupAccountRow[] = accounts.map((account) => {
    const date = signedInDate(account.authenticated_at, i18n.language);
    const kindLabel =
      account.account_kind === "api_key"
        ? t("authCenter.factory.kindApiKey", { defaultValue: "API Key" })
        : t("authCenter.factory.kindOauth", { defaultValue: "OAuth" });
    const needsReauth = account.requires_reauth;
    return {
      id: account.id,
      login: account.login,
      details: needsReauth
        ? [
            t("authCenter.factory.reauthNote", {
              defaultValue: "登录凭据已失效，需要重新登录",
            }),
          ]
        : [
            kindLabel,
            date
              ? t("authCenter.signedInOn", {
                  defaultValue: "{{date}}登录",
                  date,
                })
              : null,
          ].filter(Boolean),
      isDefault: defaultAccountId === account.id,
      needsReauth,
      users: accountUsers([account.id]),
      quota: needsReauth ? undefined : (
        <FactoryAccountQuota accountId={account.id} login={account.login} />
      ),
    };
  });

  const submitApiKey = () => {
    const key = apiKeyInput.trim();
    if (!key || addApiKey.isPending) return;
    addApiKey.mutate(key);
  };

  return (
    <ManagedAccountsGroup
      slug="factory"
      name="Factory"
      iconName="droid"
      help={t("authCenter.group.factoryHelp", {
        defaultValue:
          "Droid 的官方账号。「添加账号」走 Droid 同款的设备码登录，令牌由 CC Switch 自己续期；也可以直接添加 fk- 开头的 Factory API Key（不续期）。「默认」账号是 Droid 官方卡查询额度的账号。令牌只保存在这台电脑上，不影响 Droid 自己的登录。",
      })}
      helpSide={helpSide}
      accounts={rows}
      status={isStatusError ? "error" : isStatusSuccess ? "ready" : "loading"}
      statusErrorText={t("authCenter.factory.statusLoadFailed", {
        defaultValue: "无法读取 Factory 账号，请重试。",
      })}
      onRetryStatus={() => void refetchStatus()}
      emptyText={t("authCenter.factory.empty", {
        defaultValue:
          "还没有 Factory 账号。点「添加账号」用浏览器登录，或在下面添加 API Key。",
      })}
      onAdd={addAccount}
      defaultLabel={t("authCenter.default", { defaultValue: "默认" })}
      setDefaultLabel={t("authCenter.setDefault", {
        defaultValue: "设为默认",
      })}
      onSetDefault={setDefaultAccount}
      settingDefault={isSettingDefaultAccount}
      canReauth
      // 后端不支持指定账号重登：重新登录同一个号会覆盖它的旧凭据
      onReauth={() => addAccount()}
      onRemove={(accountId, login) =>
        setRemoveTarget({ kind: "one", accountId, login })
      }
      removing={isRemovingAccount}
      login={{
        starting: isAddingAccount && !isPolling,
        polling: isPolling,
        pollingState,
        deviceCode,
        error,
        onCancel: cancelAuth,
        onRetry: addAccount,
      }}
    >
      <div className="flex items-center gap-2 border-t border-border px-4 py-2.5">
        <KeyRound className="h-4 w-4 shrink-0 text-fg-3" strokeWidth={1.5} />
        <Input
          value={apiKeyInput}
          onChange={(event) => setApiKeyInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") submitApiKey();
          }}
          placeholder={t("authCenter.factory.apiKeyPlaceholder", {
            defaultValue: "粘贴 Factory API Key（fk-…）",
          })}
          className="h-8 flex-1 text-caption"
          autoComplete="off"
          spellCheck={false}
        />
        <Button
          type="button"
          variant="neutral"
          size="compact"
          disabled={!apiKeyInput.trim() || addApiKey.isPending}
          onClick={submitApiKey}
        >
          {t("authCenter.factory.addApiKey", { defaultValue: "添加 API Key" })}
        </Button>
      </div>
      <ManagedAccountRemoveDialog
        target={removeTarget}
        serviceName="Factory"
        users={
          removeTarget?.kind === "one"
            ? accountUsers([removeTarget.accountId])
            : []
        }
        othersRemain={accounts.length > 1}
        note={t("authCenter.factory.removeNote", {
          defaultValue:
            "只删除 CC Switch 里的副本，不影响 Factory 和 Droid 的登录。",
        })}
        pending={isRemovingAccount}
        onConfirm={confirmRemove}
        onCancel={() => setRemoveTarget(null)}
      />
    </ManagedAccountsGroup>
  );
};
