import type ts from "typescript";
import { findEffectSites } from "./effectSites.ts";
import { findHtmlSinkSites } from "./htmlSinkSites.ts";
import { findPromiseSites } from "./promiseSites.ts";
import type { Site } from "./site.ts";

export type { Site } from "./site.ts";

/** 같은 룰·같은 범위의 지점은 하나만 묻는다. `void p.then(...)`은 void와 then 체인 양쪽에서 잡힌다. */
function uniqueSites(sites: Site[]): Site[] {
  const seen = new Set<string>();
  return sites.filter((site) => {
    const key = `${site.ruleId}:${site.startLine}:${site.endLine}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function findSites(sourceFile: ts.SourceFile): Site[] {
  return uniqueSites([
    ...findEffectSites(sourceFile),
    ...findPromiseSites(sourceFile),
    ...findHtmlSinkSites(sourceFile),
  ]);
}
