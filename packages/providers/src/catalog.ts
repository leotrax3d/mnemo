import { DEFAULT_ANTHROPIC_MODEL } from "./anthropic.js";
import { DEFAULT_OPENAI_MODEL } from "./openai.js";
import type { ProviderId } from "./types.js";

/** Static facts about each provider for the picker and Settings → Providers. */
export interface ProviderMeta {
  id: ProviderId;
  label: string;
  kind: "cli" | "local" | "api-key";
  /** Suggested models; the user may type any other. Empty: the provider's own default. */
  models: string[];
  defaultModel?: string;
  /** Setup steps, shown when the provider isn't available. Commands in backticks. */
  setup: string[];
}

export const PROVIDER_CATALOG: ProviderMeta[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    kind: "cli",
    models: ["sonnet", "opus", "haiku"],
    setup: [
      "Install Claude Code: `npm install -g @anthropic-ai/claude-code`",
      "Log in once in a terminal: `claude auth login`",
      "Mnemo uses your existing login and never reads or stores it.",
    ],
  },
  {
    id: "codex",
    label: "Codex",
    kind: "cli",
    models: [],
    setup: [
      "Install Codex: `npm install -g @openai/codex`",
      "Log in once in a terminal: `codex login`",
      "Mnemo uses your existing login and never reads or stores it.",
    ],
  },
  {
    id: "ollama",
    label: "Ollama",
    kind: "local",
    models: [],
    setup: [
      "Install Ollama from ollama.com and start it: `ollama serve`",
      "Pull a model that can call tools, e.g. `ollama pull qwen3`",
      "Runs fully on this device, no account needed.",
    ],
  },
  {
    id: "anthropic-api",
    label: "Anthropic API",
    kind: "api-key",
    models: [DEFAULT_ANTHROPIC_MODEL, "claude-sonnet-5-5", "claude-haiku-5-5"],
    defaultModel: DEFAULT_ANTHROPIC_MODEL,
    setup: [
      "Create an API key in the Claude Console and paste it below.",
      "The key is stored in this Mnemo data folder only and sent only to Anthropic.",
    ],
  },
  {
    id: "openai-api",
    label: "OpenAI API",
    kind: "api-key",
    models: [DEFAULT_OPENAI_MODEL],
    defaultModel: DEFAULT_OPENAI_MODEL,
    setup: [
      "Create an API key on the OpenAI platform and paste it below.",
      "The key is stored in this Mnemo data folder only and sent only to the API URL you set.",
    ],
  },
];
