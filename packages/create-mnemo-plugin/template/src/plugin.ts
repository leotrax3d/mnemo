import { z } from "zod";
import type { PluginApi, PluginDefinition } from "./api.js";

const schema = z.strictObject({ text: z.string().min(1) });
type Data = z.output<typeof schema>;
const create = schema.extend({ title: z.string().min(1) });

export default {
  schema,
  tools: {
    create: {
      description: "Create a plugin note.",
      input: create,
      run: ({ title, text }: z.output<typeof create>, api: PluginApi<Data>) =>
        api.storage.save({ title, data: { text } }),
    },
  },
  renderer: ({ object, createElement: h }) => h("p", null, object.data.text),
} satisfies PluginDefinition<Data>;
