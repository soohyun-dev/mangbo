import type ts from "typescript";
import { parseSource } from "./ast.ts";
import type { Severity } from "./rejectionPath.ts";
import { BUILTIN_RULES, severityOfSite, signalsOf } from "./rule.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/index.ts";

export { inLanguage, type Language, type Localized, type Message, type Signal, type SignalKind } from "./signal.ts";
export { parseSource } from "./ast.ts";
export { type ConfigCache, configFileFor, configProject, projectProgram, typedSnippet, type TypedSource } from "./program.ts";
export { findSites, type Site } from "./sites/index.ts";
export type { Severity } from "./rejectionPath.ts";
export {
  type AlarmKind,
  BUILTIN_RULES,
  type Rule,
  type RuleContext,
  type RuleSignal,
  type RuleSite,
  ruleProblem,
  severityOfSite,
  signalsOf,
  sitesOf,
} from "./rule.ts";

export function detectInSource(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  return signalsOf(BUILTIN_RULES, sourceFile, checker);
}

/** 타입 정보 없이 구조만으로 분석한다. */
export function detect(code: string, fileName?: string): Signal[] {
  return detectInSource(parseSource(code, fileName));
}

/** 기본 규칙 기준 지점의 심각도. 경미(minor)는 따로 보여 주고 push를 막지 않는다. */
export function siteSeverity(sourceFile: ts.SourceFile, site: Site, checker?: ts.TypeChecker): Severity {
  const rule = BUILTIN_RULES.find((candidate) => candidate.id === site.ruleId);
  return severityOfSite(rule, sourceFile, site, checker);
}
