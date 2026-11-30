import { getQuickJS, type QuickJSHandle, type QuickJSDeferredPromise } from "quickjs-emscripten";
import { ValidationError } from "@mnemo/core";

export type Bridge = (method: string, args: unknown) => unknown;

// Every invocation gets a fresh runtime. Only JSON crosses the boundary.
export async function runPlugin(
  source: string,
  operation: string,
  input: unknown,
  grants: readonly string[],
  bridge: Bridge,
): Promise<unknown> {
  const quickjs = await getQuickJS();
  using vm = quickjs.newContext();
  const deadline = Date.now() + 4_000;
  vm.runtime.setMemoryLimit(32 * 1024 * 1024);
  vm.runtime.setMaxStackSize(512 * 1024);
  vm.runtime.setInterruptHandler(() => Date.now() >= deadline);
  const pending = new Map<QuickJSDeferredPromise, Promise<void>>();
  let calls = 0;
  let closed = false;
  using host = vm.newFunction("host", (method, args) => {
    try {
      if (++calls > 128) throw new Error("Plugin exceeded its capability call limit");
      const result = bridge(vm.getString(method), JSON.parse(vm.getString(args)));
      if (!(result instanceof Promise)) return vm.newString(JSON.stringify(result ?? null));
      const task = vm.newPromise();
      const work = result.then(
        (value: unknown) => {
          if (!closed) {
            using handle = vm.newString(JSON.stringify(value ?? null));
            task.resolve(handle);
          }
        },
        () => {
          if (!closed) {
            using error = vm.newError("Plugin capability failed");
            task.reject(error);
          }
        },
      );
      pending.set(task, work);
      return task.handle;
    } catch (error) {
      return {
        error: vm.newError(error instanceof Error ? error.message : "Plugin capability failed"),
      };
    }
  });
  using program = vm.unwrapResult(vm.evalCode(BOOTSTRAP));
  using code = vm.newString(source);
  using request = vm.newString(JSON.stringify({ operation, input, grants }));
  const unwrap = (result: { error?: QuickJSHandle; value?: QuickJSHandle }) => {
    if ("error" in result && result.error) {
      using error = result.error;
      const message = vm.getProp(error, "message");
      try {
        throw new ValidationError(vm.getString(message).slice(0, 500) || "Plugin execution failed");
      } finally {
        message.dispose();
      }
    }
    if (!result.value) throw new ValidationError("Plugin execution failed");
    return result.value;
  };

  try {
    using promise = unwrap(vm.callFunction(program, vm.undefined, code, request, host));
    for (;;) {
      // Execute one job at a time so a self-replenishing microtask queue has a deadline.
      if (Date.now() >= deadline) throw new ValidationError("Plugin execution timed out");
      const jobs = vm.runtime.executePendingJobs(1);
      if (jobs.error) {
        jobs.error.dispose();
        throw new ValidationError("Plugin execution failed");
      }
      const state = vm.getPromiseState(promise);
      if (state.type === "fulfilled") {
        using value = state.value;
        const json = vm.getString(value);
        if (json.length > 2_000_000) throw new ValidationError("Plugin result is too large");
        return JSON.parse(json) as unknown;
      }
      if (state.type === "rejected") {
        unwrap({ error: state.error }).dispose();
      }
      if (jobs.value) continue;
      if (!pending.size) throw new ValidationError("Plugin left an unresolved promise");
      const completed = await Promise.race(
        [...pending].map(([task, work]) => work.then(() => task)),
      );
      pending.delete(completed);
      completed.dispose();
    }
  } finally {
    closed = true;
    for (const task of pending.keys()) task.dispose();
  }
}

const BOOTSTRAP = `(async (source, request, host) => {
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const has = Object.hasOwn;
  const call = (method, ...args) => parse(host(method, stringify(args)));
  const { operation, input, grants } = parse(request);
  const module = { exports: {} };
  new Function("module", "exports", source)(module, module.exports);
  const plugin = module.exports.default;
  if (!plugin || typeof plugin.schema?.safeParse !== "function" ||
      typeof plugin.renderer !== "function" || !plugin.tools) {
    throw new Error("Expected default export with schema, renderer and tools");
  }
  const validate = (schema, value) => {
    const result = schema.safeParse(value);
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  };
  const dispatch = {
    describe: () => ({
      tools: Object.entries(plugin.tools).map(([name, tool]) => ({
        name, description: tool.description, inputSchema: tool.input.toJSONSchema({ io: "input" }),
      })),
      review: typeof plugin.review === "function",
      exporters: Object.keys(plugin.exporters ?? {}),
    }),
    tool: () => {
      if (!has(plugin.tools, input.name)) throw new Error("Unknown plugin tool");
      const tool = plugin.tools[input.name];
      const api = {
        storage: {
          list: () => call("list"),
          get: (id) => call("get", id) ?? undefined,
          save: (obj) => call("save", { ...obj, data: validate(plugin.schema, obj.data) }),
          remove: (id) => call("remove", id),
        },
        events: { emit: (name, data) => call("emit", name, data) },
        ...(grants.includes("filesystem") ? { files: { readText: (file) => call("file", file) } } : {}),
        ...(grants.includes("network") ? {
          network: { fetchText: async (url) => parse(await host("fetch", stringify([url]))) },
        } : {}),
      };
      return tool.run(validate(tool.input, input.args), api);
    },
    validateArchiveData: () => {
      validate(plugin.schema, input);
      return true;
    },
    render: () => plugin.renderer({
      ...input,
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
    }),
    action: () => plugin.action?.({
      ...input,
      recordAttempt: (outcome) => call("recordAttempt", outcome),
    }),
    review: () => plugin.review?.(input) ?? [],
    export: () => {
      if (!has(plugin.exporters ?? {}, input.format)) throw new Error("Unknown exporter");
      return plugin.exporters[input.format](input.object);
    },
  };
  return stringify((await dispatch[operation]()) ?? null);
})`;
