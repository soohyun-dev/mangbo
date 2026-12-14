import type ts from "typescript";
import { parseSource } from "./ast.ts";
import { detectContainedPromises } from "./containedPromise.ts";
import { detectMissingRejectionPaths, promiseSiteSeverity, type Severity } from "./rejectionPath.ts";
import { detectSerializedDomHtml } from "./serializedDomHtml.ts";
import { detectEffectCleanupPairs } from "./effectCleanupPairs.ts";
import { detectEffectReturnsSubscription } from "./effectReturnsSubscription.ts";
import { detectInlineListenerRemoval } from "./inlineListenerRemoval.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/index.ts";
import { detectUnawaitedPromiseInTry } from "./unawaitedPromiseInTry.ts";

export type { Signal, SignalKind } from "./signal.ts";
export { parseSource } from "./ast.ts";
export { projectProgram, typedSnippet, type TypedSource } from "./program.ts";
export { findSites, type Site } from "./sites/index.ts";
export type { Severity } from "./rejectionPath.ts";

/** 타입 정보(checker)가 없으면 타입이 필요한 탐지기는 신호를 내지 않는다. */
type Detector = (sourceFile: ts.SourceFile, checker?: ts.TypeChecker) => Signal[];

const DETECTORS: Detector[] = [
  detectInlineListenerRemoval,
  detectUnawaitedPromiseInTry,
  detectEffectReturnsSubscription,
  detectEffectCleanupPairs,
  detectContainedPromises,
  detectMissingRejectionPaths,
  detectSerializedDomHtml,
];

export function detectInSource(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  return DETECTORS.flatMap((detector) => detector(sourceFile, checker));
}

/** 타입 정보 없이 구조만으로 분석한다. */
export function detect(code: string, fileName?: string): Signal[] {
  return detectInSource(parseSource(code, fileName));
}

/**
 * 지점의 심각도. 경미(minor)는 실패해도 사용자 피드백만 빠지는 경우로, 따로 보여 주고 push를 막지 않는다.
 * 지금은 then 체인 룰만 경로의 출처로 나눈다. 나머지 룰은 크리티컬.
 */
export function siteSeverity(sourceFile: ts.SourceFile, site: Site, checker?: ts.TypeChecker): Severity {
  return site.ruleId === "unhandled-promise" ? promiseSiteSeverity(sourceFile, site.startLine, checker) : "critical";
}
