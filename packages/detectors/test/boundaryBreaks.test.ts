import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, describe, it } from "node:test";
import { findBoundaryBreaks } from "../src/burrow/boundaryBreaks.ts";
import { buildSnapshots } from "../src/burrow/typeBreaks.ts";

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, jsx: "react-jsx", module: "esnext", moduleResolution: "bundler", target: "es2022", lib: ["dom", "es2022"], skipLibCheck: true, types: [] },
  include: ["src"],
});
const JSX_TYPES = `declare namespace JSX { interface IntrinsicElements { [name: string]: any } type Element = any }
declare module "react/jsx-runtime" { export const jsx: any; export const jsxs: any; export const Fragment: any; }`;

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** 기준 시점 파일과 지금 파일로 프로젝트를 만들어 경계 끊김을 찾는다 (경로는 src/ 기준) */
function boundaryBreaks(base: Record<string, string>, head: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "mangbo-boundary-")));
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
  const snapshots = buildSnapshots({
    projectDir: dir,
    changedFiles: changed,
    baseContent: (file) => base[relative(join(dir, "src"), file)],
  });
  return findBoundaryBreaks(snapshots, new Set(changed)).map((item) => ({
    file: relative(join(dir, "src"), item.file),
    line: item.line,
    cause: relative(join(dir, "src"), item.cause),
  }));
}

const BUTTON = `"use client";
export function SaveButton({ onSave }: { onSave: () => void }) {
  return <button onClick={onSave}>Save</button>;
}
`;

describe("서버·클라이언트 경계 끊김", () => {
  it("페이지가 클라이언트 컴포넌트에 화살표 함수를 새로 넘기면 끊김", () => {
    const before = `import { SaveButton } from "../components/save-button";
export default function Page() {
  return <SaveButton onSave={undefined as never} />;
}
`;
    const after = `import { SaveButton } from "../components/save-button";
export default function Page() {
  return <SaveButton onSave={() => console.log("saved")} />;
}
`;
    assert.deepEqual(boundaryBreaks({ "app/page.tsx": before, "components/save-button.tsx": BUTTON }, { "app/page.tsx": after, "components/save-button.tsx": BUTTON }), [
      { file: "app/page.tsx", line: 3, cause: "app/page.tsx" },
    ]);
  });

  it("공용 컴포넌트에 'use client'를 붙이면, 함수를 넘기던 서버 컴포넌트가 끊긴다", () => {
    const shared = BUTTON.replace('"use client";\n', "");
    const page = `import { SaveButton } from "../components/save-button";
function save() { console.log("saved"); }
export default function Page() {
  return <SaveButton onSave={save} />;
}
`;
    assert.deepEqual(boundaryBreaks({ "app/page.tsx": page, "components/save-button.tsx": shared }, { "app/page.tsx": page, "components/save-button.tsx": BUTTON }), [
      { file: "app/page.tsx", line: 4, cause: "components/save-button.tsx" },
    ]);
  });

  it("서버 액션은 넘길 수 있다", () => {
    const actions = `"use server";\nexport async function save() {}\n`;
    const page = (value: string) => `import { SaveButton } from "../components/save-button";
import { save } from "../lib/actions";
export default function Page() {
  return <SaveButton onSave={${value}} />;
}
`;
    const files = (value: string) => ({ "app/page.tsx": page(value), "components/save-button.tsx": BUTTON, "lib/actions.ts": actions });
    assert.deepEqual(boundaryBreaks({ "components/save-button.tsx": BUTTON, "lib/actions.ts": actions }, files("save")), []);
    assert.deepEqual(boundaryBreaks({ "components/save-button.tsx": BUTTON, "lib/actions.ts": actions }, files(`async () => { "use server"; }`)), []);
  });

  it("클라이언트 컴포넌트 안에서 넘기는 것은 상관없다", () => {
    const panel = `"use client";
import { SaveButton } from "./save-button";
export function Panel() {
  return <SaveButton onSave={() => console.log("saved")} />;
}
`;
    const page = `import { Panel } from "../components/panel";\nexport default function Page() { return <Panel />; }\n`;
    assert.deepEqual(boundaryBreaks({ "components/save-button.tsx": BUTTON }, { "app/page.tsx": page, "components/panel.tsx": panel, "components/save-button.tsx": BUTTON }), []);
  });

  it("페이지에서 닿지 않는 파일과 대문자 이름(컴포넌트일 수 있음)은 보지 않는다", () => {
    const orphan = `import { SaveButton } from "./save-button";\nexport function Orphan() { return <SaveButton onSave={() => {}} />; }\n`;
    const page = `import { SaveButton } from "../components/save-button";
function Icon() { return null; }
export default function Page() {
  return <SaveButton onSave={Icon as never} />;
}
`;
    assert.deepEqual(boundaryBreaks({ "components/save-button.tsx": BUTTON }, { "app/page.tsx": page, "components/orphan.tsx": orphan, "components/save-button.tsx": BUTTON }), []);
  });

  it("서버가 상수만 가져가고 컴포넌트는 클라이언트가 렌더하면 경계가 아니다 (ai-chatbot artifact)", () => {
    const artifact = `import { SaveButton } from "./save-button";
export const definitions = ["text", "code"];
export function Artifact() {
  return <SaveButton onSave={() => console.log("closed")} />;
}
`;
    const shell = `"use client";
import { Artifact } from "./artifact";
export function Shell() { return <Artifact />; }
`;
    const page = `import { definitions } from "../components/artifact";
import { Shell } from "../components/shell";
export default function Page() {
  return <div data-kinds={definitions.join(",")}><Shell /></div>;
}
`;
    const files = { "app/page.tsx": page, "components/artifact.tsx": artifact, "components/shell.tsx": shell, "components/save-button.tsx": BUTTON };
    assert.deepEqual(boundaryBreaks({ "components/save-button.tsx": BUTTON }, files), []);
  });

  it("서버 컴포넌트가 렌더하는 서버 컴포넌트를 따라간다", () => {
    const toolbar = `import { SaveButton } from "./save-button";
export function Toolbar() {
  return <SaveButton onSave={() => console.log("saved")} />;
}
`;
    const page = `import { Toolbar } from "../components/toolbar";
export default async function Page() { return <main><Toolbar /></main>; }
`;
    assert.deepEqual(
      boundaryBreaks({ "components/save-button.tsx": BUTTON }, { "app/page.tsx": page, "components/toolbar.tsx": toolbar, "components/save-button.tsx": BUTTON }),
      [{ file: "components/toolbar.tsx", line: 3, cause: "components/toolbar.tsx" }],
    );
  });

  it("변경 전부터 있던 것은 다시 경보하지 않는다", () => {
    const page = `import { SaveButton } from "../components/save-button";
export default function Page() {
  return <SaveButton onSave={() => {}} />;
}
`;
    const changedButton = BUTTON.replace("Save</button>", "Save!</button>");
    assert.deepEqual(boundaryBreaks({ "app/page.tsx": page, "components/save-button.tsx": BUTTON }, { "app/page.tsx": page, "components/save-button.tsx": changedButton }), []);
  });
});
