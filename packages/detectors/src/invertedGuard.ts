import ts from "typescript";
import { lineOf, visitDescendants } from "./ast.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/site.ts";

const RULE_ID = "inverted-guard";
/** 값이 잘못됐는지 묻는 이름: `isInvalidDate`, `isNotValidUrl` */
const INVALIDITY_CHECK = /^is(Invalid|NotValid)[A-Z0-9_]/;
/** 에러의 종류를 가리는 이름(`isInvalidGrantError`)은 값이 쓸 만한지 묻는 게 아니다 */
const ERROR_KIND = /(Error|Exception|Grant)$/;

/** `!isInvalidX(value)`면 그 호출 */
function negatedInvalidityCheck(condition: ts.Expression): { call: ts.CallExpression; name: string; value: ts.Identifier } | undefined {
  let expression = condition;
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  if (!ts.isPrefixUnaryExpression(expression) || expression.operator !== ts.SyntaxKind.ExclamationToken) return undefined;
  const call = expression.operand;
  if (!ts.isCallExpression(call)) return undefined;
  const callee = call.expression;
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  if (!name || !INVALIDITY_CHECK.test(name) || ERROR_KIND.test(name)) return undefined;
  const value = call.arguments[0];
  if (call.arguments.length !== 1 || !value || !ts.isIdentifier(value)) return undefined;
  return { call, name, value };
}

/** `return;`, `return null;`, `return undefined;`, `return false;`, 또는 그것 하나만 든 블록 */
function returnsNothing(statement: ts.Statement): boolean {
  if (ts.isBlock(statement)) return statement.statements.length === 1 && returnsNothing(statement.statements[0]!);
  if (!ts.isReturnStatement(statement)) return false;
  const value = statement.expression;
  return (
    !value ||
    value.kind === ts.SyntaxKind.NullKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isIdentifier(value) && value.text === "undefined")
  );
}

/** 뒤따르는 문장들이 그 값을 호출 인자나 속성 접근으로 쓰는가: 쓸 만한 값이라고 믿고 쓴다 */
function usesValue(statements: readonly ts.Statement[], name: string): boolean {
  let used = false;
  for (const statement of statements) {
    visitDescendants(statement, (node) => {
      if (used || !ts.isIdentifier(node) || node.text !== name) return;
      const parent = node.parent;
      if ((ts.isCallExpression(parent) && parent.arguments.includes(node)) || (ts.isPropertyAccessExpression(parent) && parent.expression === node)) used = true;
    });
  }
  return used;
}

interface InvertedSpot {
  guard: ts.IfStatement;
  name: string;
  value: string;
}

function spotsIn(sourceFile: ts.SourceFile): InvertedSpot[] {
  const spots: InvertedSpot[] = [];
  visitDescendants(sourceFile, (node) => {
    if (!ts.isBlock(node) || !node.parent || !ts.isFunctionLike(node.parent)) return;
    node.statements.forEach((statement, index) => {
      if (!ts.isIfStatement(statement) || statement.elseStatement || !returnsNothing(statement.thenStatement)) return;
      const check = negatedInvalidityCheck(statement.expression);
      if (!check || !usesValue(node.statements.slice(index + 1), check.value.text)) return;
      spots.push({ guard: statement, name: check.name, value: check.value.text });
    });
  });
  return spots;
}

/** 거꾸로 된 것 같은 검사마다 지점 하나. 판정은 detectInvertedGuards가 구조로 확정한다. */
export function findInvertedGuardSites(sourceFile: ts.SourceFile): Site[] {
  return spotsIn(sourceFile).map((spot) => ({
    ruleId: RULE_ID,
    startLine: lineOf(sourceFile, spot.guard),
    endLine: lineOf(sourceFile, spot.guard),
    question: `This returns early when \`${spot.name}(${spot.value})\` is false, i.e. when \`${spot.value}\` is valid. Is the negation inverted?`,
  }));
}

/**
 * `if (!isInvalidDate(date)) return null;` 뒤에서 `date`를 쓰면 검사가 거꾸로다:
 * 값이 쓸 만할 때 나가 버리고, 잘못된 값일 때만 아래 코드가 그 값을 쓴다.
 */
export function detectInvertedGuards(sourceFile: ts.SourceFile): Signal[] {
  return spotsIn(sourceFile).map((spot) => ({
    detectorId: RULE_ID,
    ruleId: RULE_ID,
    kind: "alarm",
    line: lineOf(sourceFile, spot.guard),
    message: {
      en: `\`if (!${spot.name}(${spot.value}))\` returns when \`${spot.value}\` is valid, so the code below only runs with an invalid \`${spot.value}\` and then uses it. Drop the \`!\`.`,
      ko: `\`if (!${spot.name}(${spot.value}))\`는 \`${spot.value}\`가 올바를 때 나가 버린다. 아래 코드는 잘못된 \`${spot.value}\`일 때만 돌면서 그 값을 쓴다. \`!\`를 빼야 한다.`,
    },
  }));
}
