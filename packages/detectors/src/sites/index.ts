import type ts from "typescript";
import { BUILTIN_RULES, sitesOf } from "../rule.ts";
import type { Site } from "./site.ts";

export type { Site } from "./site.ts";

/** 기본 규칙의 의심 지점 */
export function findSites(sourceFile: ts.SourceFile): Site[] {
  return sitesOf(BUILTIN_RULES, sourceFile);
}
