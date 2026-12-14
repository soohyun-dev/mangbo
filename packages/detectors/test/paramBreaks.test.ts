import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, describe, it } from "node:test";
import { findParamBreaks } from "../src/burrow/paramBreaks.ts";
import { buildSnapshots } from "../src/burrow/typeBreaks.ts";

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, jsx: "react-jsx", module: "esnext", moduleResolution: "bundler", target: "es2022", lib: ["dom", "es2022"], skipLibCheck: true, types: [] },
  include: ["src"],
});
const JSX_TYPES = `declare namespace JSX { interface IntrinsicElements { [name: string]: any } type Element = any }
declare module "react/jsx-runtime" { export const jsx: any; export const jsxs: any; export const Fragment: any; }
declare module "react" { export function use<T>(value: Promise<T>): T; }`;

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** 기준 시점 파일과 지금 파일로 프로젝트를 만들어 라우트 파라미터 끊김을 찾는다 (경로는 src/ 기준) */
function paramBreaks(base: Record<string, string>, head: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-params-")));
  dirs.push(dir);
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  write("tsconfig.json", TSCONFIG);
  write("src/jsx.d.ts", JSX_TYPES);
  for (const [file, text] of Object.entries(head)) write(`src/${file}`, text);
  const files = new Set([...Object.keys(base), ...Object.keys(head)]);
  const changed = [...files].filter((file) => base[file] !== head[file]).map((file) => join(dir, "src", file));
  const snapshots = buildSnapshots({ projectDir: dir, changedFiles: changed, baseContent: (file) => base[relative(join(dir, "src"), file)] });
  return findParamBreaks(snapshots, new Set(changed)).map((item) => ({ file: relative(join(dir, "src"), item.file), line: item.line }));
}

const PAGE = `export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <h1>{id}</h1>;
}
`;

describe("라우트 파라미터 끊김", () => {
  it("폴더 [id]를 [slug]로 바꿨는데 페이지가 id를 읽으면 끊김", () => {
    assert.deepEqual(paramBreaks({ "app/posts/[id]/page.tsx": PAGE }, { "app/posts/[slug]/page.tsx": PAGE }), [
      { file: "app/posts/[slug]/page.tsx", line: 2 },
    ]);
  });

  it("읽는 방식이 달라도 잡는다: props.params, use(params), 별칭, 라우트 핸들러, generateMetadata", () => {
    const head = {
      "app/a/[slug]/page.tsx": `export default function Page(props: { params: { id: string } }) {\n  return <p>{props.params.id}</p>;\n}\n`,
      "app/b/[slug]/page.tsx": `"use client";\nimport { use } from "react";\nexport default function Page({ params }: { params: Promise<{ id: string }> }) {\n  const { id } = use(params);\n  return <p>{id}</p>;\n}\n`,
      "app/c/[slug]/page.tsx": `export default async function Page({ params }: { params: Promise<{ id: string }> }) {\n  const p = await params;\n  return <p>{p.id}</p>;\n}\n`,
      "app/api/d/[slug]/route.ts": `export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {\n  const { id } = await params;\n  return Response.json({ id });\n}\n`,
      "app/e/[slug]/page.tsx": `export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {\n  return { title: (await params).id };\n}\nexport default function Page() { return null; }\n`,
    };
    assert.deepEqual(
      paramBreaks({}, head).map((item) => item.file).sort(),
      ["app/a/[slug]/page.tsx", "app/api/d/[slug]/route.ts", "app/b/[slug]/page.tsx", "app/c/[slug]/page.tsx", "app/e/[slug]/page.tsx"],
    );
  });

  it("부모 폴더의 세그먼트, catch-all, 라우트 그룹은 맞는 이름이다", () => {
    const page = `export default async function Page({ params }: { params: Promise<{ team: string; slug: string[] }> }) {
  const { team, slug } = await params;
  return <p>{team}{slug}</p>;
}
`;
    assert.deepEqual(paramBreaks({}, { "app/(dashboard)/[team]/docs/[[...slug]]/page.tsx": page }), []);
  });

  it("읽는 이름을 알 수 없으면 건너뛴다 (통째로 넘김, 나머지 구조 분해)", () => {
    const head = {
      "app/a/[slug]/page.tsx": `declare function load(p: unknown): string;\nexport default async function Page({ params }: { params: Promise<{ id: string }> }) {\n  return <p>{load(await params)}</p>;\n}\n`,
      "app/b/[slug]/page.tsx": `export default async function Page({ params }: { params: Promise<{ id: string }> }) {\n  const { ...rest } = await params;\n  return <p>{String(rest)}</p>;\n}\n`,
    };
    assert.deepEqual(paramBreaks({}, head), []);
  });

  it("변경 전부터 있던 불일치는 다시 경보하지 않는다", () => {
    const stale = PAGE.replace("<h1>", "<h2>").replace("</h1>", "</h2>");
    assert.deepEqual(paramBreaks({ "app/settings/page.tsx": PAGE }, { "app/settings/page.tsx": stale }), []);
  });
});
