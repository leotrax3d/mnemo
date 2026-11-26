import path from "node:path";
import { SKILLS_DIR } from "./index.js";

/** Ollama/API prompt bundle, read by the providers' internal tool loop. Generated. */
export const BUNDLE_FILE = path.resolve(SKILLS_DIR, "..", "providers", "prompts", "skills.json");
