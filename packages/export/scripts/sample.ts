/** Writes a sample PDF per type (from the core fixtures) to a folder, for eyeballing layout. */
import { LearningObjectSchema, OBJECT_TYPES } from "@mnemo/core";
import { fixture } from "@mnemo/core/fixtures";
import fs from "node:fs";
import path from "node:path";
import { canExportPdf, exportPdf } from "../src/index.js";

const out = path.resolve(process.argv[2] ?? "pdf-samples");
fs.mkdirSync(out, { recursive: true });
for (const type of OBJECT_TYPES) {
  if (!canExportPdf(type)) continue;
  const obj = LearningObjectSchema.parse(fixture(type));
  const file = path.join(out, `${type}.pdf`);
  fs.writeFileSync(file, await exportPdf(obj));
  console.log(file);
}
