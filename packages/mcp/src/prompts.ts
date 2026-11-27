/**
 * MCP prompts for standard actions. UI chips and canvas buttons trigger these instead of free
 * text, so every request carries the right skill and nothing else.
 */
import { getSkill } from "@mnemo/skills";
import { McpError, ErrorCode, type GetPromptResult } from "@modelcontextprotocol/sdk/types.js";

interface PromptArg {
  name: string;
  description: string;
  required?: boolean;
}

export interface PromptDef {
  name: string;
  description: string;
  arguments: PromptArg[];
  task(args: Record<string, string>): string;
  /** Skill to append; defaults to the skill with the prompt's name. */
  skill?: string;
}

const sourceId: PromptArg = { name: "sourceId", description: "Source to use (optional)" };
const objectId = (required: boolean): PromptArg => ({
  name: "objectId",
  description: required ? "Object the item belongs to" : "Existing object to extend (optional)",
  required,
});
const count: PromptArg = { name: "count", description: "How many items (optional)" };
const language: PromptArg = {
  name: "language",
  description: "Output language, e.g. en, de (optional)",
};

function common(a: Record<string, string>, noun: string): string {
  const parts: string[] = [];
  if (a.sourceId)
    parts.push(
      `Use source ${a.sourceId}; read its table of contents first and cite the chunks you use.`,
    );
  if (a.objectId)
    parts.push(
      `Extend the existing object ${a.objectId} with add_items instead of creating a new one.`,
    );
  if (a.count) parts.push(`Make about ${a.count} ${noun}.`);
  if (a.language) parts.push(`Write in language "${a.language}".`);
  return parts.join(" ");
}

export const PROMPTS: PromptDef[] = [
  {
    name: "make-flashcards",
    description: "Create a flashcard deck from a source or topic",
    arguments: [sourceId, objectId(false), count, language],
    task: (a) => `Create flashcards. ${common(a, "cards")}`,
  },
  {
    name: "make-mindmap",
    description: "Create a mind map of a source or topic",
    arguments: [sourceId, objectId(false), language],
    task: (a) => `Create a mind map. ${common(a, "nodes")}`,
  },
  {
    name: "make-vocab",
    description: "Create a vocabulary list from a source or topic",
    arguments: [sourceId, objectId(false), count, language],
    task: (a) =>
      `Create a vocabulary list. ${common(a, "entries")}${a.language ? " The language is the translation language." : ""}`,
  },
  {
    name: "make-quiz",
    description: "Create a quiz to check understanding",
    arguments: [sourceId, objectId(false), count, language],
    task: (a) => `Create a quiz. ${common(a, "questions")}`,
  },
  {
    name: "practice-weak-spots",
    description: "Build targeted practice from the items the learner struggles with",
    arguments: [count, language],
    task: (a) =>
      `Build targeted practice for my weak spots. ${a.count ? `Use about ${a.count} questions. ` : ""}${a.language ? `Write in language "${a.language}".` : ""}`,
  },
  {
    name: "explain-mistake",
    description: "Explain why an answer to an item is right or wrong",
    arguments: [
      objectId(true),
      { name: "itemId", description: "The item I got wrong", required: true },
      { name: "answer", description: "What I answered (optional)" },
      language,
    ],
    task: (a) =>
      `Explain item ${a.itemId ?? "?"} of object ${a.objectId ?? "?"}.${a.answer ? ` I answered: "${a.answer}".` : ""}${a.language ? ` Answer in language "${a.language}".` : ""}`,
  },
  {
    name: "expand-node",
    description: "Add child nodes under one mind-map node",
    arguments: [
      objectId(true),
      { name: "nodeId", description: "Node to expand", required: true },
      count,
      language,
    ],
    skill: "make-mindmap",
    task: (a) =>
      `Expand node ${a.nodeId ?? "?"} of mind map ${a.objectId ?? "?"}: read it with get_object, then add ${a.count ?? "3-5"} child nodes under it with add_items (parentId ${a.nodeId ?? "?"}). Don't change other nodes.${a.language ? ` Write in language "${a.language}".` : ""}`,
  },
];

export function renderPrompt(name: string, args: Record<string, string>): GetPromptResult {
  const def = PROMPTS.find((p) => p.name === name);
  if (!def) throw new McpError(ErrorCode.InvalidParams, `unknown prompt "${name}"`);
  for (const a of def.arguments) {
    if (a.required && !args[a.name]) {
      throw new McpError(ErrorCode.InvalidParams, `${a.name}: required`);
    }
  }
  const skill = getSkill(def.skill ?? name);
  const guide = skill ? `\n\n---\n\n${skill.body}` : "";
  return {
    description: def.description,
    messages: [
      { role: "user", content: { type: "text", text: `${def.task(args).trim()}${guide}` } },
    ],
  };
}
