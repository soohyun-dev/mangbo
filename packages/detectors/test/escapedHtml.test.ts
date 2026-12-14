import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { HOLDOUT_CASES } from "../../eval/holdout/cases.ts";
import { CASES } from "../../eval/m0/cases.ts";
import { detectEscapedHtml } from "../src/escapedHtml.ts";
import { projectProgram, typedSnippet } from "../src/index.ts";

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** 가짜 패키지 선언(shiki·highlight.js)이 있는 프로젝트에서 component.tsx를 분석한다 */
function safeLines(code: string): number[] {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-escaped-")));
  dirs.push(dir);
  const files: Record<string, string> = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, jsx: "preserve", module: "esnext", moduleResolution: "bundler", types: [] } }),
    "node_modules/shiki/package.json": JSON.stringify({ name: "shiki", types: "index.d.ts" }),
    "node_modules/shiki/index.d.ts": "export declare function codeToHtml(code: string, options: { lang: string; theme: string }): Promise<string>;\n",
    "node_modules/highlight.js/package.json": JSON.stringify({ name: "highlight.js", types: "index.d.ts" }),
    "node_modules/highlight.js/index.d.ts":
      "declare const hljs: { highlight(code: string, options: { language: string }): { value: string } };\nexport default hljs;\n",
    "node_modules/react/package.json": JSON.stringify({ name: "react", types: "index.d.ts" }),
    "node_modules/react/index.d.ts":
      "export declare function useState<T>(initial: T): [T, (value: T) => void];\nexport declare function useEffect(effect: () => void, deps?: unknown[]): void;\n",
    "component.tsx": code,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const program = projectProgram(dir, [join(dir, "component.tsx")]);
  const sourceFile = program.getSourceFile(join(dir, "component.tsx"))!;
  return detectEscapedHtml(sourceFile, program.getTypeChecker()).map((signal) => signal.line);
}

const HIGHLIGHT = `import { codeToHtml } from "shiki";
import { useEffect, useState } from "react";

async function highlight(code: string) {
  return await Promise.all([codeToHtml(code, { lang: "ts", theme: "light" }), codeToHtml(code, { lang: "ts", theme: "dark" })]);
}
`;

describe("이스케이프된 HTML", () => {
  it("하이라이터 결과를 then → useState로 넘겨 넣으면 안전 (ai-chatbot 코드 블록)", () => {
    const code = `${HIGHLIGHT}
export function CodeBlock({ code }: { code: string }) {
  const [html, setHtml] = useState("");
  useEffect(() => {
    highlight(code).then(([light]) => {
      setHtml(light);
    });
  }, [code]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
`;
    assert.deepEqual(safeLines(code), [15]);
  });

  it("highlight.js의 .value, 직접 넣는 경우도 안전", () => {
    const code = `import hljs from "highlight.js";
export function render(node: HTMLElement, code: string) {
  node.innerHTML = hljs.highlight(code, { language: "ts" }).value;
}
`;
    assert.deepEqual(safeLines(code), [3]);
  });

  it("setter에 다른 값도 넣는 state는 안전이 아니다", () => {
    const code = `${HIGHLIGHT}
export function CodeBlock({ code, raw }: { code: string; raw: string }) {
  const [html, setHtml] = useState("");
  useEffect(() => {
    highlight(code).then(([light]) => setHtml(light));
    setHtml(raw);
  }, [code]);
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
`;
    assert.deepEqual(safeLines(code), []);
  });

  it("하이라이트 결과에 다른 문자열을 이어 붙이면 안전이 아니다", () => {
    const code = `${HIGHLIGHT}
export async function render(node: HTMLElement, code: string, title: string) {
  const [light] = await highlight(code);
  node.innerHTML = "<h1>" + title + "</h1>" + light;
}
`;
    assert.deepEqual(safeLines(code), []);
  });

  it("이름만 같은 프로젝트 함수는 라이브러리가 아니다", () => {
    const code = `function codeToHtml(code: string) { return "<pre>" + code + "</pre>"; }
export function render(node: HTMLElement, code: string) {
  node.innerHTML = codeToHtml(code);
}
`;
    assert.deepEqual(safeLines(code), []);
  });

  it("코드에 고정된 배열의 원소 속성이 모두 문자열 상수면 안전 (shadcn 로고 SVG)", () => {
    const code = `const BASES = [
  { name: "a", meta: { logo: "<svg></svg>" } },
  { name: "b", meta: { logo: \`<svg><path /></svg>\` } },
  { name: "c" },
];
export function List() {
  return BASES.map((item) => <span dangerouslySetInnerHTML={{ __html: item.meta?.logo ?? "" }} />);
}
export function Wordmark({ base }: { base: (typeof BASES)[number] }) {
  return <span dangerouslySetInnerHTML={{ __html: base.meta?.logo ?? "" }} />;
}
export function Picked({ name }: { name: string }) {
  const base = BASES.find((item) => item.name === name);
  return <span dangerouslySetInnerHTML={{ __html: base?.meta?.logo ?? "" }} />;
}
`;
    assert.deepEqual(safeLines(code), [7, 10, 14]);
  });

  it("원소 하나라도 상수가 아니면 안전이 아니다", () => {
    const code = `export function List({ userLogo }: { userLogo: string }) {
  const BASES = [{ meta: { logo: "<svg></svg>" } }, { meta: { logo: userLogo } }];
  return BASES.map((item) => <span dangerouslySetInnerHTML={{ __html: item.meta.logo }} />);
}
export function Any({ base }: { base: { meta: { logo: string } } }) {
  return <span dangerouslySetInnerHTML={{ __html: base.meta.logo }} />;
}
`;
    assert.deepEqual(safeLines(code), []);
  });

  it("평가 케이스의 버그 코드는 하나도 안전으로 보지 않는다", () => {
    for (const testCase of [...CASES, ...HOLDOUT_CASES].filter((item) => item.ruleId === "html-injection" && item.buggy)) {
      const { sourceFile, checker } = typedSnippet(testCase.code);
      assert.equal(detectEscapedHtml(sourceFile, checker).length, 0, testCase.id);
    }
  });
});
