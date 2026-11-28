import {
  IdSchema,
  InstallBody,
  NotFoundError,
  OllamaPullBody,
  OpenLoginBody,
  RECOMMENDED_OLLAMA_MODEL,
  TestConnectionBody,
  UpdateSetupBody,
  ValidationError,
  type SetupStatus,
} from "@mnemo/core";
import { DEFAULT_OLLAMA_HOST } from "@mnemo/providers";
import type { FastifyInstance, FastifyRequest } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readLocator, suggestedDataRoot, writeLocator } from "../config.js";
import type { AppContext } from "../context.js";
import { parse } from "../http.js";
import { isLocalRequest } from "../remote/auth.js";
import { diagnosticsZip, runDoctor } from "./doctor.js";
import { SetupTasks } from "./tasks.js";
import { openLoginTerminal } from "./terminal.js";

export interface SetupOptions {
  /** Mnemo's config folder (data folder choice). */
  homeDir: string;
  dataRootFromEnv: boolean;
  port: number;
  version: string;
  tasks?: SetupTasks;
  openLogin?: typeof openLoginTerminal;
}

export const SAMPLE_DECK = {
  type: "deck",
  title: "Sample: how memory works",
  tags: ["sample"],
  cards: [
    {
      kind: "basic",
      front: "What is **spaced repetition**?",
      back: "Reviewing material at growing intervals, just before you would forget it.",
    },
    {
      kind: "basic",
      front: "Why does testing yourself beat rereading?",
      back: "Retrieval strengthens memory more than recognition (the *testing effect*).",
    },
    {
      kind: "cloze",
      front: "Mnemo schedules reviews with the {{c1::FSRS}} algorithm.",
      back: "",
    },
    {
      kind: "reverse",
      front: "Forgetting curve",
      back: "How quickly memory fades without review (Ebbinghaus, 1885)",
    },
    {
      kind: "basic",
      front: "What should you press when you couldn't recall an answer?",
      back: "**Again**: the card comes back soon. Be honest; it makes the schedule fit you.",
    },
  ],
};

class ForbiddenError extends Error {
  readonly statusCode = 403;
}

/** Installs, terminals and folder changes run on this machine only, never from a phone. */
function requireLocal(req: FastifyRequest): void {
  if (!isLocalRequest(req))
    throw new ForbiddenError("This only works on the computer Mnemo runs on.");
}

function platform(): SetupStatus["platform"] {
  const p = process.platform;
  return p === "win32" || p === "darwin" || p === "linux" ? p : "other";
}

/** Setup wizard and Diagnostics under /api. */
export function registerSetupRoutes(api: FastifyInstance, ctx: AppContext, o: SetupOptions): void {
  const settings = ctx.agents.settings;
  const tasks =
    o.tasks ??
    new SetupTasks({ onDone: () => void ctx.agents.listProviders(true).catch(() => undefined) });
  const openLogin = o.openLogin ?? openLoginTerminal;

  const status = (req: FastifyRequest): SetupStatus => {
    const s = settings.get();
    const next = o.dataRootFromEnv
      ? ctx.dataRoot
      : path.resolve(readLocator(o.homeDir).dataDir ?? ctx.dataRoot);
    return {
      completed: s.setupCompleted,
      dataRoot: ctx.dataRoot,
      nextDataRoot: next,
      suggestedDataRoot: suggestedDataRoot(),
      dataRootFromEnv: o.dataRootFromEnv,
      restartNeeded: next !== ctx.dataRoot,
      autoApprove: s.autoApprove,
      platform: platform(),
      local: isLocalRequest(req),
      recommendedOllamaModel: RECOMMENDED_OLLAMA_MODEL,
    };
  };

  api.get("/setup", (req) => status(req));

  api.put("/setup", (req) => {
    const body = parse(UpdateSetupBody, req.body);
    if (body.dataDir !== undefined) {
      requireLocal(req);
      if (o.dataRootFromEnv)
        throw new ValidationError("dataDir: set by --data-dir / MNEMO_DATA_DIR; change it there");
      if (!path.isAbsolute(body.dataDir))
        throw new ValidationError(
          "dataDir: use a full path, e.g. C:\\Users\\you\\Documents\\Mnemo Data",
        );
      const dir = path.resolve(body.dataDir);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
      } catch {
        throw new ValidationError(`dataDir: can't create or write ${dir}`);
      }
      writeLocator(o.homeDir, { dataDir: dir });
    }
    if (body.autoApprove !== undefined) requireLocal(req);
    settings.updateFlags({
      ...(body.completed !== undefined ? { setupCompleted: body.completed } : {}),
      ...(body.autoApprove !== undefined ? { autoApprove: body.autoApprove } : {}),
    });
    return status(req);
  });

  api.post("/setup/install", (req, reply) => {
    requireLocal(req);
    return reply.status(202).send(tasks.install(parse(InstallBody, req.body).provider));
  });

  api.post("/setup/ollama-pull", (req, reply) => {
    requireLocal(req);
    const { model } = parse(OllamaPullBody, req.body);
    const host = settings.provider("ollama").host ?? DEFAULT_OLLAMA_HOST;
    return reply.status(202).send(tasks.ollamaPull(host, model));
  });

  api.get("/setup/tasks/:id", (req) => {
    const { id } = parse(z.object({ id: IdSchema }), req.params);
    const t = tasks.get(id);
    if (!t) throw new NotFoundError(`task "${id}" not found`);
    return t;
  });

  api.post("/setup/login", (req) => {
    requireLocal(req);
    return openLogin(parse(OpenLoginBody, req.body).provider);
  });

  /** "Try with a sample deck": a short deck about learning itself. */
  api.post("/workspaces/:wsId/sample", (req, reply) => {
    const { wsId } = parse(z.object({ wsId: IdSchema }), req.params);
    return reply.status(201).send(ctx.store.createObject(wsId, SAMPLE_DECK));
  });

  api.post("/setup/test", async (req) => {
    const { provider } = parse(TestConnectionBody, req.body);
    return ctx.agents.testConnection(provider);
  });

  const doctor = () => {
    const s = settings.get();
    return runDoctor({
      version: o.version,
      dataRoot: ctx.dataRoot,
      port: o.port,
      mode: "server",
      defaultProvider: s.defaultProvider,
      ollama: {
        host: s.providers.ollama?.host ?? DEFAULT_OLLAMA_HOST,
        model: s.providers.ollama?.model,
      },
      hasKey: (id) => Boolean(s.providers[id]?.apiKey),
    });
  };

  api.get("/diagnostics", () => doctor());

  api.get("/diagnostics.zip", async (_req, reply) => {
    const bytes = diagnosticsZip(await doctor(), ctx.dataRoot);
    const stamp = new Date().toISOString().slice(0, 10);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", `attachment; filename="mnemo-diagnostics-${stamp}.zip"`)
      .header("cache-control", "no-store")
      .send(Buffer.from(bytes));
  });
}
