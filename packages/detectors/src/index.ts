import type ts from "typescript";
import { parseSource } from "./ast.ts";
import { detectContainedPromises } from "./containedPromise.ts";
import { detectMissingRejectionPaths } from "./rejectionPath.ts";
import { detectEffectCleanupPairs } from "./effectCleanupPairs.ts";
import { detectEffectReturnsSubscription } from "./effectReturnsSubscription.ts";
import { detectInlineListenerRemoval } from "./inlineListenerRemoval.ts";
import type { Signal } from "./signal.ts";
import { detectUnawaitedPromiseInTry } from "./unawaitedPromiseInTry.ts";

export type { Signal, SignalKind } from "./signal.ts";
export { parseSource } from "./ast.ts";
export { projectProgram, typedSnippet, type TypedSource } from "./program.ts";
export { findSites, type Site } from "./sites/index.ts";

/** 타입 정보(checker)가 없으면 타입이 필요한 탐지기는 신호를 내지 않는다. */
type Detector = (sourceFile: ts.SourceFile, checker?: ts.TypeChecker) => Signal[];

const DETECTORS: Detector[] = [
  detectInlineListenerRemoval,
  detectUnawaitedPromiseInTry,
  detectEffectReturnsSubscription,
  detectEffectCleanupPairs,
  detectContainedPromises,
  detectMissingRejectionPaths,
];

export function detectInSource(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  return DETECTORS.flatMap((detector) => detector(sourceFile, checker));
}

/** 타입 정보 없이 구조만으로 분석한다. */
export function detect(code: string, fileName?: string): Signal[] {
  return detectInSource(parseSource(code, fileName));
}
