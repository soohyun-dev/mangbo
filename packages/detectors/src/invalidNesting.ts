import ts from "typescript";
import { lineOf, visitDescendants } from "./ast.ts";
import type { Signal } from "./signal.ts";
import type { Site } from "./sites/site.ts";

const RULE_ID = "invalid-nesting";

/** `<p>` 안에 오면 브라우저가 `<p>`를 먼저 닫아 버리는 태그 */
const CLOSES_PARAGRAPH = new Set([
  "address", "article", "aside", "blockquote", "details", "dialog", "div", "dl", "fieldset", "figcaption", "figure",
  "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "main", "menu", "nav", "ol", "p",
  "pre", "section", "table", "ul",
]);
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
/** `<a>`를 그리는 라우터 링크 컴포넌트를 내보내는 모듈 */
const LINK_MODULES = new Set(["next/link", "react-router-dom", "react-router", "@remix-run/react", "@tanstack/react-router"]);

type JsxTag = ts.JsxElement | ts.JsxSelfClosingElement;

interface NestingSpot {
  /** 코드에 쓴 이름(`DialogDescription`)과 그것이 그리는 태그(`p`) */
  outer: string;
  outerTag: string;
  inner: string;
  innerTag: string;
  node: JsxTag;
}

function tagName(node: JsxTag): string {
  return (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText();
}

function attributes(node: JsxTag): ts.JsxAttributes {
  return ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes;
}

function hasAttribute(node: JsxTag, name: string): boolean {
  return attributes(node).properties.some((property) => ts.isJsxAttribute(property) && property.name.getText() === name);
}

/** 이름이 어디서 들여온 무엇인가: `import { Dialog as D } from "radix-ui"`면 D → { module: "radix-ui", name: "Dialog" } */
interface ImportOrigin {
  module: string;
  /** 내보낸 이름. 기본 내보내기는 "default", 네임스페이스는 "*" */
  name: string;
}

function importOrigin(sourceFile: ts.SourceFile, local: string): ImportOrigin | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
    const module = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause.name?.text === local) return { module, name: "default" };
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === local) return { module, name: "*" };
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if (element.name.text === local) return { module, name: (element.propertyName ?? element.name).text };
    }
  }
  return undefined;
}

function attributeValue(node: JsxTag, name: string): string | undefined | null {
  const attribute = attributes(node).properties.find((property) => ts.isJsxAttribute(property) && property.name.getText() === name);
  if (!attribute || !ts.isJsxAttribute(attribute)) return undefined;
  const value = attribute.initializer;
  if (value && ts.isStringLiteral(value)) return value.text;
  return null; // 값을 모른다
}

/** 다른 태그로 바꿔 그리게 하는 속성: 무엇을 그릴지 모른다 */
const RETAGGING = ["as", "component", "asChild", "render"];

/** MUI Typography: variant가 없거나 본문이면 `<p>` */
function typographyTag(node: JsxTag): string | undefined {
  if (hasAttribute(node, "paragraph")) return "p";
  const variant = attributeValue(node, "variant");
  if (variant === undefined || variant === "body1" || variant === "body2") return "p";
  return variant !== null && HEADINGS.has(variant) ? variant : undefined;
}

/**
 * 라이브러리 컴포넌트가 그리는 태그. `member`는 `Card.Text`의 `Text`처럼 들여온 이름 뒤에 붙은 이름이다.
 * 기본 태그를 바꾸는 속성(as, component, asChild)이 있으면 모른다.
 */
function libraryTag(origin: ImportOrigin, member: string | undefined, node: JsxTag): string | undefined {
  const { module, name } = origin;
  const part = member ?? name;
  if (/^@radix-ui\/react-(alert-)?dialog$/.test(module) && (name === "*" || name === part)) {
    return part === "Description" ? "p" : part === "Title" ? "h2" : undefined;
  }
  if (module === "radix-ui" && (name === "Dialog" || name === "AlertDialog") && member) {
    return member === "Description" ? "p" : member === "Title" ? "h2" : undefined;
  }
  if (/^@(mui\/material|material-ui\/core)(\/(Typography|DialogContentText))?$/.test(module)) {
    const component = module.endsWith("/Typography") ? "Typography" : module.endsWith("/DialogContentText") ? "DialogContentText" : part;
    if (component === "DialogContentText") return "p";
    if (component === "Typography") return typographyTag(node);
    return undefined;
  }
  if (/^react-bootstrap(\/Card)?$/.test(module) && (part === "Text" || (module.endsWith("/Card") && member === "Text"))) {
    return (name === "Card" || module.endsWith("/Card")) && member === "Text" ? "p" : undefined;
  }
  if ((module === "@chakra-ui/react" || module === "@mantine/core") && part === "Text" && !member) return "p";
  return undefined;
}

/**
 * 정의를 따라갈 수 없을 때(tsconfig가 없거나 모노레포 패키지를 못 찾을 때) shadcn 관례로 본다:
 * `ui/dialog`(`@workspace/ui/components/dialog`도)·`ui/alert-dialog`·`ui/sheet`·`ui/drawer`의 `…Description`은 Radix Description, 곧 `<p>`.
 */
function shadcnTag(origin: ImportOrigin): string | undefined {
  return /(^|\/)ui(\/components)?\/(dialog|alert-dialog|sheet|drawer)$/.test(origin.module) && /Description$/.test(origin.name) ? "p" : undefined;
}

/** 컴포넌트 선언이 돌려주는 맨 바깥 JSX. 하나로 정해지지 않으면 undefined */
function rootElement(declaration: ts.Node): JsxTag | undefined {
  let fn: ts.Node | undefined = declaration;
  if (ts.isVariableDeclaration(fn)) fn = fn.initializer;
  // forwardRef(fn)·memo(fn)·React.forwardRef(fn)
  while (fn && ts.isCallExpression(fn) && /(^|\.)(forwardRef|memo)$/.test(fn.expression.getText())) fn = fn.arguments[0];
  if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) || !fn.body) return undefined;
  let returned: ts.Expression | undefined;
  if (ts.isBlock(fn.body)) {
    // if 안의 return까지 센다: 조건에 따라 다른 태그를 그리면 하나로 정할 수 없다
    const returns: ts.ReturnStatement[] = [];
    const collect = (node: ts.Node) => {
      if (ts.isReturnStatement(node)) returns.push(node);
      if (!ts.isFunctionLike(node)) ts.forEachChild(node, collect);
    };
    ts.forEachChild(fn.body, collect);
    if (returns.length !== 1) return undefined;
    returned = returns[0]!.expression;
  } else {
    returned = fn.body;
  }
  while (returned && ts.isParenthesizedExpression(returned)) returned = returned.expression;
  return returned && (ts.isJsxElement(returned) || ts.isJsxSelfClosingElement(returned)) ? returned : undefined;
}

/** 받은 children이 그 태그 안으로 들어가는가: `{...props}`를 펼치거나 `{children}`을 넣는다 */
function passesChildren(root: JsxTag): boolean {
  if (attributes(root).properties.some(ts.isJsxSpreadAttribute)) return true;
  if (!ts.isJsxElement(root)) return false;
  return root.children.some((child) => ts.isJsxExpression(child) && child.expression !== undefined && /^(props\.)?children$/.test(child.expression.getText()));
}

interface Resolver {
  checker?: ts.TypeChecker;
  /** 파일마다 라우터 Link로 들여온 이름 */
  links: Map<ts.SourceFile, Set<string>>;
}

function linkNames(sourceFile: ts.SourceFile, resolver: Resolver): Set<string> {
  let names = resolver.links.get(sourceFile);
  if (names) return names;
  names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (!LINK_MODULES.has(statement.moduleSpecifier.text)) continue;
    const clause = statement.importClause;
    if (!clause) continue;
    if (clause.name && statement.moduleSpecifier.text === "next/link") names.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) if ((element.propertyName ?? element.name).text === "Link") names.add(element.name.text);
    }
  }
  resolver.links.set(sourceFile, names);
  return names;
}

/**
 * 이 JSX가 HTML로 무엇을 그리는가: 소문자 태그는 그대로, 라우터 `Link`는 `a`,
 * 알려진 라이브러리 컴포넌트는 그 태그, 프로젝트 컴포넌트는 선언을 따라가 맨 바깥 태그(children을 그 안에 넣을 때만).
 * 모르면 undefined.
 */
function renderedTag(node: JsxTag, resolver: Resolver, depth = 0): string | undefined {
  const tag = ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName;
  const name = tag.getText();
  if (/^[a-z][a-z0-9]*$/.test(name)) return name;
  if (depth > 3 || RETAGGING.some((attribute) => hasAttribute(node, attribute))) return undefined;
  const sourceFile = node.getSourceFile();
  // `<Link legacyBehavior>`·`passHref`는 자식 `<a>`에 href를 넘길 뿐 스스로 `<a>`를 그리지 않는다
  if (linkNames(sourceFile, resolver).has(name)) return hasAttribute(node, "legacyBehavior") || hasAttribute(node, "passHref") ? undefined : "a";

  const [head, member, ...rest] = name.split(".");
  if (rest.length > 0) return undefined;
  const origin = importOrigin(sourceFile, head!);
  if (origin && !origin.module.startsWith(".") && !origin.module.startsWith("@/") && !origin.module.startsWith("~/")) {
    const known = libraryTag(origin, member, node);
    if (known) return known;
  }

  const checker = resolver.checker;
  let symbol = checker?.getSymbolAtLocation(ts.isPropertyAccessExpression(tag) ? tag.name : tag);
  if (checker && symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.declarations?.[0];
  if (!declaration || ts.isImportSpecifier(declaration) || ts.isImportClause(declaration)) return origin && !member ? shadcnTag(origin) : undefined;
  const declaredIn = declaration.getSourceFile();
  if (declaredIn.isDeclarationFile || /[\\/]node_modules[\\/]/.test(declaredIn.fileName)) return undefined;
  const root = rootElement(declaration);
  if (!root || !passesChildren(root)) return undefined;
  return renderedTag(root, resolver, depth + 1);
}

/** 부모 HTML 태그 안에 오면 파서가 구조를 바꾸는 자손 태그인가 */
function breaks(outer: string, inner: string): boolean {
  if (outer === "p") return CLOSES_PARAGRAPH.has(inner);
  if (outer === "a" || outer === "button" || outer === "form") return inner === outer;
  if (HEADINGS.has(outer)) return HEADINGS.has(inner);
  return false;
}

/** 자식 JSX를 따라 내려간다: 조건식·배열·map 콜백은 따라가고, 컴포넌트와 일반 함수에서 멈춘다 */
function walkChildren(node: ts.Node, visit: (element: JsxTag) => void): void {
  ts.forEachChild(node, (child) => {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
      visit(child);
      return;
    }
    if (ts.isJsxAttributes(child) || (ts.isFunctionLike(child) && !ts.isArrowFunction(child))) return;
    walkChildren(child, visit);
  });
}

/** 부모로 볼 태그: 이 안에 오면 파서가 구조를 바꾸는 자손이 있다 */
function checksInside(tag: string): boolean {
  return tag === "p" || tag === "a" || tag === "button" || tag === "form" || HEADINGS.has(tag);
}

function spotsIn(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): NestingSpot[] {
  // .ts에는 JSX가 없다: 구조만 볼 때는 모든 파일을 TSX로 읽어서 `<T>(x) => …`가 태그처럼 보인다
  if (/\.[cm]?ts$/.test(sourceFile.fileName)) return [];
  const resolver: Resolver = { checker, links: new Map() };
  const spots: NestingSpot[] = [];
  visitDescendants(sourceFile, (node) => {
    if (!ts.isJsxElement(node)) return;
    const outer = renderedTag(node, resolver);
    if (!outer || !checksInside(outer)) return;
    const legacyLink = outer === "a" && tagName(node) !== "a";
    const visit = (element: JsxTag) => {
      const inner = renderedTag(element, resolver);
      // 예전 Next.js의 `<Link><a>…</a></Link>`는 Link가 자식 `<a>`를 쓰는 정해진 모양이다
      const legacyChild = legacyLink && tagName(element) === "a" && element.parent === node;
      if (inner !== undefined && !legacyChild && breaks(outer, inner)) {
        spots.push({ outer: tagName(node), outerTag: outer, inner: tagName(element), innerTag: inner, node: element });
        return;
      }
      // 컴포넌트가 children을 어디에 그릴지는 모른다. `<button>`·`<svg>` 안은 `<p>`를 닫는 범위가 끊긴다
      if (tagName(element) !== inner || inner === "button" || inner === "svg" || inner === "template") return;
      if (ts.isJsxElement(element)) walkChildren(element, visit);
    };
    for (const child of node.children) {
      if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) visit(child);
      else walkChildren(child, visit);
    }
  });
  return spots;
}

/** `<DialogDescription>`(renders `<p>`)처럼 컴포넌트면 그리는 태그를 덧붙인다 */
function shown(name: string, tag: string, language: "en" | "ko"): string {
  if (name === tag) return `\`<${name}>\``;
  return language === "en" ? `\`<${name}>\` (a \`<${tag}>\`)` : `\`<${name}>\`(\`<${tag}>\`)`;
}

function explain(spot: NestingSpot): { en: string; ko: string } {
  return {
    en: `${shown(spot.inner, spot.innerTag, "en")} inside ${shown(spot.outer, spot.outerTag, "en")} is not valid HTML: the browser closes the outer tag first, so the page it builds from server-rendered HTML differs from React's tree (a hydration error). Change one of the two tags.`,
    ko: `${shown(spot.outer, spot.outerTag, "ko")} 안의 ${shown(spot.inner, spot.innerTag, "ko")}는 올바른 HTML이 아니다. 브라우저가 바깥 태그를 먼저 닫아서, 서버가 그린 HTML로 만든 화면이 React 트리와 달라진다(하이드레이션 오류). 둘 중 한 태그를 바꿔야 한다.`,
  };
}

/** 파서가 바꿔 버리는 중첩마다 지점 하나. 판정은 detectInvalidNesting이 구조로 확정한다. */
export function findInvalidNestingSites(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Site[] {
  return spotsIn(sourceFile, checker).map((spot) => ({
    ruleId: RULE_ID,
    startLine: lineOf(sourceFile, spot.node),
    endLine: lineOf(sourceFile, spot.node),
    question: `\`<${spot.innerTag}>\` is rendered inside \`<${spot.outerTag}>\`. Does the HTML parser restructure this?`,
  }));
}

/**
 * `<p>` 안의 `<div>`, `<a>` 안의 `<a>`, `<button>` 안의 `<button>`처럼 HTML 파서가 구조를 바꾸는 중첩.
 * 서버가 그린 HTML을 브라우저가 다르게 읽어 React 하이드레이션이 실패한다.
 */
export function detectInvalidNesting(sourceFile: ts.SourceFile, checker?: ts.TypeChecker): Signal[] {
  return spotsIn(sourceFile, checker).map((spot) => ({
    detectorId: RULE_ID,
    ruleId: RULE_ID,
    kind: "alarm",
    line: lineOf(sourceFile, spot.node),
    message: explain(spot),
  }));
}
