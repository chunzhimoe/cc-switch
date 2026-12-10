import type { ProviderCategory } from "../types";
import type { PresetTheme } from "./claudeProviderPresets";
import type { PresetFamilyFields } from "./presetFamilies";

type DroidHttpProvider = "anthropic" | "openai" | "generic-chat-completion-api";

export interface DroidProviderPreset extends PresetFamilyFields {
  name: string;
  nameKey?: string;
  websiteUrl: string;
  category: ProviderCategory;
  icon: string;
  iconColor?: string;
  theme?: PresetTheme;
  settingsConfig: { provider: DroidHttpProvider; baseUrl: string };
}

const magpieBase = "http://127.0.0.1:3425";

export const droidPresetEntries: { id: string; preset: DroidProviderPreset }[] =
  [
    {
      id: "droid-anthropic",
      preset: {
        name: "Anthropic API",
        websiteUrl: "https://console.anthropic.com",
        category: "third_party",
        icon: "claude",
        settingsConfig: {
          provider: "anthropic",
          baseUrl: "https://api.anthropic.com",
        },
      },
    },
    {
      id: "droid-openai",
      preset: {
        name: "OpenAI API",
        websiteUrl: "https://platform.openai.com",
        category: "third_party",
        icon: "openai",
        settingsConfig: {
          provider: "openai",
          baseUrl: "https://api.openai.com/v1",
        },
      },
    },
    {
      id: "droid-openrouter",
      preset: {
        name: "OpenRouter",
        websiteUrl: "https://openrouter.ai",
        category: "aggregator",
        icon: "openrouter",
        settingsConfig: {
          provider: "generic-chat-completion-api",
          baseUrl: "https://openrouter.ai/api/v1",
        },
      },
    },
    {
      id: "droid-ollama",
      preset: {
        name: "Ollama",
        websiteUrl: "https://ollama.com",
        category: "local",
        icon: "ollama",
        settingsConfig: {
          provider: "generic-chat-completion-api",
          baseUrl: "http://127.0.0.1:11434/v1",
        },
      },
    },
    {
      id: "droid-magpie-anthropic",
      preset: {
        name: "Magpie (Anthropic Messages)",
        websiteUrl: "https://github.com/yetone/magpie",
        category: "local",
        icon: "droid",
        settingsConfig: { provider: "anthropic", baseUrl: magpieBase },
      },
    },
    {
      id: "droid-magpie-responses",
      preset: {
        name: "Magpie (OpenAI Responses)",
        websiteUrl: "https://github.com/yetone/magpie",
        category: "local",
        icon: "droid",
        settingsConfig: { provider: "openai", baseUrl: `${magpieBase}/v1` },
      },
    },
    {
      id: "droid-magpie-chat",
      preset: {
        name: "Magpie (Chat Completions)",
        websiteUrl: "https://github.com/yetone/magpie",
        category: "local",
        icon: "droid",
        settingsConfig: {
          provider: "generic-chat-completion-api",
          baseUrl: `${magpieBase}/v1`,
        },
      },
    },
  ];
