import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Form } from "@/components/ui/form";
import { ImeSafeInput } from "@/components/ui/ime-safe-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { droidPresetEntries } from "@/config/droidProviderPresets";
import { useProvidersQuery } from "@/lib/query/queries";
import type { ProviderFormData } from "@/lib/schemas/provider";
import ApiKeyInput from "./ApiKeyInput";
import { BasicFormFields, REQUIRED_LABEL } from "./BasicFormFields";
import { NativeConfigEditor } from "./shared";
import type { ProviderFormProps } from "./ProviderForm";
import { ProviderPresetSelector } from "./ProviderPresetSelector";

/** `~/.factory/settings.json` 里 `customModels` 的一个条目 */
type DroidModel = Record<string, unknown>;

const stringField = (entry: DroidModel, field: string) => {
  const value = entry[field];
  return typeof value === "string" ? value : "";
};
const numberField = (entry: DroidModel, field: string) =>
  typeof entry[field] === "number" ? String(entry[field]) : "";
const ADVANCED_FIELDS = [
  "maxContextLimit",
  "maxOutputTokens",
  "reasoningEffort",
  "baseModelId",
  "noImageSupport",
];
const REASONING_EFFORTS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const PROVIDER_TYPES = [
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "openai", label: "OpenAI Responses" },
  {
    value: "generic-chat-completion-api",
    label: "OpenAI Chat Completions",
  },
];

// Droid 把模型列成 `custom:<ID>`；ID 不能有空白，这里再限定成文件名友好的字符。
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const slugify = (value: string) =>
  value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-._]+|-+$/g, "");

const toText = (entry: DroidModel) => JSON.stringify(entry, null, 2);

/** 写回前去掉由 CC Switch 管理的字段：ID 来自模型 ID，显示名来自供应商名称 */
function editableEntry(entry: DroidModel): DroidModel {
  const { id: _id, displayName: _displayName, ...rest } = entry;
  return rest;
}

export function DroidProviderForm({
  appId,
  providerId,
  initialData,
  onSubmit,
  onCancel,
  submitLabel,
  showButtons = true,
  onSubmittingChange,
  onSubmitReadyChange,
}: ProviderFormProps) {
  const { t } = useTranslation();
  const isEdit = Boolean(initialData);
  const [entry, setEntry] = useState<DroidModel>(() =>
    editableEntry(
      (initialData?.settingsConfig as DroidModel | undefined) ?? {
        provider: "anthropic",
      },
    ),
  );
  const [jsonText, setJsonText] = useState(() => toText(entry));
  const [jsonValid, setJsonValid] = useState(true);
  const [providerKey, setProviderKey] = useState(providerId ?? "");
  const [keyTouched, setKeyTouched] = useState(isEdit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [advancedExpanded, setAdvancedExpanded] = useState(() =>
    ADVANCED_FIELDS.some((field) => entry[field] !== undefined),
  );
  const { data: existing } = useProvidersQuery(appId);

  const form = useForm<ProviderFormData>({
    defaultValues: {
      name: initialData?.name ?? "",
      notes: initialData?.notes ?? "",
      websiteUrl: initialData?.websiteUrl ?? "",
      icon: initialData?.icon ?? "",
      iconColor: initialData?.iconColor ?? "",
      settingsConfig: jsonText,
    },
  });
  const name = form.watch("name");
  const activePreset = droidPresetEntries.find(
    ({ id }) => id === selectedPresetId,
  )?.preset;

  // 新建时模型 ID 跟着名称走，直到用户自己改过
  useEffect(() => {
    if (!keyTouched) setProviderKey(slugify(name ?? ""));
  }, [name, keyTouched]);

  const keyTaken =
    !isEdit &&
    Object.prototype.hasOwnProperty.call(
      existing?.providers ?? {},
      providerKey,
    );
  const keyInvalid =
    !isEdit && providerKey !== "" && !KEY_PATTERN.test(providerKey);
  const hasBedrock = Object.prototype.hasOwnProperty.call(entry, "bedrock");
  const provider = stringField(entry, "provider");
  const baseUrl = stringField(entry, "baseUrl");
  const ready = Boolean(
    jsonValid &&
      name?.trim() &&
      (isEdit || (providerKey && !keyInvalid && !keyTaken)) &&
      stringField(entry, "model").trim() &&
      provider.trim() &&
      (hasBedrock || baseUrl.trim()),
  );
  useEffect(() => {
    onSubmitReadyChange?.(ready);
  }, [ready, onSubmitReadyChange]);

  const update = (next: DroidModel) => {
    setEntry(next);
    setJsonText(toText(next));
    setJsonValid(true);
  };
  const setField = (field: keyof DroidModel, value: unknown) => {
    const next: DroidModel = { ...entry };
    if (value === "" || value === undefined) delete next[field];
    else next[field] = value;
    update(next);
  };
  const handlePresetChange = (id: string) => {
    if (id === selectedPresetId) return;
    const preset = droidPresetEntries.find((item) => item.id === id)?.preset;
    const next = preset
      ? { ...preset.settingsConfig }
      : { provider: "anthropic" };
    setSelectedPresetId(id);
    form.reset({
      name: preset?.name ?? "",
      notes: "",
      websiteUrl: preset?.websiteUrl ?? "",
      icon: preset?.icon ?? "",
      iconColor: "",
      settingsConfig: toText(next),
    });
    setProviderKey(slugify(preset?.name ?? ""));
    setKeyTouched(false);
    setAdvancedExpanded(false);
    setError("");
    update(next);
  };

  const standardProvider = PROVIDER_TYPES.some(
    (type) => type.value === provider,
  );

  return (
    <Form {...form}>
      <form
        id="provider-form"
        className="space-y-6"
        onSubmit={form.handleSubmit(async (identity) => {
          if (!ready || busy) return;
          setBusy(true);
          onSubmittingChange?.(true);
          setError("");
          try {
            await onSubmit({
              ...identity,
              name: identity.name.trim(),
              meta: initialData?.meta,
              providerKey: isEdit ? providerId : providerKey,
              presetCategory:
                initialData?.category ?? activePreset?.category ?? "custom",
              settingsConfig: JSON.stringify(entry),
            });
          } catch (submitError) {
            setError(String(submitError));
          } finally {
            setBusy(false);
            onSubmittingChange?.(false);
          }
        })}
      >
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!isEdit && (
          <ProviderPresetSelector
            selectedPresetId={selectedPresetId}
            presetEntries={droidPresetEntries}
            onPresetChange={handlePresetChange}
          />
        )}
        <fieldset
          disabled={busy || !jsonValid}
          className="min-w-0 space-y-6 border-0 p-0 disabled:opacity-50"
        >
          <BasicFormFields
            form={form}
            beforeNameSlot={
              <div className="space-y-2">
                <Label htmlFor="droid-model-key" className={REQUIRED_LABEL}>
                  {t("droid.modelKey")}
                </Label>
                <ImeSafeInput
                  id="droid-model-key"
                  value={providerKey}
                  onValueChange={(next) => {
                    setKeyTouched(true);
                    setProviderKey(next);
                  }}
                  disabled={isEdit}
                  placeholder="my-relay-sonnet"
                  autoComplete="off"
                  className={keyTaken || keyInvalid ? "border-destructive" : ""}
                />
                <p
                  className={
                    keyTaken || keyInvalid
                      ? "text-xs text-destructive"
                      : "text-xs text-fg-2"
                  }
                >
                  {keyTaken
                    ? t("droid.modelKeyDuplicate")
                    : keyInvalid
                      ? t("droid.modelKeyInvalid")
                      : isEdit
                        ? t("droid.modelKeyLockedHint")
                        : t("droid.modelKeyHint", {
                            id: `custom:${providerKey || "<id>"}`,
                          })}
                </p>
              </div>
            }
          />
          <div className="space-y-2">
            <Label htmlFor="droid-provider-type" className={REQUIRED_LABEL}>
              {t("droid.providerType")}
            </Label>
            <Select
              value={provider}
              onValueChange={(value) => setField("provider", value)}
            >
              <SelectTrigger id="droid-provider-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROVIDER_TYPES.map((type) => (
                  <SelectItem key={type.value} value={type.value}>
                    {type.label}
                  </SelectItem>
                ))}
                {provider && !standardProvider && (
                  <SelectItem value={provider}>{provider}</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label
              htmlFor="droid-base-url"
              className={hasBedrock ? undefined : REQUIRED_LABEL}
            >
              {t("droid.baseUrl")}
            </Label>
            <Input
              id="droid-base-url"
              value={baseUrl}
              onChange={(event) => setField("baseUrl", event.target.value)}
              placeholder={
                provider === "anthropic"
                  ? "https://api.example.com"
                  : "https://api.example.com/v1"
              }
              autoComplete="off"
            />
            {!hasBedrock && standardProvider && (
              <p className="text-xs text-fg-2">
                {t(
                  provider === "anthropic"
                    ? "droid.baseUrlAnthropic"
                    : "droid.baseUrlOpenAI",
                )}
              </p>
            )}
            {selectedPresetId?.startsWith("droid-magpie-") && (
              <p className="text-xs text-fg-2">{t("droid.magpiePresetHint")}</p>
            )}
          </div>
          <ApiKeyInput
            id="droid-api-key"
            value={stringField(entry, "apiKey")}
            onChange={(value) => setField("apiKey", value)}
            hint={t("droid.apiKeyHint")}
          />
          <div className="space-y-2">
            <Label htmlFor="droid-model" className={REQUIRED_LABEL}>
              {t("droid.model")}
            </Label>
            <Input
              id="droid-model"
              value={stringField(entry, "model")}
              onChange={(event) => setField("model", event.target.value)}
              placeholder="claude-sonnet-4-5"
              autoComplete="off"
            />
            <p className="text-xs text-fg-2">{t("droid.modelHint")}</p>
          </div>
          <Collapsible
            open={advancedExpanded}
            onOpenChange={setAdvancedExpanded}
            className="rounded-lg border border-border p-4"
          >
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant={null}
                size="sm"
                className="h-8 w-full justify-start gap-1.5 px-0 text-sm font-medium text-fg-1 hover:opacity-70 active:scale-100"
              >
                {advancedExpanded ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
                {t("providerForm.advancedOptionsToggle")}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 pt-2">
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  {
                    field: "maxContextLimit",
                    id: "droid-max-context",
                    label: t("droid.maxContextLimit"),
                    placeholder: "200000",
                  },
                  {
                    field: "maxOutputTokens",
                    id: "droid-max-output",
                    label: t("droid.maxOutputTokens"),
                    placeholder: "16384",
                  },
                ].map(({ field, id, label, placeholder }) => (
                  <div key={id} className="space-y-2">
                    <Label htmlFor={id}>{label}</Label>
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={numberField(entry, field)}
                      onChange={(event) => {
                        const text = event.target.value;
                        if (!text) {
                          setField(field, undefined);
                          return;
                        }
                        const value = Number(text);
                        if (
                          /^\d+$/.test(text) &&
                          Number.isSafeInteger(value) &&
                          value > 0
                        )
                          setField(field, value);
                      }}
                      placeholder={placeholder}
                      autoComplete="off"
                    />
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <Label htmlFor="droid-reasoning-effort">
                  {t("droid.reasoningEffort")}
                </Label>
                <Input
                  id="droid-reasoning-effort"
                  list="droid-reasoning-efforts"
                  value={stringField(entry, "reasoningEffort")}
                  onChange={(event) =>
                    setField("reasoningEffort", event.target.value)
                  }
                  placeholder="medium"
                  autoComplete="off"
                />
                <datalist id="droid-reasoning-efforts">
                  {REASONING_EFFORTS.map((level) => (
                    <option key={level} value={level} />
                  ))}
                </datalist>
              </div>
              <div className="space-y-2">
                <Label htmlFor="droid-base-model-id">
                  {t("droid.baseModelId")}
                </Label>
                <Input
                  id="droid-base-model-id"
                  value={stringField(entry, "baseModelId")}
                  onChange={(event) =>
                    setField("baseModelId", event.target.value)
                  }
                  placeholder="claude-sonnet-4-6"
                  autoComplete="off"
                />
                <p className="text-xs text-fg-2">{t("droid.baseModelHint")}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="droid-image-input">
                  {t("droid.imageInput")}
                </Label>
                <Select
                  value={
                    entry.noImageSupport === true
                      ? "disabled"
                      : entry.noImageSupport === false
                        ? "enabled"
                        : "default"
                  }
                  onValueChange={(value) =>
                    setField(
                      "noImageSupport",
                      value === "default" ? undefined : value === "disabled",
                    )
                  }
                >
                  <SelectTrigger id="droid-image-input" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">
                      {t("common.notSet")}
                    </SelectItem>
                    <SelectItem value="enabled">
                      {t("common.enabled")}
                    </SelectItem>
                    <SelectItem value="disabled">
                      {t("droid.imageInputDisabled")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CollapsibleContent>
          </Collapsible>
          <p className="text-xs text-fg-2">{t("droid.activationHint")}</p>
        </fieldset>
        <NativeConfigEditor
          appId="droid"
          file="settings.json"
          id="droid-settings-config"
          value={jsonText}
          onChange={(text) => {
            setJsonText(text);
            try {
              const parsed: unknown = JSON.parse(text);
              if (
                !parsed ||
                typeof parsed !== "object" ||
                Array.isArray(parsed)
              )
                throw new Error("not an object");
              setEntry(editableEntry(parsed as DroidModel));
              setJsonValid(true);
            } catch {
              setJsonValid(false);
            }
          }}
          error={
            jsonValid
              ? null
              : t("providerForm.nativeConfig.invalid", {
                  format: "JSON",
                  error: t("droid.jsonObjectRequired"),
                })
          }
        />
        {showButtons && (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={busy}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !ready}>
              {submitLabel}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
