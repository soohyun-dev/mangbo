import ts from "typescript";
import type { Localized } from "../signal.ts";
import { isProjectSource, type Snapshots } from "./typeBreaks.ts";

/**
 * 굴 지도: 끊긴 짝.
 * 짝을 이뤄야 동작하는 두 쪽 가운데 한쪽만 사라진 경우다. 타입 검사는 통과하지만 조용히 망가진다.
 * - 이벤트: 직접 만든 이벤트를 보내는 곳(dispatchEvent·emit)이 모두 사라졌는데 듣는 곳은 남음
 * - Context: null 기본값 Context의 Provider가 어디에도 렌더되지 않는데 읽는 곳은 남음
 *
 * 기준 시점에 짝이 있었고 지금 한쪽이 없을 때만 경보한다. 확신할 수 없으면 건너뛴다:
 * 이름을 정적으로 알 수 없는 이벤트 송신, JSX 밖에서 Provider를 넘기는 코드.
 */
export interface PairBreak {
  /** 남은 쪽 위치 (절대 경로) */
  file: string;
  line: number;
  message: Localized;
  /** 기준 시점에 사라진 쪽이 있던 파일 (절대 경로) */
  cause: string;
}

interface Location {
  file: string;
  line: number;
}

function locationOf(node: ts.Node): Location {
  const sourceFile = node.getSourceFile();
  return { file: sourceFile.fileName, line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1 };
}

/** 테스트·스토리는 앱이 아니다: 거기서 Provider를 감싸거나 이벤트를 직접 보내도 앱의 짝이 아니다 */
const NOT_APP = /(\.(test|spec|stories)\.[cm]?[jt]sx?$)|(\/(__tests__|__mocks__|e2e)\/)/;

function visitProject(program: ts.Program, visit: (node: ts.Node) => void): void {
  const appFiles = program.getSourceFiles().filter((file) => isProjectSource(file) && !NOT_APP.test(file.fileName));
  for (const sourceFile of appFiles) {
    const walk = (node: ts.Node) => {
      visit(node);
      ts.forEachChild(node, walk);
    };
    walk(sourceFile);
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  map.set(key, [...(map.get(key) ?? []), value]);
}

function calleeName(call: ts.CallExpression | ts.NewExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

// ── 이벤트 ──────────────────────────────────────────────────────────

const LISTEN_METHODS = new Set(["addEventListener", "on", "once"]);
const EMIT_METHODS = new Set(["emit"]);
const EVENT_CONSTRUCTORS = new Set(["Event", "CustomEvent"]);
/** 브라우저가 보내는 이벤트처럼 생긴 이름(소문자만)은 보지 않는다: 직접 보내던 곳이 사라져도 브라우저가 계속 보낸다 */
const BROWSER_STYLE_NAME = /^[a-z]+$/;

/** 이벤트 이름 식의 값: 문자열 리터럴 타입이면 그 값들, 알 수 없으면 undefined */
function eventNames(expression: ts.Expression | undefined, checker: ts.TypeChecker): string[] | undefined {
  if (!expression) return undefined;
  const type = checker.getTypeAtLocation(expression);
  const parts = type.isUnion() ? type.types : [type];
  if (!parts.every((part) => part.isStringLiteral())) return undefined;
  return parts.map((part) => (part as ts.StringLiteralType).value);
}

interface EventTable {
  listeners: Map<string, Location[]>;
  senders: Map<string, Location[]>;
  /** 이름을 알 수 없는 송신이 있다: 어떤 이름이든 보내고 있을 수 있다 */
  hasUnknownSender: boolean;
}

function eventTable(program: ts.Program): EventTable {
  const checker = program.getTypeChecker();
  const table: EventTable = { listeners: new Map(), senders: new Map(), hasUnknownSender: false };
  const record = (map: Map<string, Location[]>, node: ts.Node, nameExpression: ts.Expression | undefined) => {
    const names = eventNames(nameExpression, checker);
    if (!names) {
      if (map === table.senders) table.hasUnknownSender = true;
      return;
    }
    for (const name of names) push(map, name, locationOf(node));
  };

  visitProject(program, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (LISTEN_METHODS.has(method) && node.arguments.length >= 2) record(table.listeners, node, node.arguments[0]);
      if (EMIT_METHODS.has(method)) record(table.senders, node, node.arguments[0]);
    }
    if (ts.isNewExpression(node) && EVENT_CONSTRUCTORS.has(calleeName(node) ?? "")) {
      record(table.senders, node, node.arguments?.[0]);
    }
  });
  return table;
}

function eventBreaks(snapshots: Snapshots): PairBreak[] {
  const before = eventTable(snapshots.base);
  const now = eventTable(snapshots.head);
  if (now.hasUnknownSender) return [];

  const breaks: PairBreak[] = [];
  for (const [name, listeners] of now.listeners) {
    if (BROWSER_STYLE_NAME.test(name) || now.senders.has(name)) continue;
    const sentBefore = before.senders.get(name);
    if (!sentBefore || !before.listeners.has(name)) continue;
    for (const listener of listeners) {
      breaks.push({
        ...listener,
        message: {
          en: `Nothing sends the \`${name}\` event anymore, so this listener never runs`,
          ko: `\`${name}\` 이벤트를 보내는 곳이 사라져 이 리스너는 더 이상 불리지 않는다`,
        },
        cause: sentBefore[0].file,
      });
    }
  }
  return breaks;
}

// ── Context ─────────────────────────────────────────────────────────

/** 선언을 프로그램과 무관한 열쇠로: 기준·지금 두 프로그램에서 같은 Context를 맞춘다 */
function declarationKey(declaration: ts.Declaration): string {
  const name = ts.getNameOfDeclaration(declaration);
  return `${declaration.getSourceFile().fileName}#${name?.getText() ?? ""}`;
}

function resolvedDeclaration(node: ts.Node, checker: ts.TypeChecker): ts.Declaration | undefined {
  let symbol = checker.getSymbolAtLocation(node);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol?.declarations?.[0];
}

/** null·undefined 기본값의 createContext 선언: Provider 없이 읽으면 값이 비어 있다 */
function isNullableContext(declaration: ts.Node): boolean {
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  const call = declaration.initializer;
  if (!ts.isCallExpression(call) || calleeName(call) !== "createContext") return false;
  const initial = call.arguments[0];
  return (
    !initial ||
    initial.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(initial) && initial.text === "undefined")
  );
}

/** JSX 태그 이름: <C>, <C.Provider>, <C.Consumer> 를 (참조, 접미사)로 */
function tagParts(tag: ts.JsxTagNameExpression): { reference: ts.Node; member?: string } {
  if (ts.isPropertyAccessExpression(tag)) return { reference: tag.expression, member: tag.name.text };
  return { reference: tag };
}

/** 노드를 감싼 가장 바깥 컴포넌트(함수) 선언의 열쇠. 이름 없는 함수 안이거나 바깥이면 undefined */
function enclosingComponentKey(node: ts.Node): string | undefined {
  let component: ts.Declaration | undefined;
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) && current.name) component = current;
    if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && ts.isVariableDeclaration(current.parent)) {
      component = current.parent;
    }
  }
  return component && declarationKey(component);
}

interface ContextTable {
  /** Context 열쇠 → 진입점에서 이어지는 렌더 자리 */
  mounts: Map<string, Location[]>;
  /** Context 열쇠 → 읽는 곳 */
  readers: Map<string, Location[]>;
  /** JSX 밖에서 Provider·감싼 컴포넌트를 값으로 넘기는 Context: 렌더 여부를 알 수 없다 */
  unknown: Set<string>;
}

function contextTable(program: ts.Program): ContextTable {
  const checker = program.getTypeChecker();
  const contexts = new Set<string>();
  /** JSX 태그 → (그 태그가 가리키는 선언 열쇠, Provider 여부) */
  const tags: { node: ts.Node; target: string; member?: string; inside?: string }[] = [];
  const references: { node: ts.Node; target: string }[] = [];
  const readers = new Map<string, Location[]>();

  visitProject(program, (node) => {
    if (ts.isVariableDeclaration(node) && isNullableContext(node)) contexts.add(declarationKey(node));
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const { reference, member } = tagParts(node.tagName);
      const declaration = resolvedDeclaration(reference, checker);
      if (declaration) tags.push({ node, target: declarationKey(declaration), member, inside: enclosingComponentKey(node) });
    }
    if (ts.isCallExpression(node) && ["useContext", "use"].includes(calleeName(node) ?? "") && node.arguments[0]) {
      const declaration = resolvedDeclaration(node.arguments[0], checker);
      if (declaration) push(readers, declarationKey(declaration), locationOf(node));
    }
    if (ts.isIdentifier(node) && !isPlainMention(node)) {
      const declaration = resolvedDeclaration(node, checker);
      if (declaration) references.push({ node, target: declarationKey(declaration) });
    }
  });

  // Provider를 렌더하는 컴포넌트(ThemeProvider 등)를 따라 올라간다: 컴포넌트 열쇠 → 그것이 세워 주는 Context들
  const provides = new Map<string, Set<string>>();
  const providedBy = (tag: (typeof tags)[number]): Set<string> => {
    if (contexts.has(tag.target) && tag.member !== "Consumer") return new Set([tag.target]);
    return provides.get(tag.target) ?? new Set();
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const tag of tags) {
      if (!tag.inside) continue;
      const set = provides.get(tag.inside) ?? new Set();
      for (const context of providedBy(tag)) {
        if (!set.has(context)) {
          set.add(context);
          changed = true;
        }
      }
      provides.set(tag.inside, set);
    }
  }

  // 진짜 자리: 진입점(프레임워크가 렌더하는 파일)의 컴포넌트나, 어떤 컴포넌트에도 속하지 않은 곳의 렌더
  const renderedAsTag = new Set(tags.map((tag) => tag.target));
  const isRoot = (component: string | undefined) =>
    component === undefined || (!renderedAsTag.has(component) && isEntryFile(component.split("#")[0], program));
  const mounts = new Map<string, Location[]>();
  for (const tag of tags) {
    if (isRoot(tag.inside)) for (const context of providedBy(tag)) push(mounts, context, locationOf(tag.node));
    if (contexts.has(tag.target) && tag.member === "Consumer") push(readers, tag.target, locationOf(tag.node));
  }

  const unknown = new Set<string>();
  for (const { node, target } of references) {
    const isProviderValue = ts.isPropertyAccessExpression(node.parent) && node.parent.name.text === "Provider";
    if (isProviderValue && contexts.has(target)) unknown.add(target);
    for (const context of provides.get(target) ?? []) unknown.add(context);
  }
  return { mounts, readers, unknown };
}

const ENTRY_PATH = /\/(app|pages)\//;
const ROOT_RENDER = /\b(createRoot|hydrateRoot|ReactDOM\.render)\s*\(/;

/** 프레임워크가 직접 렌더하는 파일: Next app·pages 폴더, 또는 createRoot로 앱을 띄우는 파일 */
function isEntryFile(file: string, program: ts.Program): boolean {
  if (ENTRY_PATH.test(file)) return true;
  return ROOT_RENDER.test(program.getSourceFile(file)?.text ?? "");
}

/** 렌더·읽기·선언·import처럼 이미 따로 센 자리인가 */
function isPlainMention(node: ts.Identifier): boolean {
  let parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) parent = parent.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent) || ts.isJsxClosingElement(parent)) return true;
  if (ts.isCallExpression(parent) && ["useContext", "use"].includes(calleeName(parent) ?? "")) return true;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) return true;
  return (
    ts.isVariableDeclaration(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isExportAssignment(parent) ||
    ts.isTypeQueryNode(parent) ||
    ts.isTypeReferenceNode(parent) ||
    ts.isQualifiedName(parent)
  );
}

function contextBreaks(snapshots: Snapshots): PairBreak[] {
  const before = contextTable(snapshots.base);
  const now = contextTable(snapshots.head);

  const breaks: PairBreak[] = [];
  for (const [context, readers] of now.readers) {
    if (now.mounts.has(context) || now.unknown.has(context)) continue;
    const mountedBefore = before.mounts.get(context);
    if (!mountedBefore) continue;
    const name = context.split("#")[1];
    for (const reader of readers) {
      breaks.push({
        ...reader,
        message: {
          en: `The \`${name}\` Provider is no longer rendered anywhere, so this reads an empty value (null)`,
          ko: `\`${name}\` Provider가 더 이상 어디에도 렌더되지 않아 이곳은 빈 값(null)을 받는다`,
        },
        cause: mountedBefore[0].file,
      });
    }
  }
  return breaks;
}

export function findPairBreaks(snapshots: Snapshots): PairBreak[] {
  return [...eventBreaks(snapshots), ...contextBreaks(snapshots)];
}
