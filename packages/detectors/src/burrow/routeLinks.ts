import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";

/**
 * 흐름 점검: 사라진 페이지를 아직 가리키는 링크.
 * 이번 변경으로 페이지·API·public 파일이 지워지거나 옮겨졌는데, 다른 곳의 `href="/..."`,
 * `router.push("/...")`, `fetch("/api/...")`는 그대로 남은 경우다. 타입 검사로는 드러나지 않는다.
 *
 * Next.js 프로젝트(next.config가 있는 폴더)에서만 본다. 판단할 수 없는 경우는 모두 건너뛴다:
 * basePath, 미들웨어 rewrite, 앞부분이 변수인 링크.
 */

export interface RouteBreak {
  /** 링크가 있는 파일 (저장소 기준 경로) */
  file: string;
  line: number;
  link: string;
  /** 링크가 가리키던, 이번에 사라진 파일 */
  cause: string;
}

export interface RouteLinkInput {
  /** 기준 시점 저장소 파일 목록 (저장소 기준 경로) */
  baseFiles: string[];
  /** 지금 저장소 파일 목록 */
  headFiles: string[];
  /** 지금 내용 읽기 */
  read: (file: string) => string | undefined;
}

export type Segment = { kind: "static"; text: string } | { kind: "dynamic" } | { kind: "catchAll"; optional: boolean };

export interface Route {
  segments: Segment[];
  file: string;
}

/** 링크 경로의 한 칸: 글자 그대로, 또는 변수(무엇이든 될 수 있음) */
type LinkSegment = { kind: "literal"; text: string } | { kind: "wildcard" };

export const NEXT_CONFIG = /(^|\/)next\.config\.(js|mjs|cjs|ts|mts)$/;
const PAGE_EXTENSIONS = "(tsx|ts|jsx|js|mdx|md)";
const APP_ENTRY = new RegExp(`^(page|route)\\.${PAGE_EXTENSIONS}$`);
const PAGES_ENTRY = new RegExp(`\\.${PAGE_EXTENSIONS}$`);
const SCANNED_SOURCE = /\.(tsx|ts|jsx|js|mts|mjs|cts|cjs)$/;
const NAVIGATION_CALLS = new Set(["push", "replace", "prefetch", "redirect", "permanentRedirect", "fetch"]);
const LINK_PROPERTIES = new Set(["href", "pathname"]);
const WILDCARD_MARK = "\u0000";

/** Next 메타데이터 파일이 만드는 주소 */
const METADATA_ROUTES: Record<string, string> = {
  sitemap: "sitemap.xml",
  robots: "robots.txt",
  manifest: "manifest.webmanifest",
};

function staticSegments(path: string): Segment[] {
  return path
    .split("/")
    .filter(Boolean)
    .map((text) => ({ kind: "static", text }));
}

/** 폴더 이름 한 칸을 주소 한 칸으로. 주소에 나타나지 않으면 null, 라우트가 아니면 undefined */
function folderSegment(name: string): Segment | null | undefined {
  if (name.startsWith("_")) return undefined;
  if (/^\(\.{1,3}\)/.test(name)) return undefined;
  if (name.startsWith("(") && name.endsWith(")")) return null;
  if (name.startsWith("@")) return null;
  if (name.startsWith("[[...")) return { kind: "catchAll", optional: true };
  if (name.startsWith("[...")) return { kind: "catchAll", optional: false };
  if (name.startsWith("[")) return { kind: "dynamic" };
  return { kind: "static", text: name };
}

function folderSegments(folders: string[]): Segment[] | undefined {
  const segments: Segment[] = [];
  for (const folder of folders) {
    const segment = folderSegment(folder);
    if (segment === undefined) return undefined;
    if (segment) segments.push(segment);
  }
  return segments;
}

/** 앱 폴더 하나의 파일 목록에서 라우트 목록 */
function appRoutes(files: string[], appDir: string): Route[] {
  const routes: Route[] = [];
  for (const file of files) {
    if (!file.startsWith(`${appDir}/`)) continue;
    const parts = file.slice(appDir.length + 1).split("/");
    const name = parts.pop()!;
    const segments = folderSegments(parts);
    if (!segments) continue;
    if (APP_ENTRY.test(name)) routes.push({ segments, file });
    const metadata = METADATA_ROUTES[name.replace(/\.\w+$/, "")];
    if (metadata) routes.push({ segments: [...segments, { kind: "static", text: metadata }], file });
  }
  return routes;
}

function pagesRoutes(files: string[], pagesDir: string): Route[] {
  const routes: Route[] = [];
  for (const file of files) {
    if (!file.startsWith(`${pagesDir}/`) || !PAGES_ENTRY.test(file)) continue;
    const parts = file.slice(pagesDir.length + 1).replace(PAGES_ENTRY, "").split("/");
    if (parts.at(-1) === "index") parts.pop();
    if (parts.some((part) => part.startsWith("_"))) continue;
    const segments = folderSegments(parts);
    if (segments) routes.push({ segments, file });
  }
  return routes;
}

function publicRoutes(files: string[], publicDir: string): Route[] {
  return files
    .filter((file) => file.startsWith(`${publicDir}/`))
    .map((file) => ({ segments: staticSegments(file.slice(publicDir.length + 1)), file }));
}

/** next.config의 redirects/rewrites source를 라우트로: 그 주소는 설정이 처리한다 */
function configRoutes(configText: string, configFile: string): Route[] {
  const routes: Route[] = [];
  for (const match of configText.matchAll(/source:\s*["'`]([^"'`]+)["'`]/g)) {
    const segments: Segment[] = match[1]
      .split("/")
      .filter(Boolean)
      .map((part) => {
        if (/^:\w+\*$/.test(part) || part.includes("(.*)")) return { kind: "catchAll", optional: true };
        if (/^:\w+\+$/.test(part)) return { kind: "catchAll", optional: false };
        if (part.startsWith(":")) return { kind: "dynamic" };
        return { kind: "static", text: part };
      });
    routes.push({ segments, file: configFile });
  }
  return routes;
}

/** 앱 하나(next.config 폴더)의 라우트 전체 */
function routesOf(files: string[], appRoot: string, configText: string, configFile: string): Route[] {
  const at = (dir: string) => (appRoot ? `${appRoot}/${dir}` : dir);
  return [
    ...appRoutes(files, at("app")),
    ...appRoutes(files, at("src/app")),
    ...pagesRoutes(files, at("pages")),
    ...pagesRoutes(files, at("src/pages")),
    ...publicRoutes(files, at("public")),
    ...configRoutes(configText, configFile),
  ];
}

/** 앱 하나의 페이지·API 라우트 (public 파일과 next.config 주소는 빼고) */
export function pageRoutes(files: string[], appRoot: string): Route[] {
  const at = (dir: string) => (appRoot ? `${appRoot}/${dir}` : dir);
  return [
    ...appRoutes(files, at("app")),
    ...appRoutes(files, at("src/app")),
    ...pagesRoutes(files, at("pages")),
    ...pagesRoutes(files, at("src/pages")),
  ];
}

function matches(route: Segment[], link: LinkSegment[]): boolean {
  if (route.length === 0) return link.every((segment) => segment.kind === "wildcard");
  const [head, ...rest] = route;
  if (head.kind === "catchAll") {
    const start = head.optional ? 0 : 1;
    for (let taken = start; taken <= link.length; taken++) {
      if (matches(rest, link.slice(taken))) return true;
    }
    return false;
  }
  if (link.length === 0) return false;
  const [first, ...others] = link;
  // 변수 칸은 여러 칸이 될 수도 있다 ("a/b"): 너그럽게 맞춘다
  if (first.kind === "wildcard") {
    return matches(rest, others) || matches(route, others) || matches(rest, link.slice(0));
  }
  if (head.kind === "dynamic") return matches(rest, others);
  return head.text === safeDecode(first.text) && matches(rest, others);
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function resolves(routes: Route[], link: LinkSegment[]): Route | undefined {
  return routes.find((route) => matches(route.segments, link));
}

/** 링크 글자를 경로 칸으로. 저장소 안 주소가 아니면 undefined */
function linkSegments(path: string): LinkSegment[] | undefined {
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith(`/${WILDCARD_MARK}`)) return undefined;
  const clean = path.split(/[?#]/)[0];
  return clean
    .split("/")
    .filter(Boolean)
    .map((text) => (text.includes(WILDCARD_MARK) ? { kind: "wildcard" } : { kind: "literal", text }));
}

/** 식이 링크 글자인가: 문자열, 또는 앞부분이 고정된 템플릿 */
function linkText(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => WILDCARD_MARK + span.literal.text).join("");
  }
  if (ts.isJsxExpression(node)) return linkText(node.expression);
  if (ts.isParenthesizedExpression(node)) return linkText(node.expression);
  return undefined;
}

function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

interface FoundLink {
  line: number;
  text: string;
}

/** 파일 안의 링크: href 속성·속성값, 이동 함수와 fetch의 첫 인자 */
function linksIn(sourceFile: ts.SourceFile): FoundLink[] {
  const links: FoundLink[] = [];
  const add = (node: ts.Node, value: ts.Node | undefined) => {
    const text = linkText(value);
    if (text?.startsWith("/")) {
      links.push({ line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1, text });
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && LINK_PROPERTIES.has(node.name.getText(sourceFile))) add(node, node.initializer);
    if (ts.isPropertyAssignment(node) && LINK_PROPERTIES.has(node.name.getText(sourceFile))) add(node, node.initializer);
    if (ts.isCallExpression(node) && NAVIGATION_CALLS.has(calleeName(node) ?? "")) add(node, node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return links;
}

/** 판단할 수 없는 앱: basePath가 있거나 미들웨어가 주소를 바꿔 쓴다 */
function isUnpredictable(configText: string, files: string[], appRoot: string, read: RouteLinkInput["read"]): boolean {
  if (/\bbasePath\b/.test(configText)) return true;
  const at = (path: string) => (appRoot ? `${appRoot}/${path}` : path);
  return files
    .filter((file) => /^(src\/)?(middleware|proxy)\.(ts|js|mjs)$/.test(appRoot ? relative(appRoot, file) : file))
    .some((file) => file.startsWith(at("")) && /\brewrite\s*\(/.test(read(file) ?? ""));
}

/** 이번에 사라진 라우트를 아직 가리키는 링크를 찾는다 */
export function findRouteBreaks({ baseFiles, headFiles, read }: RouteLinkInput): RouteBreak[] {
  const breaks: RouteBreak[] = [];
  const configs = headFiles.filter((file) => NEXT_CONFIG.test(file));

  for (const configFile of configs) {
    const appRoot = dirname(configFile) === "." ? "" : dirname(configFile);
    const configText = read(configFile) ?? "";
    if (isUnpredictable(configText, headFiles, appRoot, read)) continue;

    const headRoutes = routesOf(headFiles, appRoot, configText, configFile);
    const headSet = new Set(headFiles);
    const removed = routesOf(baseFiles, appRoot, "", configFile).filter((route) => !headSet.has(route.file));
    if (removed.length === 0) continue;

    const inApp = (file: string) => !appRoot || file.startsWith(`${appRoot}/`);
    for (const file of headFiles.filter((path) => SCANNED_SOURCE.test(path) && inApp(path) && !path.includes("node_modules/"))) {
      const text = read(file);
      if (text === undefined) continue;
      const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      for (const link of linksIn(sourceFile)) {
        const segments = linkSegments(link.text);
        if (!segments) continue;
        const lost = resolves(removed, segments);
        if (!lost || resolves(headRoutes, segments)) continue;
        breaks.push({ file, line: link.line, link: link.text.replaceAll(WILDCARD_MARK, "…"), cause: lost.file });
      }
    }
  }
  return breaks;
}

/** 디스크에서 읽기 (저장소 기준 경로) */
export function diskReader(root: string): RouteLinkInput["read"] {
  return (file) => {
    try {
      return readFileSync(join(root, file), "utf8");
    } catch {
      return undefined;
    }
  };
}
