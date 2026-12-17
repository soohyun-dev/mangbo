import ts from "typescript";
import { lineOf, visitDescendants } from "./ast.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/site.ts";

const RULE_ID = "near-miss-key";
/** 이보다 짧은 키는 한 글자 차이가 흔한 다른 이름이다 (`get`·`set`, `sm`·`md`) */
const MIN_KEY_LENGTH = 6;

/** 한 글자를 더하거나, 빼거나, 바꾸거나, 이웃한 두 글자를 맞바꾸면 같아지는가 */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return shorter.slice(i) === longer.slice(i + 1);
}

/** 처음 다른 글자. 숫자만 다르면(`dall-e-2`·`dall-e-3`) 일부러 다른 이름이다 */
function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return (a.length >= b.length ? a : b)[i] ?? "";
}

function isNearMiss(used: string, key: string): boolean {
  return oneEditApart(used, key) && used.toLowerCase() !== key.toLowerCase() && !/\d/.test(firstDifference(used, key));
}

/**
 * 객체 리터럴 안(깊이 무관)에 따옴표로 적은 키. `'artifact-model': ...`처럼 따옴표로 적은 키는 찾아 쓰는 이름이고,
 * `defaultValues:`처럼 식별자로 적은 키는 대개 옵션 이름이라 부르는 키와 견주지 않는다.
 */
function keysIn(initializer: ts.Expression): Set<string> {
  const keys = new Set<string>();
  visitDescendants(initializer, (node) => {
    if (!ts.isPropertyAssignment(node) && !ts.isMethodDeclaration(node)) return;
    const name = node.name;
    if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) keys.add(name.text);
  });
  return keys;
}

/** 받는 쪽 변수가 프로젝트 코드에서 객체 리터럴을 품은 값으로 만들어졌으면 그 초기값 */
function definingInitializer(receiver: ts.Identifier, checker: ts.TypeChecker): ts.Expression | undefined {
  let symbol = checker.getSymbolAtLocation(receiver);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.declarations?.[0];
  if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return undefined;
  const file = declaration.getSourceFile();
  if (file.isDeclarationFile || /[\\/]node_modules[\\/]/.test(file.fileName)) return undefined;
  return declaration.initializer;
}

interface NearMiss {
  literal: ts.StringLiteralLike;
  used: string;
  key: string;
  receiver: string;
  method: string;
}

function nearMisses(sourceFile: ts.SourceFile, checker: ts.TypeChecker | undefined): NearMiss[] {
  if (!checker) return [];
  const found: NearMiss[] = [];
  const keyCache = new Map<ts.Expression, Set<string>>();
  visitDescendants(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const receiver = node.expression.expression;
    const literal = node.arguments[0];
    if (!ts.isIdentifier(receiver) || !literal || !ts.isStringLiteralLike(literal) || literal.text.length < MIN_KEY_LENGTH) return;
    const initializer = definingInitializer(receiver, checker);
    if (!initializer) return;
    let keys = keyCache.get(initializer);
    if (!keys) keyCache.set(initializer, (keys = keysIn(initializer)));
    if (keys.has(literal.text)) return;
    const near = [...keys].filter((key) => isNearMiss(literal.text, key));
    if (near.length !== 1) return;
    found.push({ literal, used: literal.text, key: near[0]!, receiver: receiver.text, method: node.expression.name.text });
  });
  return found;
}

/** 정의된 키와 한 글자만 다른 키로 부르는 곳마다 지점 하나. 판정은 detectNearMissKeys가 구조로 확정한다. */
export function findNearMissKeySites(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Site[] {
  return nearMisses(sourceFile, checker).map((miss) => ({
    ruleId: RULE_ID,
    startLine: lineOf(sourceFile, miss.literal),
    endLine: lineOf(sourceFile, miss.literal),
    question: `\`${miss.receiver}\` defines the key '${miss.key}' but this call asks for '${miss.used}'. Is '${miss.used}' a typo?`,
  }));
}

/**
 * `myProvider.languageModel('artifacts-model')`처럼, 받는 쪽 객체를 만든 코드에 없는 키를 부르는데
 * 거기 적힌 키 하나와 한 글자만 다르면 오타다. 키 타입이 string이라 타입 검사는 통과하고 실행할 때 깨진다.
 */
export function detectNearMissKeys(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  return nearMisses(sourceFile, checker).map((miss) => ({
    detectorId: RULE_ID,
    ruleId: RULE_ID,
    kind: "alarm",
    line: lineOf(sourceFile, miss.literal),
    message: {
      en: `\`${miss.receiver}.${miss.method}('${miss.used}')\`: \`${miss.receiver}\` is defined with the key '${miss.key}', not '${miss.used}'. The key is a plain string, so type checking passes and the lookup fails at run time. Use '${miss.key}'.`,
      ko: `\`${miss.receiver}.${miss.method}('${miss.used}')\`: \`${miss.receiver}\`를 만든 코드에는 '${miss.used}' 키가 없고 '${miss.key}' 키가 있다. 키가 그냥 문자열이라 타입 검사는 통과하고 실행할 때 찾지 못한다. '${miss.key}'로 고쳐야 한다.`,
    },
  }));
}
