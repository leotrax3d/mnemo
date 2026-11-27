# Anthropic API and OpenAI API

Pay-per-use API keys, for when you don't use a subscription CLI, or on a home server where installing and logging into a CLI is awkward.

## Set up

- **Anthropic:** create a key in the [Claude Console](https://console.anthropic.com) → Settings → Providers → Anthropic API → paste it. Default model: `claude-opus-5-5`; you can enter another (e.g. `claude-sonnet-5-5`, `claude-haiku-5-5` for lower cost).
- **OpenAI:** create a key on the [OpenAI platform](https://platform.openai.com) → Settings → Providers → OpenAI API → paste it and choose a model. **API URL** can point at any OpenAI-compatible server (LM Studio, vLLM, OpenRouter…).

## Where the key goes

- Stored only in `<data folder>/settings.json` on this computer (file mode 0600 where supported).
- Sent only to Anthropic, or to the API URL you set for OpenAI. Never returned by Mnemo's API, never shown again in Settings ("Saved on this device"), never logged.
- **Remove** in Settings deletes it.
- If you sync your data folder, the key travels with `settings.json`; exclude that file if you don't want that.

## How Mnemo runs it

Like Ollama: Mnemo runs the tool loop itself and calls its tools in-process; only the matching skill is injected. The Anthropic adapter uses the official SDK with prompt caching, so repeated turns in a chat are cheaper. Token use per reply is logged by the server.
