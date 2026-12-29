import ts from "typescript";
import { visitDescendants } from "./ast.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/site.ts";

const RULE_ID = "missing-interpolation";

/** 따옴표 문자열 속 `${name…}`·`${this.x}`·`${window.x}`: 백틱이 아니라서 값이 아니라 글자로 남는다 */
const DOLLAR_BRACE = /\$\{\s*((?:this|window|process|document|location|globalThis|import\.meta)\.)?([A-Za-z_]\w*)[^}]*\}/g;
/** 템플릿 글자 속 `{name}`(`$`가 빠졌다). `{{name}}`·`{name:Type}` 같은 자리표시자는 아니다 */
const BRACE_ONLY = /(?<![$\w{\\])\{([A-Za-z_]\w*)\}(?!\})/g;
/**
 * 템플릿 글자 속 단어에 붙은 `$name`(`session-$tenantId`): 중괄호가 빠졌다.
 * 띄어 쓴 `$id`는 GraphQL 변수, `?$skip`은 OData, `"$ref"`는 JSON 스키마라 보지 않는다.
 */
const DOLLAR_ONLY = /(?<=[A-Za-z0-9][-_])\$([A-Za-z_]\w*)/g;
/** 템플릿 글자 속 `?key=camelName`: 쿼리 값 자리에 변수 이름 */
const QUERY_VALUE = /[?&]([\w-]+)=([a-z]+[A-Z]\w*)(?=$|[&#])/g;

type Form = "quoted" | "brace" | "dollar" | "escaped" | "query";

interface MissingSpot {
  node: ts.Node;
  /** 글자가 적힌 줄 (긴 템플릿이면 시작 줄과 다르다) */
  line: number;
  written: string;
  name: string;
  form: Form;
}

function addBindingNames(name: ts.BindingName, names: Set<string>): void {
  if (ts.isIdentifier(name)) {
    names.add(name.text);
    return;
  }
  for (const element of name.elements) if (!ts.isOmittedExpression(element)) addBindingNames(element.name, names);
}

function addDeclaredNames(statement: ts.Statement, names: Set<string>): void {
  if (ts.isVariableStatement(statement)) {
    for (const declaration of statement.declarationList.declarations) addBindingNames(declaration.name, names);
  } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) {
    names.add(statement.name.text);
  } else if (ts.isImportDeclaration(statement) && statement.importClause && !statement.importClause.isTypeOnly) {
    const clause = statement.importClause;
    if (clause.name) names.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) if (!element.isTypeOnly) names.add(element.name.text);
  }
}

/** 이 자리에서 보이는 값 이름: 감싼 함수의 매개변수, 감싼 블록·파일에 선언된 것, for·catch 변수 */
function namesInScope(node: ts.Node): Set<string> {
  const names = new Set<string>();
  for (let scope: ts.Node | undefined = node.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) for (const parameter of scope.parameters) addBindingNames(parameter.name, names);
    if (ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope)) {
      for (const statement of scope.statements) addDeclaredNames(statement, names);
    }
    if ((ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) && scope.initializer && ts.isVariableDeclarationList(scope.initializer)) {
      for (const declaration of scope.initializer.declarations) addBindingNames(declaration.name, names);
    }
    if (ts.isCatchClause(scope) && scope.variableDeclaration) addBindingNames(scope.variableDeclaration.name, names);
  }
  return names;
}

/** `fields=jobTitle`처럼 값 자리에 필드 이름을 쓰는 쿼리가 있다. 키를 이름에 품은 변수(`token=recipientToken`)만 본다 */
function namesTheKey(key: string, name: string): boolean {
  return name.toLowerCase().includes(key.toLowerCase());
}

/** 템플릿 조각의 원문(이스케이프 그대로). `\${x}`를 가려내려면 해석된 글자가 아니라 원문이 필요하다 */
function rawText(part: ts.TemplateLiteralLikeNode, sourceFile: ts.SourceFile): string {
  return part.rawText ?? part.getText(sourceFile);
}

function templateParts(node: ts.TemplateExpression | ts.NoSubstitutionTemplateLiteral): ts.TemplateLiteralLikeNode[] {
  return ts.isTemplateExpression(node) ? [node.head, ...node.templateSpans.map((span) => span.literal)] : [node];
}

/**
 * 문자열이 코드를 만드는 중이면 그 안의 `${x}`·`{x}`는 만들어질 코드의 몫이다:
 * 정규식 문자 클래스(`[.*+?^${}()|[\]\\]`), 치환 표(`\\$&`), 안쪽 템플릿의 백틱, 그 이름을 선언하는 코드(`const i = …`).
 */
function looksLikeCode(text: string, name?: string): boolean {
  if (/\[[^\]]*\$\{\}/.test(text) || /\\\$&/.test(text) || text.includes("`")) return true;
  return name !== undefined && new RegExp(`\\b(const|let|var|function)\\s+${name}\\b`).test(text);
}

/** `<span>{i}</span>`·`={value}`·`{projectRoot}/dist`: JSX나 경로 토큰의 중괄호다 */
function braceIsSyntax(text: string, index: number, written: string): boolean {
  const before = text[index - 1];
  const after = text[index + written.length];
  return before === "=" || before === ">" || after === "<" || after === "/";
}

function spotsIn(sourceFile: ts.SourceFile): MissingSpot[] {
  const spots: MissingSpot[] = [];
  const inScope = (node: ts.Node, cache: { names?: Set<string> }, name: string) => (cache.names ??= namesInScope(node)).has(name);
  /** 문자열·템플릿 조각 안 index번째 글자의 줄. 여는 따옴표·백틱·`}` 하나를 건너뛴다 */
  const lineAt = (part: ts.Node, index: number) => sourceFile.getLineAndCharacterOfPosition(part.getStart(sourceFile) + 1 + index).line + 1;

  visitDescendants(sourceFile, (node) => {
    if (ts.isStringLiteral(node)) {
      if (looksLikeCode(node.text) || ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent)) return;
      const cache = {};
      for (const match of node.text.matchAll(DOLLAR_BRACE)) {
        const name = match[2]!;
        if (looksLikeCode(node.text, name)) continue;
        if (match[1] || inScope(node, cache, name)) spots.push({ node, line: lineAt(node, match.index), written: match[0], name: `${match[1] ?? ""}${name}`, form: "quoted" });
      }
      return;
    }
    if (!ts.isTemplateExpression(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return;
    // sql`…`·gql`…` 같은 태그 템플릿은 저마다 자리표시자 문법이 있다
    if (ts.isTaggedTemplateExpression(node.parent)) return;
    const cache = {};
    const whole = templateParts(node).map((part) => rawText(part, sourceFile)).join("");
    const generated = (name: string) => looksLikeCode(whole.replace(/\\`/g, ""), name);
    for (const part of templateParts(node)) {
      const raw = rawText(part, sourceFile);
      // 안쪽 템플릿의 백틱(\`)이 있으면 코드를 만드는 중이다: 그 안의 \${x}는 만들어질 코드의 몫
      const escapedHere = !raw.includes("\\`");
      for (const match of raw.matchAll(/\\\$\{\s*([A-Za-z_]\w*)[^}]*\}/g)) {
        if (escapedHere && !generated(match[1]!) && inScope(node, cache, match[1]!)) spots.push({ node, line: lineAt(part, match.index), written: match[0], name: match[1]!, form: "escaped" });
      }
      for (const match of raw.matchAll(BRACE_ONLY)) {
        if (braceIsSyntax(raw, match.index, match[0]) || generated(match[1]!)) continue;
        if (inScope(node, cache, match[1]!)) spots.push({ node, line: lineAt(part, match.index), written: match[0], name: match[1]!, form: "brace" });
      }
      for (const match of raw.matchAll(DOLLAR_ONLY)) {
        if (inScope(node, cache, match[1]!)) spots.push({ node, line: lineAt(part, match.index), written: match[0], name: match[1]!, form: "dollar" });
      }
      if (!ts.isTemplateExpression(node)) continue;
      for (const match of raw.matchAll(QUERY_VALUE)) {
        if (namesTheKey(match[1]!, match[2]!) && inScope(node, cache, match[2]!)) spots.push({ node, line: lineAt(part, match.index), written: match[0], name: match[2]!, form: "query" });
      }
    }
  });
  return spots;
}

function fixFor(spot: MissingSpot): { en: string; ko: string } {
  switch (spot.form) {
    case "quoted":
      return {
        en: `\`${spot.written}\` is inside quotes, so it stays as text instead of the value of \`${spot.name}\`. Use backticks.`,
        ko: `\`${spot.written}\`가 따옴표 안에 있어 \`${spot.name}\`의 값이 아니라 글자 그대로 남는다. 백틱(\`)으로 감싸야 한다.`,
      };
    case "escaped":
      return {
        en: `\`${spot.written}\` is escaped, so the template keeps it as text instead of the value of \`${spot.name}\`. Remove the backslash.`,
        ko: `\`${spot.written}\`가 이스케이프돼 템플릿이 \`${spot.name}\`의 값 대신 글자를 남긴다. 역슬래시를 빼야 한다.`,
      };
    default:
      return {
        en: `This template writes the text \`${spot.written}\`, not the value of \`${spot.name}\`. Write \`\${${spot.name}}\`.`,
        ko: `이 템플릿은 \`${spot.name}\`의 값이 아니라 \`${spot.written}\`라는 글자를 그대로 쓴다. \`\${${spot.name}}\`로 써야 한다.`,
      };
  }
}

/** 문자열에 보이는 변수가 글자로 적힌 곳마다 지점 하나. 판정은 detectMissingInterpolation이 구조로 확정한다. */
export function findMissingInterpolationSites(sourceFile: ts.SourceFile): Site[] {
  return spotsIn(sourceFile).map((spot) => ({
    ruleId: RULE_ID,
    startLine: spot.line,
    endLine: spot.line,
    question: `The string contains \`${spot.written}\` as plain text while \`${spot.name}\` is in scope. Was its value meant?`,
  }));
}

/**
 * 값을 넣으려던 자리에 변수 이름이 글자로 남은 곳:
 * 따옴표 속 `'${name}'`, 템플릿 속 `{name}`·`$name`·`\${name}`, `?token=recipientToken`.
 * 그 이름이 이 자리에서 보이는 변수일 때만 본다.
 */
export function detectMissingInterpolation(sourceFile: ts.SourceFile): Signal[] {
  return spotsIn(sourceFile).map((spot) => ({
    detectorId: RULE_ID,
    ruleId: RULE_ID,
    kind: "alarm",
    line: spot.line,
    message: fixFor(spot),
  }));
}
