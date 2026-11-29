import type { z } from "zod";

export const MNEMO_PLUGIN_API = "1.0.0";
export type PluginPermission = "filesystem" | "network";
export interface PluginManifest {
  name: string;
  version: string;
  mnemoApi: typeof MNEMO_PLUGIN_API;
  permissions: PluginPermission[];
}

export interface PluginObject<Data = unknown> {
  id: string;
  type: string;
  title: string;
  data: Data;
}

export interface PluginApi<Data> {
  storage: {
    list(): PluginObject<Data>[];
    get(id: string): PluginObject<Data> | undefined;
    save(input: { id?: string; title: string; data: Data }): PluginObject<Data>;
    remove(id: string): void;
  };
  events: { emit(name: string, data: unknown): void };
  files?: { readText(relativePath: string): string };
  network?: { fetchText(url: string): Promise<string> };
}

export type PluginViewTag =
  | "section"
  | "div"
  | "p"
  | "h2"
  | "h3"
  | "ol"
  | "li"
  | "strong"
  | "span"
  | "time"
  | "button"
  | "label"
  | "input";
export interface PluginViewNode {
  type: PluginViewTag;
  props: {
    text?: string;
    action?: string;
    name?: string;
    value?: string;
    dateTime?: string;
    layout?: "row" | "timeline";
    dragIndex?: number;
    dropAction?: string;
  };
  children: PluginView[];
}
export type PluginView = string | number | null | PluginViewNode;
export type PluginCreateElement = (
  type: PluginViewTag,
  props: PluginViewNode["props"] | null,
  ...children: PluginView[]
) => PluginViewNode;

export interface PluginTool<Input, Data> {
  description: string;
  input: z.ZodType<Input>;
  run(input: Input, api: PluginApi<Data>): unknown;
}

export function definePluginTool<Input, Data>(tool: PluginTool<Input, Data>) {
  return tool;
}

/** Local grading summary. Keep identifiers stable and exclude raw answers. */
export interface PluginAttemptOutcome {
  items: { id: string; correct: boolean }[];
}

export interface PluginDefinition<Data> {
  schema: z.ZodType<Data>;
  tools: Record<
    string,
    { description: string; input: z.ZodType; run(input: never, api: PluginApi<Data>): unknown }
  >;
  renderer(props: {
    object: PluginObject<Data>;
    state: unknown;
    createElement: PluginCreateElement;
  }): PluginView;
  action?(props: {
    object: PluginObject<Data>;
    state: unknown;
    action: string;
    fields: Record<string, string>;
    recordAttempt?: (outcome: PluginAttemptOutcome) => void;
  }): unknown;
  review?(object: PluginObject<Data>): { id: string; prompt: string; answer: string }[];
  exporters?: Record<string, (object: PluginObject<Data>) => string>;
}

export function definePlugin<Data>(definition: PluginDefinition<Data>): PluginDefinition<Data> {
  return definition;
}

export interface PluginStatus {
  directory: string;
  manifest?: PluginManifest;
  fingerprint?: string;
  status: "active" | "pending" | "denied" | "error";
  error?: string;
}
