/// <reference types="node" />

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

const src = fileURLToPath(new URL("../", import.meta.url));

function compactClass(classes: string, dimension: "size" | "w" | "h"): boolean {
  const size = String.raw`(?:[0-2](?:\.5)?|3|\[(?:[1-9]|1[0-2])px\])`;
  return new RegExp(`(?:^|[\\s:"'])${dimension}-${size}(?=$|[\\s"'])`).test(classes);
}

/** DESIGN.md explicitly uses markers inside the animation step navigator. */
function isAnimationStepMarker(node: ts.Node, file: ts.SourceFile): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isJsxElement(parent) && parent.openingElement.tagName.getText(file) === "button") {
      return parent.openingElement.attributes.properties.some(
        (attribute) =>
          ts.isJsxAttribute(attribute) &&
          attribute.name.getText(file) === "aria-label" &&
          attribute.initializer?.getText(file).includes('"animation.goTo"'),
      );
    }
  }
  return false;
}

function dotLines(source: string): number[] {
  const file = ts.createSourceFile("component.tsx", source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const element = ts.isJsxSelfClosingElement(node)
      ? node
      : ts.isJsxElement(node) &&
          node.children.every((child) => ts.isJsxText(child) && !child.getText(file).trim())
        ? node.openingElement
        : undefined;
    if (element && ["span", "div", "i"].includes(element.tagName.getText(file))) {
      const classes = element.attributes.properties
        .find(
          (attr): attr is ts.JsxAttribute =>
            ts.isJsxAttribute(attr) && attr.name.getText(file) === "className",
        )
        ?.initializer?.getText(file);
      if (
        classes &&
        !isAnimationStepMarker(element, file) &&
        /\brounded-full\b/.test(classes) &&
        (compactClass(classes, "size") ||
          (compactClass(classes, "h") && compactClass(classes, "w")))
      ) {
        lines.push(file.getLineAndCharacterOfPosition(element.getStart(file)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

it("detects compact filled circles while allowing ordinary icons, tiles, and controls", () => {
  expect(
    dotLines(
      [
        '<span className={cn("size-1.5 shrink-0 rounded-full", ready && "bg-emerald-600")} />',
        '<i className="rounded-full bg-red-500 w-[6px] h-[6px]" />',
        '<span className="size-2 rounded-full" />',
        '<span className="size-6 rounded-md"><BookOpen /></span>',
        '<button className="size-3 rounded-full" aria-label="Step 2" />',
        '<Check className="size-3 rounded-full" />',
      ]
        .map((element) => `const item = ${element};`)
        .join("\n"),
    ),
  ).toEqual([1, 2, 3]);
});

it("keeps small status dots out of the web UI", () => {
  const files = readdirSync(src, { recursive: true, withFileTypes: true });
  const dots = files.flatMap((entry) => {
    if (!entry.isFile() || !entry.name.endsWith(".tsx")) return [];
    const file = path.join(entry.parentPath, entry.name);
    return dotLines(readFileSync(file, "utf8")).map(
      (line) => `${path.relative(src, file)}:${line}`,
    );
  });
  expect(dots, "Use a visible word, an icon, or a colored tile for status and identity.").toEqual(
    [],
  );
});
