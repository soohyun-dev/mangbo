import ts from "typescript";
import { lineOf } from "./ast.ts";
import { CalleeResolver, isConst, unwrap } from "./calleeResolver.ts";
import type { Signal } from "./signal.ts";
import { findHtmlSinkTargets } from "./sites/htmlSinkSites.ts";

const SERIALIZING_PROPERTIES = new Set(["outerHTML", "innerHTML"]);
const MAX_HOPS = 3;

/** 타입이 DOM 요소인가: 직렬화 속성과 tagName을 가진다 */
function isElementType(type: ts.Type): boolean {
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => !!part.getProperty("outerHTML") && !!part.getProperty("tagName"));
}

/**
 * 이미 만들어진 DOM 요소를 직렬화한 HTML인가 (`svg.outerHTML`).
 * 브라우저는 직렬화할 때 텍스트를 이스케이프하므로, 문자열을 이어 붙인 HTML과 달리 입력이 스크립트로 바뀌지 않는다.
 * 이름만 같은 다른 객체의 속성을 피하려고 타입이 DOM 요소일 때만 인정한다.
 */
function isSerializedDom(value: ts.Expression, checker: ts.TypeChecker, resolver: CalleeResolver, hops = 0): boolean {
  const expression = unwrap(value);
  if (ts.isPropertyAccessExpression(expression) && SERIALIZING_PROPERTIES.has(expression.name.text)) {
    return isElementType(checker.getTypeAtLocation(expression.expression));
  }
  if (ts.isIdentifier(expression) && hops < MAX_HOPS) {
    const declaration = resolver.declarationOf(expression);
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && isConst(declaration)) {
      return isSerializedDom(declaration.initializer, checker, resolver, hops + 1);
    }
  }
  return false;
}

/** DOM 직렬화 결과를 HTML로 넣는 곳은 안전 신호 (타입 정보 필요) */
export function detectSerializedDomHtml(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  if (!checker) return [];
  const resolver = new CalleeResolver(checker);
  return findHtmlSinkTargets(sourceFile)
    .filter((target) => isSerializedDom(target.value, checker, resolver))
    .map((target) => ({
      detectorId: "serialized-dom-html",
      ruleId: "html-injection",
      kind: "safe" as const,
      line: lineOf(sourceFile, target.node),
      message: {
        en: "The value serializes an existing DOM element, so input cannot turn into script.",
        ko: "이미 만들어진 DOM 요소를 직렬화한 값이라 입력이 스크립트로 바뀌지 않는다.",
      },
    }));
}
