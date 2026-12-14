import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, describe, it } from "node:test";
import { findPairBreaks } from "../src/burrow/pairBreaks.ts";
import { buildSnapshots } from "../src/burrow/typeBreaks.ts";

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, jsx: "react-jsx", module: "esnext", moduleResolution: "bundler", target: "es2022", lib: ["dom", "es2022"], skipLibCheck: true, types: [] },
  include: ["src"],
});
const REACT = `declare module "react" {
  export interface Context<T> { Provider: (props: { value: T; children?: unknown }) => any; Consumer: any }
  export function createContext<T>(value: T): Context<T>;
  export function useContext<T>(context: Context<T>): T;
}
declare namespace JSX { interface IntrinsicElements { [name: string]: any } type Element = any }`;

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** 기준 시점 파일과 지금 파일로 프로젝트를 만들어 끊긴 짝을 찾는다 (경로는 src/ 기준) */
function pairBreaks(base: Record<string, string>, head: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-pairs-")));
  dirs.push(dir);
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  write("tsconfig.json", TSCONFIG);
  write("src/react.d.ts", REACT);
  for (const [file, text] of Object.entries(head)) write(`src/${file}`, text);

  const files = new Set([...Object.keys(base), ...Object.keys(head)]);
  const changed = [...files].filter((file) => base[file] !== head[file]).map((file) => join(dir, "src", file));
  const snapshots = buildSnapshots({
    projectDir: dir,
    changedFiles: changed,
    baseContent: (file) => base[relative(join(dir, "src"), file)],
  });
  return findPairBreaks(snapshots).map((item) => ({
    file: relative(join(dir, "src"), item.file),
    line: item.line,
    cause: relative(join(dir, "src"), item.cause),
  }));
}

const EVENTS = `export const SAVED = "tickets:saved";`;
const LISTENER = `import { SAVED } from "./events";\nwindow.addEventListener(SAVED, () => {});`;
const SENDER = `import { SAVED } from "./events";\nexport function save() { window.dispatchEvent(new Event(SAVED)); }`;

describe("흐름 점검: 끊긴 이벤트 짝", () => {
  it("보내는 곳이 모두 사라지면 남은 리스너를 잡는다 (상수로 된 이름도)", () => {
    const base = { "events.ts": EVENTS, "listen.ts": LISTENER, "save.ts": SENDER };
    const head = { "events.ts": EVENTS, "listen.ts": LISTENER, "save.ts": "export function save() {}" };
    assert.deepEqual(pairBreaks(base, head), [{ file: "listen.ts", line: 2, cause: "save.ts" }]);
  });

  it("보내는 곳이 남아 있거나, 이름을 알 수 없는 송신이 있으면 경보가 아니다", () => {
    const base = { "events.ts": EVENTS, "listen.ts": LISTENER, "save.ts": SENDER };
    assert.deepEqual(pairBreaks(base, base), []);
    const dynamic = { ...base, "save.ts": "export function emit(name: string) { window.dispatchEvent(new Event(name)); }" };
    assert.deepEqual(pairBreaks(base, dynamic), []);
  });

  it("브라우저 이벤트 이름이나 테스트에서만 보내는 이벤트는 경보가 아니다", () => {
    const resize = {
      "listen.ts": `window.addEventListener("resize", () => {});`,
      "save.ts": `window.dispatchEvent(new Event("resize"));`,
    };
    assert.deepEqual(pairBreaks(resize, { ...resize, "save.ts": "" }), []);
    const base = { "events.ts": EVENTS, "listen.ts": LISTENER, "save.ts": SENDER };
    const head = { ...base, "save.ts": "export function save() {}", "save.test.ts": SENDER };
    assert.deepEqual(pairBreaks(base, head).length, 1);
  });
});

const CONTEXT = `import { createContext } from "react";\nexport const ThemeContext = createContext<string | null>(null);`;
const PROVIDER = `import { ThemeContext } from "./context";
export function ThemeProvider({ children }: { children?: unknown }) { return <ThemeContext.Provider value="dark">{children}</ThemeContext.Provider>; }`;
const READER = `import { useContext } from "react";\nimport { ThemeContext } from "./context";\nexport function Button() { return <b>{useContext(ThemeContext)}</b>; }`;
const LAYOUT = `import { ThemeProvider } from "../ThemeProvider";\nimport { Button } from "../Button";\nexport default function Layout() { return <ThemeProvider><Button /></ThemeProvider>; }`;
const BARE_LAYOUT = `import { Button } from "../Button";\nexport default function Layout() { return <Button />; }`;

describe("흐름 점검: 끊긴 Context 짝", () => {
  const base = { "context.ts": CONTEXT, "ThemeProvider.tsx": PROVIDER, "Button.tsx": READER, "app/layout.tsx": LAYOUT };

  it("진입점에서 Provider가 빠졌는데 읽는 곳이 남으면 잡는다 (감싼 컴포넌트를 따라감)", () => {
    assert.deepEqual(pairBreaks(base, { ...base, "app/layout.tsx": BARE_LAYOUT }), [
      { file: "Button.tsx", line: 3, cause: "app/layout.tsx" },
    ]);
  });

  it("그대로면, 기본값이 있는 Context면, Provider를 값으로 넘기면 경보가 아니다", () => {
    assert.deepEqual(pairBreaks(base, base), []);
    const withDefault = { ...base, "context.ts": CONTEXT.replace("<string | null>(null)", `("light")`) };
    assert.deepEqual(pairBreaks(withDefault, { ...withDefault, "app/layout.tsx": BARE_LAYOUT }), []);
    const composed = `import { ThemeProvider } from "../ThemeProvider";\nexport const providers = [ThemeProvider];\n${BARE_LAYOUT}`;
    assert.deepEqual(pairBreaks(base, { ...base, "app/layout.tsx": composed }), []);
  });

  it("진입점이 없는 라이브러리는 판단하지 않는다", () => {
    const library = { "context.ts": CONTEXT, "ThemeProvider.tsx": PROVIDER, "Button.tsx": READER };
    assert.deepEqual(pairBreaks(library, { ...library, "ThemeProvider.tsx": "export {};" }), []);
  });
});
