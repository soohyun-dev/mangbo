import type ts from "typescript";
import { findEffectSites } from "./effectSites.ts";
import { findHtmlSinkSites } from "./htmlSinkSites.ts";
import { findPromiseSites } from "./promiseSites.ts";
import type { Site } from "./site.ts";

export type { Site } from "./site.ts";

export function findSites(sourceFile: ts.SourceFile): Site[] {
  return [...findEffectSites(sourceFile), ...findPromiseSites(sourceFile), ...findHtmlSinkSites(sourceFile)];
}
