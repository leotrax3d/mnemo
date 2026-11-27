# Ollama

Local models, no account, nothing leaves your computer (unless you choose an Ollama `:cloud` model).

## Set up

1. Install Ollama from [ollama.com](https://ollama.com) and make sure it runs (`ollama serve`, or the tray app).
2. Pull a model that can **call tools**; Mnemo needs tool calls to create learning objects:
   ```bash
   ollama pull qwen3        # good default; qwen3:4b for small machines
   ```
   Other tool-capable families: `llama3.1`, `mistral-small`, `gpt-oss`. Mnemo checks the model's capabilities and tells you if it can't call tools.
3. In Settings → Providers → Ollama: set the address if it isn't `http://127.0.0.1:11434` (e.g. Ollama on another machine in your network), choose the model, and **Use by default** if you like.

## How Mnemo runs it

- Mnemo runs the tool loop itself against Ollama's `/api/chat` (streaming), calling its own tools in-process. Only the skill that matches your request is added to the prompt, to keep the context small (`num_ctx` 16k).
- Earlier messages of the chat are sent along as text (Ollama has no sessions).
- For scans and photos, a vision model (e.g. `qwen2.5vl`, `llama3.2-vision`) set as default reads them; otherwise Mnemo uses its built-in OCR.

## Tips

- Small models make more mistakes with tool calls. Mnemo returns short, fixable errors and lints every result, so most get corrected in the same turn, but 7B+ models work noticeably better.
- To compare models on Mnemo's tasks: `pnpm evals --provider ollama:<model>` (in a checkout).
