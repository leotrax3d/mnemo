import { writeFileSync } from "node:fs";
import { paletteStylesheet } from "../../../packages/core/src/palette.ts";

writeFileSync(new URL("../src/palette.css", import.meta.url), paletteStylesheet());
