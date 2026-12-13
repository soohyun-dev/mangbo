import { parseSource } from "./ast.ts";
import { detectEffectReturnsSubscription } from "./effectReturnsSubscription.ts";
import { detectInlineListenerRemoval } from "./inlineListenerRemoval.ts";
import type { Signal } from "./signal.ts";
import { detectUnawaitedPromiseInTry } from "./unawaitedPromiseInTry.ts";

export type { Signal, SignalKind } from "./signal.ts";

const DETECTORS = [
  detectInlineListenerRemoval,
  detectUnawaitedPromiseInTry,
  detectEffectReturnsSubscription,
];

export function detect(code: string, fileName?: string): Signal[] {
  const sourceFile = parseSource(code, fileName);
  return DETECTORS.flatMap((detector) => detector(sourceFile));
}
