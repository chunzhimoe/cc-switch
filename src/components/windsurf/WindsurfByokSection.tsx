import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ExternalLink, Pencil, RefreshCw, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { windsurfKeys } from "@/hooks/useWindsurf";
import { windsurfApi } from "@/lib/api/windsurf";

export function WindsurfByokSection() {
  const { t } = useTranslation();
  const [restorePath, setRestorePath] = useState<string | null>(null);
  const [editor, setEditor] = useState<{
    path: string;
    revision: string;
    original: string;
    text: string;
  } | null>(null);
  const [editorBusy, setEditorBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...windsurfKeys.all, "byok"],
    queryFn: windsurfApi.getByokStatus,
  });
  const operation = useMutation({
    mutationFn: ({
      action,
      expectedPath,
    }: {
      action: "sync" | "restore" | "enable" | "disable" | "open";
      expectedPath: string;
    }) => {
      switch (action) {
        case "sync":
          return windsurfApi.syncByok(expectedPath);
        case "restore":
          return windsurfApi.restoreByok(expectedPath);
        case "enable":
          return windsurfApi.setByokEnabled(expectedPath, true);
        case "disable":
          return windsurfApi.setByokEnabled(expectedPath, false);
        case "open":
          return windsurfApi.openByokConfig(expectedPath);
      }
    },
    onSuccess: (_, { action }) => {
      if (action !== "open") {
        void query.refetch();
        toast.success(t("windsurf.byok.saved"));
      }
    },
    onError: (error) => toast.error(String(error)),
    onSettled: () => setRestorePath(null),
  });

  async function openEditor(path: string) {
    setEditorBusy(true);
    setEditError(null);
    try {
      const { revision, text } = await windsurfApi.getByokEditDocument(path);
      setEditor({ path, revision, text, original: text });
    } catch (error) {
      toast.error(String(error));
    } finally {
      setEditorBusy(false);
    }
  }

  async function saveEditor() {
    if (!editor || editorBusy || editor.text === editor.original) return;
    setEditorBusy(true);
    setEditError(null);
    try {
      await windsurfApi.saveByokEdit(editor.path, editor.revision, editor.text);
      setEditor(null);
      void query.refetch();
      toast.success(t("windsurf.byok.saved"));
    } catch (error) {
      setEditError(String(error));
    } finally {
      setEditorBusy(false);
    }
  }

  const config = query.data;
  const disabled = operation.isPending || query.isFetching || editorBusy;

  return (
    <section className="rounded-xl border border-border-default bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-base font-semibold">
            {t("windsurf.byok.title")}
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t("windsurf.byok.description")}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => void query.refetch()}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            {t("windsurf.actions.detect")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !config?.localExists}
            onClick={() => config && void openEditor(config.path)}
          >
            <Pencil className="mr-2 h-4 w-4" />
            {t("windsurf.byok.edit")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !config?.localExists}
            onClick={() =>
              config &&
              operation.mutate({ action: "open", expectedPath: config.path })
            }
          >
            <ExternalLink className="mr-2 h-4 w-4" />
            {t("windsurf.byok.open")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || config?.enabled == null}
            onClick={() =>
              config &&
              operation.mutate({ action: "sync", expectedPath: config.path })
            }
          >
            <Save className="mr-2 h-4 w-4" />
            {t("windsurf.byok.sync")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || config?.enabled == null}
            onClick={() =>
              config &&
              operation.mutate({
                action: config.enabled === false ? "enable" : "disable",
                expectedPath: config.path,
              })
            }
          >
            {config?.enabled === false
              ? t("windsurf.byok.enable")
              : t("windsurf.byok.disable")}
          </Button>
          {config?.hasSnapshot && (
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => setRestorePath(config.path)}
            >
              <RotateCcw className="mr-2 h-4 w-4" />
              {t("windsurf.byok.restore")}
            </Button>
          )}
        </div>
      </div>

      <div className="mt-4 space-y-2 text-sm">
        {config?.path && (
          <div className="break-all font-mono text-xs text-muted-foreground">
            {config.path}
          </div>
        )}
        {query.isError ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive"
          >
            {String(query.error)}
          </div>
        ) : query.isPending ? (
          <div className="text-muted-foreground">{t("common.loading")}</div>
        ) : !config?.localExists ? (
          <div className="text-muted-foreground">
            {t("windsurf.byok.noLocal")}
          </div>
        ) : config.enabled == null ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive">
            {t("windsurf.byok.invalid")}
          </div>
        ) : (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
            <span>
              {config.enabled
                ? t("windsurf.byok.enabled")
                : t("windsurf.byok.disabled")}
            </span>
            {config.providerCount !== null && (
              <span>
                {t("windsurf.byok.providerCount", {
                  count: config.providerCount,
                })}
              </span>
            )}
          </div>
        )}
      </div>

      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !editorBusy) setEditor(null);
        }}
      >
        <DialogContent
          className="max-w-3xl"
          onEscapeKeyDown={(event) => {
            if (editorBusy) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("windsurf.byok.edit")}</DialogTitle>
            <DialogDescription>
              {t("windsurf.byok.editDescription")}
            </DialogDescription>
          </DialogHeader>
          {editor && (
            <div className="flex min-h-0 flex-auto flex-col gap-2 px-6">
              <p className="break-all font-mono text-xs text-muted-foreground">
                {editor.path}
              </p>
              <Textarea
                aria-label={t("windsurf.byok.edit")}
                value={editor.text}
                disabled={editorBusy}
                className="h-[50vh] min-h-0 resize-none font-mono text-xs"
                onChange={(event) => {
                  const text = event.target.value;
                  setEditor({ ...editor, text });
                  setEditError(null);
                }}
              />
              {editError && (
                <p role="alert" className="text-sm text-destructive">
                  {editError}
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={editorBusy}
              onClick={() => setEditor(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              disabled={
                editorBusy || !editor || editor.text === editor.original
              }
              onClick={() => void saveEditor()}
            >
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        isOpen={restorePath !== null}
        title={t("windsurf.byok.restoreTitle")}
        message={`${t("windsurf.byok.restoreMessage")}\n\n${restorePath ?? ""}`}
        confirmText={t("windsurf.byok.restore")}
        pending={operation.isPending}
        onCancel={() => setRestorePath(null)}
        onConfirm={() => {
          if (restorePath) {
            operation.mutate({ action: "restore", expectedPath: restorePath });
          }
        }}
      />
    </section>
  );
}
