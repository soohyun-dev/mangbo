import { dirname } from "node:path";
import ts from "typescript";
import { NEXT_CONFIG, pageRoutes, type Route, type Segment } from "./routeLinks.ts";

/**
 * 흐름 점검: middleware matcher가 바뀌어 원래 middleware(인증·리디렉션 등)를 거치던 라우트가 빠졌다.
 * 타입 검사로는 드러나지 않고, 빠진 페이지는 아무 오류 없이 열린다.
 *
 * Next.js 프로젝트(next.config가 있는 폴더)의 `middleware`·`proxy` 파일에서 `export const config = { matcher }`만 본다.
 * 판단할 수 없는 경우는 모두 건너뛴다: 문자열이 아닌 matcher(객체·변수·템플릿), 읽을 수 없는 패턴,
 * 이번에 생기거나 사라진 middleware.
 * 이번에 새로 생긴 라우트는 보지 않는다: 기준 시점에도 있던 라우트가 빠진 것만 본다.
 */

export interface MatcherBreak {
  /** middleware 파일 (저장소 기준 경로) */
  file: string;
  /** matcher가 있는 줄 */
  line: number;
  /** 빠진 라우트 주소 (`/chat/[id]`) */
  routes: string[];
}

export interface MatcherInput {
  baseFiles: string[];
  headFiles: string[];
  readBase: (file: string) => string | undefined;
  readHead: (file: string) => string | undefined;
}

const MIDDLEWARE = /^(src\/)?(middleware|proxy)\.(ts|js|mjs|mts)$/;
/** 기본 매개변수 패턴 (path-to-regexp) */
const DEFAULT_PATTERN = "[^\\/#\\?]+?";

/** matcher 읽기: 문자열 목록, config가 없으면 null(모든 주소), 판단할 수 없으면 undefined */
interface Matcher {
  patterns: string[] | null;
  line: number;
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function stringOf(node: ts.Expression): string | undefined {
  const value = unwrap(node);
  return ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value) ? value.text : undefined;
}

export function readMatcher(file: string, text: string): Matcher | undefined {
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const lineOf = (node: ts.Node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== "config" || !declaration.initializer) continue;
      const config = unwrap(declaration.initializer);
      if (!ts.isObjectLiteralExpression(config)) return undefined;
      const property = config.properties.find((candidate) => candidate.name?.getText(sourceFile) === "matcher");
      if (!property) return { patterns: null, line: lineOf(declaration) };
      if (!ts.isPropertyAssignment(property)) return undefined;
      const value = unwrap(property.initializer);
      const single = stringOf(value);
      if (single !== undefined) return { patterns: [single], line: lineOf(property) };
      if (!ts.isArrayLiteralExpression(value)) return undefined;
      const patterns = value.elements.map((element) => stringOf(element as ts.Expression));
      if (patterns.some((pattern) => pattern === undefined)) return undefined;
      return { patterns: patterns as string[], line: lineOf(property) };
    }
  }
  // config를 내보내지 않으면 모든 주소에서 돈다. 다른 이름으로 다시 내보내는 경우는 판단하지 않는다
  if (/export\s*\{[^}]*\bconfig\b/.test(text)) return undefined;
  return { patterns: null, line: 1 };
}

function escapeRegex(text: string): string {
  return text.replace(/[.+*?^${}()[\]|\\]/g, "\\$&");
}

/** `(`부터 짝이 맞는 `)`까지의 안쪽 글자와 끝 위치. 짝이 없으면 undefined */
function group(source: string, start: number): { pattern: string; end: number } | undefined {
  let depth = 0;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (char === "\\") {
      index++;
      continue;
    }
    if (char === "(") depth++;
    if (char === ")" && --depth === 0) return { pattern: source.slice(start + 1, index), end: index + 1 };
  }
  return undefined;
}

/**
 * matcher 하나를 Next.js와 같은 정규식으로 (path-to-regexp 6: `:name`, `:name(…)`, `(…)`, 수식어 `* + ?`,
 * 앞의 `/`는 매개변수에 붙는다). Next는 `/_next/data/<빌드>` 앞부분과 `.json` 끝을 함께 받는다.
 */
export function matcherRegex(source: string): RegExp {
  let body = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      body += escapeRegex(source[index + 1] ?? "");
      index += 2;
      continue;
    }
    if (char === ":" || char === "(" || (char === "/" && (source[index + 1] === ":" || source[index + 1] === "("))) {
      const prefix = char === "/" ? "/" : "";
      if (prefix) index++;
      let pattern = DEFAULT_PATTERN;
      if (source[index] === ":") {
        const name = /^:(\w+)/.exec(source.slice(index));
        if (!name) throw new Error(`matcher: ${source}`);
        index += name[0].length;
      }
      if (source[index] === "(") {
        const found = group(source, index);
        if (!found) throw new Error(`matcher: ${source}`);
        pattern = found.pattern;
        index = found.end;
      }
      const modifier = /[*+?]/.test(source[index] ?? "") ? source[index++] : "";
      const one = `(?:${pattern})`;
      const p = escapeRegex(prefix);
      if (modifier === "*") body += `(?:${p}${one}(?:${p}${one})*)?`;
      else if (modifier === "+") body += `${p}${one}(?:${p}${one})*`;
      else if (modifier === "?") body += `(?:${p}${one})?`;
      else body += `${p}${one}`;
      continue;
    }
    body += escapeRegex(char);
    index++;
  }
  return new RegExp(`^(?:\\/_next\\/data\\/[^/]{1,})?${body}(?:\\.json)?[\\/#\\?]?$`, "i");
}

/** 라우트의 예시 주소: 동적 칸은 아무 값, catch-all은 한 칸과 두 칸 (선택이면 없는 것도) */
function samplePaths(segments: Segment[]): string[] {
  let paths = [""];
  for (const segment of segments) {
    if (segment.kind === "static") paths = paths.map((path) => `${path}/${segment.text}`);
    else if (segment.kind === "dynamic") paths = paths.map((path) => `${path}/mangbo1`);
    else {
      const more = paths.flatMap((path) => [`${path}/mangbo1`, `${path}/mangbo1/mangbo2`]);
      paths = segment.optional ? [...paths, ...more] : more;
    }
  }
  return paths.map((path) => path || "/");
}

function displayPath(segments: Segment[]): string {
  const parts = segments.map((segment) => {
    if (segment.kind === "static") return segment.text;
    if (segment.kind === "dynamic") return "[id]";
    return segment.optional ? "[[...slug]]" : "[...slug]";
  });
  return `/${parts.join("/")}`;
}

function covers(regexes: RegExp[] | null, path: string): boolean {
  return regexes === null || regexes.some((regex) => regex.test(path));
}

function compile(matcher: Matcher): RegExp[] | null | undefined {
  if (matcher.patterns === null) return null;
  try {
    return matcher.patterns.map(matcherRegex);
  } catch {
    return undefined;
  }
}

const MAX_LISTED = 5;

/** middleware matcher가 바뀌어 빠진, 기준 시점에도 있던 라우트 */
export function findMatcherBreaks({ baseFiles, headFiles, readBase, readHead }: MatcherInput): MatcherBreak[] {
  const breaks: MatcherBreak[] = [];
  const baseSet = new Set(baseFiles);
  for (const configFile of headFiles.filter((file) => NEXT_CONFIG.test(file))) {
    const appRoot = dirname(configFile) === "." ? "" : dirname(configFile);
    const local = (file: string) => (appRoot ? (file.startsWith(`${appRoot}/`) ? file.slice(appRoot.length + 1) : undefined) : file);
    const middleware = headFiles.filter((file) => MIDDLEWARE.test(local(file) ?? ""));
    if (middleware.length !== 1 || !baseSet.has(middleware[0])) continue;
    const file = middleware[0];
    const headText = readHead(file);
    const baseText = readBase(file);
    if (headText === undefined || baseText === undefined || headText === baseText) continue;

    const before = readMatcher(file, baseText);
    const after = readMatcher(file, headText);
    if (!before || !after) continue;
    const beforeRegexes = compile(before);
    const afterRegexes = compile(after);
    if (beforeRegexes === undefined || afterRegexes === undefined) continue;

    const kept: Route[] = pageRoutes(headFiles, appRoot).filter((route) => baseSet.has(route.file));
    const lost = kept.filter((route) =>
      samplePaths(route.segments).some((path) => covers(beforeRegexes, path) && !covers(afterRegexes, path)),
    );
    if (lost.length === 0) continue;
    const routes = [...new Set(lost.map((route) => displayPath(route.segments)))];
    breaks.push({ file, line: after.line, routes: routes.slice(0, MAX_LISTED).concat(routes.length > MAX_LISTED ? [`+${routes.length - MAX_LISTED}`] : []) });
  }
  return breaks;
}
