import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ts from "typescript";
import { parseSource } from "../src/ast.ts";
import { detectInvalidNesting, findInvalidNestingSites } from "../src/invalidNesting.ts";
import { BUILTIN_RULES, severityOfSite } from "../src/rule.ts";

function alarmLines(code: string, fileName = "components/a.tsx"): number[] {
  const sourceFile = parseSource(code, fileName);
  const lines = detectInvalidNesting(sourceFile).map((signal) => signal.line);
  assert.deepEqual(findInvalidNestingSites(sourceFile).map((site) => site.startLine), lines);
  return lines;
}

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.Preserve,
  noEmit: true,
  types: [],
};

/** 메모리 속 파일 여러 개로 Program을 만들어 main.tsx의 경보 줄을 돌려준다 */
function typedAlarmLines(files: Record<string, string>, main = "/p/main.tsx"): number[] {
  const host = ts.createCompilerHost(OPTIONS);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) =>
    name in files ? ts.createSourceFile(name, files[name]!, version, true, ts.ScriptKind.TSX) : read(name, version, ...rest);
  host.fileExists = (name) => name in files || ts.sys.fileExists(name);
  host.readFile = (name) => files[name] ?? ts.sys.readFile(name);
  host.directoryExists = (name) => name === "/p" || name === "/p/ui" || ts.sys.directoryExists(name);
  const program = ts.createProgram(Object.keys(files), OPTIONS, host);
  const checker = program.getTypeChecker();
  return detectInvalidNesting(program.getSourceFile(main)!, checker).map((signal) => signal.line);
}

const DIALOG = `import * as DialogPrimitive from "@radix-ui/react-dialog";
export const DialogDescription = ({ className, ...props }) => (
  <DialogPrimitive.Description className={className} {...props} />
);
export const Badge = ({ className, ...props }) => <div className={className} {...props} />;
export const Pill = ({ label }) => <div>{label}</div>;
export const Maybe = ({ href, children }) => {
  if (!href) return <div>{children}</div>;
  return <a href={href}>{children}</a>;
};`;

describe("invalid-nesting: HTML 파서가 구조를 바꾸는 중첩인가", () => {
  it("<p> 안의 <div>는 경보 (openstatus 794b8901 이전)", () => {
    const code = `export function Post({ post }) {
  return (
    <p className="text-sm">
      <Link href={post.author}>{post.author}</Link>
      <div>{formatDate(post.publishedAt)}</div>
    </p>
  );
}`;
    assert.deepEqual(alarmLines(code), [5]);
  });

  it("조건식·map 안, 그리고 span 밑에 있어도 경보한다", () => {
    const code = `const A = ({ items, open }) => (
  <p>
    {open && <ul><li>x</li></ul>}
    {items.map((item) => <span key={item}><div>{item}</div></span>)}
  </p>
);`;
    assert.deepEqual(alarmLines(code), [3, 4]);
  });

  it("<a> 안의 <a>와 next/link, <button> 안의 <button>, 제목 안의 제목", () => {
    const code = `import Link from "next/link";
const A = () => (
  <>
    <Link href="/a"><span><Link href="/b">b</Link></span></Link>
    <a href="/x"><a href="/y">y</a></a>
    <button><span><button>inner</button></span></button>
    <h2><h3>t</h3></h2>
  </>
);`;
    assert.deepEqual(alarmLines(code), [4, 5, 6, 7]);
  });

  it("라이브러리 컴포넌트가 그리는 태그를 안다: MUI Typography, DialogContentText, react-bootstrap Card.Text", () => {
    const code = `import { Typography, DialogContentText } from "@mui/material";
import { Card } from "react-bootstrap";
const A = () => (
  <>
    <Typography><div>x</div></Typography>
    <DialogContentText><ul><li>x</li></ul></DialogContentText>
    <Card.Text><pre>code</pre></Card.Text>
    <Typography variant="h6"><div>ok</div></Typography>
    <Typography component="div"><div>ok</div></Typography>
  </>
);`;
    assert.deepEqual(alarmLines(code), [5, 6, 7]);
  });

  it("타입 정보로 프로젝트 컴포넌트를 따라간다: shadcn DialogDescription은 <p>, Badge는 <div>", () => {
    const lines = typedAlarmLines({
      "/p/ui/dialog.tsx": DIALOG,
      "/p/main.tsx": `import { DialogDescription, Badge, Pill, Maybe } from "./ui/dialog";
export const A = () => (
  <>
    <DialogDescription>
      <p>Once added, you can edit their permissions.</p>
    </DialogDescription>
    <p>Plan: <Badge>Pro</Badge></p>
    <p><Pill label="x" /></p>
    <p><Maybe href="/x">x</Maybe></p>
  </>
);`,
    });
    assert.deepEqual(lines, [5, 7]);
  });

  it("타입 정보가 없으면 shadcn 경로의 …Description을 <p>로 본다 (kamino 9fb32165 이전)", () => {
    const code = `import { DialogDescription } from "@workspace/ui/components/dialog";
import { SheetDescription } from "@/components/ui/sheet";
import { CardDescription } from "@/components/ui/card";
const A = () => (
  <>
    <DialogDescription>
      <p>Add or remove principals from this item's ACL.</p>
    </DialogDescription>
    <SheetDescription><div>x</div></SheetDescription>
    <CardDescription><div>new shadcn renders a div here</div></CardDescription>
  </>
);`;
    assert.deepEqual(alarmLines(code), [7, 9]);
  });

  it("경보 문장은 컴포넌트가 그리는 태그를 함께 적는다", () => {
    const [signal] = detectInvalidNesting(parseSource(`import { Typography } from "@mui/material";\nconst A = () => <Typography><div /></Typography>;`));
    assert.match((signal!.message as { en: string }).en, /`<div>` inside `<Typography>` \(a `<p>`\)/);
  });

  it("바른 중첩, 모르는 컴포넌트, 예전 Next.js의 <Link><a>, button·svg로 끊긴 범위, .ts 파일은 조용하다", () => {
    const code = `import Link from "next/link";
const A = () => (
  <>
    <div><p>x</p></div>
    <p><span><b>x</b></span></p>
    <p><Card><div>x</div></Card></p>
    <Link href="/a"><a>old next</a></Link>
    <Link href="/a" legacyBehavior><a><span>x</span></a></Link>
    <p><button><div>x</div></button></p>
    <p><svg><foreignObject><div>x</div></foreignObject></svg></p>
    <a href="/x"><Link href="/y" passHref>y</Link></a>
  </>
);`;
    assert.deepEqual(alarmLines(code), []);
    assert.deepEqual(alarmLines(`export const pick = <TRow,>(rows: TRow[]) => rows;\nconst x = <p><div /></p>;`, "lib/a.ts"), []);
  });

  it("경미로 분류해 push를 막지 않는다", () => {
    const rule = BUILTIN_RULES.find((candidate) => candidate.id === "invalid-nesting")!;
    const sourceFile = parseSource(`const A = () => <p><div /></p>;`);
    const [site] = findInvalidNestingSites(sourceFile);
    assert.equal(severityOfSite(rule, sourceFile, { ...site!, ruleId: rule.id }), "minor");
  });
});
