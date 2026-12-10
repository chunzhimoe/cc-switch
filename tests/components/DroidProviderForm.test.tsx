import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AddProviderDialog } from "@/components/providers/AddProviderDialog";
import { DroidProviderForm } from "@/components/providers/forms/DroidProviderForm";
import { createTestQueryClient } from "../utils/testQueryClient";

beforeAll(() => {
  Element.prototype.scrollIntoView ??= vi.fn();
  window.matchMedia ??= vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

vi.mock("@/lib/query/queries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/query/queries")>();
  return {
    ...actual,
    useProvidersQuery: () => ({ data: { providers: {} } }),
  };
});

type NativeEditorProps = {
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
};

vi.mock("@/components/providers/forms/shared", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/providers/forms/shared")
    >();
  return {
    ...actual,
    NativeConfigEditor: ({ value, onChange, error }: NativeEditorProps) => (
      <div>
        <textarea
          aria-label="Droid JSON"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {error ? <p role="alert">{error}</p> : null}
      </div>
    ),
  };
});

function renderWithClient(ui: ReactElement) {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      {ui}
    </QueryClientProvider>,
  );
}

function setupNew(onSubmit = vi.fn()) {
  renderWithClient(
    <AddProviderDialog
      open
      appId="droid"
      onSubmit={onSubmit}
      onOpenChange={() => {}}
    />,
  );
  return onSubmit;
}

function setupEdit(
  settingsConfig: Record<string, unknown>,
  onSubmit = vi.fn(),
) {
  renderWithClient(
    <DroidProviderForm
      appId="droid"
      providerId="magpie/example"
      initialData={{ name: "Imported", settingsConfig }}
      submitLabel="common.save"
      onSubmit={onSubmit}
      onCancel={() => {}}
    />,
  );
  return onSubmit;
}

const editor = () => screen.getByLabelText("Droid JSON") as HTMLTextAreaElement;
const editorJson = () => JSON.parse(editor().value) as Record<string, unknown>;

describe("DroidProviderForm", () => {
  it.each([
    {
      presetName: "Magpie (Anthropic Messages)",
      provider: "anthropic",
      baseUrl: "http://127.0.0.1:3425",
    },
    {
      presetName: "Magpie (OpenAI Responses)",
      provider: "openai",
      baseUrl: "http://127.0.0.1:3425/v1",
    },
    {
      presetName: "Magpie (Chat Completions)",
      provider: "generic-chat-completion-api",
      baseUrl: "http://127.0.0.1:3425/v1",
    },
  ])(
    "adds $presetName as native Droid configuration",
    async ({ presetName, provider, baseUrl }) => {
      const submit = setupNew();
      fireEvent.click(await screen.findByRole("button", { name: presetName }));

      expect(editorJson()).toEqual({ provider, baseUrl });
      expect(editorJson()).not.toHaveProperty("apiKey");
      expect(editorJson()).not.toHaveProperty("model");
      expect(screen.getByRole("button", { name: "common.add" })).toBeDisabled();

      fireEvent.change(screen.getByLabelText("droid.model"), {
        target: { value: "example/sonnet" },
      });
      const add = screen.getByRole("button", { name: "common.add" });
      expect(add).toBeEnabled();
      fireEvent.click(add);

      await waitFor(() => expect(submit).toHaveBeenCalledOnce());
      const payload = submit.mock.calls[0][0];
      expect(payload.providerKey).toBe(
        presetName === "Magpie (Anthropic Messages)"
          ? "Magpie-Anthropic-Messages"
          : presetName === "Magpie (OpenAI Responses)"
            ? "Magpie-OpenAI-Responses"
            : "Magpie-Chat-Completions",
      );
      expect(payload.category).toBe("local");
      expect(payload.settingsConfig).toEqual({
        provider,
        baseUrl,
        model: "example/sonnet",
      });
      expect(payload.settingsConfig).not.toHaveProperty("env");
    },
  );

  it("edits advanced fields while preserving unknown native keys", async () => {
    const submit = setupEdit({
      id: "custom:magpie/example",
      displayName: "Imported",
      provider: "anthropic",
      model: "example/model",
      baseUrl: "https://example.test",
      maxOutputTokens: 16000,
      maxContextLimit: 200000,
      reasoningEffort: "high",
      baseModelId: "claude-sonnet-4-6",
      noImageSupport: false,
      extraHeaders: { "x-test": "kept" },
    });

    expect(screen.getByLabelText("droid.maxContextLimit")).toHaveValue(
      "200000",
    );
    expect(screen.getByLabelText("droid.maxOutputTokens")).toHaveValue("16000");
    expect(screen.getByLabelText("droid.reasoningEffort")).toHaveValue("high");
    expect(screen.getByLabelText("droid.baseModelId")).toHaveValue(
      "claude-sonnet-4-6",
    );
    const imageInput = screen.getByRole("combobox", {
      name: "droid.imageInput",
    });
    expect(imageInput).toHaveTextContent("common.enabled");

    fireEvent.change(screen.getByLabelText("droid.maxContextLimit"), {
      target: { value: "240000" },
    });
    fireEvent.change(screen.getByLabelText("droid.maxOutputTokens"), {
      target: { value: "" },
    });
    fireEvent.keyDown(imageInput, { key: "Enter" });
    fireEvent.click(
      await screen.findByRole("option", { name: "droid.imageInputDisabled" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const payload = submit.mock.calls[0][0];
    expect(payload.providerKey).toBe("magpie/example");
    expect(JSON.parse(payload.settingsConfig)).toEqual({
      provider: "anthropic",
      model: "example/model",
      baseUrl: "https://example.test",
      maxContextLimit: 240000,
      reasoningEffort: "high",
      baseModelId: "claude-sonnet-4-6",
      noImageSupport: true,
      extraHeaders: { "x-test": "kept" },
    });
  });

  it("handles malformed model JSON safely and reflects repaired raw fields", async () => {
    const submit = setupEdit({
      provider: "anthropic",
      model: "example/model",
      baseUrl: "https://example.test",
    });

    fireEvent.change(editor(), {
      target: {
        value: JSON.stringify({
          provider: "anthropic",
          baseUrl: "https://example.test",
          model: 12,
        }),
      },
    });
    expect(screen.getByRole("button", { name: "common.save" })).toBeDisabled();
    expect(screen.getByLabelText("droid.model")).toHaveValue("");

    fireEvent.change(editor(), {
      target: {
        value: JSON.stringify({
          provider: "anthropic",
          baseUrl: "https://example.test",
          model: "example/model",
          reasoningEffort: "high",
          noImageSupport: true,
        }),
      },
    });
    expect(screen.getByRole("button", { name: "common.save" })).toBeEnabled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "providerForm.advancedOptionsToggle",
      }),
    );
    expect(screen.getByLabelText("droid.reasoningEffort")).toHaveValue("high");
    expect(
      screen.getByRole("combobox", { name: "droid.imageInput" }),
    ).toHaveTextContent("droid.imageInputDisabled");

    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    const saved = JSON.parse(submit.mock.calls[0][0].settingsConfig);
    expect(saved).toEqual({
      provider: "anthropic",
      baseUrl: "https://example.test",
      model: "example/model",
      reasoningEffort: "high",
      noImageSupport: true,
    });
    expect(saved).not.toHaveProperty("apiKey");
  });
});
