import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findMatcherBreaks, matcherRegex, readMatcher } from "../src/burrow/middlewareMatcher.ts";

describe("middleware matcher를 Next.js처럼 읽기", () => {
  const cases: [string, string, boolean][] = [
    ["/", "/", true],
    ["/", "/chat", false],
    ["/:id", "/abc", true],
    ["/:id", "/a/b", false],
    ["/api/:path*", "/api", true],
    ["/api/:path*", "/api/a/b", true],
    ["/api/:path*", "/apix", false],
    ["/dashboard/:path+", "/dashboard", false],
    ["/dashboard/:path+", "/dashboard/x", true],
    ["/((?!api|_next/static|_next/image|favicon.ico).*)", "/", true],
    ["/((?!api|_next/static|_next/image|favicon.ico).*)", "/api/chat", false],
    ["/((?!api|_next/static|_next/image|favicon.ico).*)", "/share/1", true],
    ["/(api|trpc)(.*)", "/trpc", true],
    ["/(api|trpc)(.*)", "/home", false],
    ["/login", "/login/", true],
  ];
  for (const [matcher, path, expected] of cases) {
    it(`${matcher} ${expected ? "⊇" : "∌"} ${path}`, () => assert.equal(matcherRegex(matcher).test(path), expected));
  }

  it("config가 없으면 모든 주소, 문자열이 아닌 matcher는 판단하지 않는다", () => {
    assert.deepEqual(readMatcher("middleware.ts", "export function middleware() {}")?.patterns, null);
    assert.deepEqual(readMatcher("middleware.ts", `export const config = { matcher: ["/a", "/b/:id"] } as const;`)?.patterns, ["/a", "/b/:id"]);
    assert.deepEqual(readMatcher("middleware.ts", `export const config = { matcher: "/a" };`)?.patterns, ["/a"]);
    assert.equal(readMatcher("middleware.ts", `export const config = { matcher: [{ source: "/a", missing: [] }] };`), undefined);
    assert.equal(readMatcher("middleware.ts", `const m = ["/a"];\nexport const config = { matcher: m };`), undefined);
  });
});

function input(base: Record<string, string>, head: Record<string, string>) {
  return {
    baseFiles: Object.keys(base),
    headFiles: Object.keys(head),
    readBase: (file: string) => base[file],
    readHead: (file: string) => head[file],
  };
}

const APP = {
  "next.config.js": "module.exports = {};",
  "app/page.tsx": "",
  "app/chat/[id]/page.tsx": "",
  "app/api/chat/route.ts": "",
  "app/login/page.tsx": "",
};
const middleware = (matcher: string) => `export function middleware() {}\nexport const config = {\n  matcher: ${matcher},\n};\n`;

describe("흐름 점검: matcher가 바뀌어 빠진 라우트", () => {
  it("기준 시점에 걸리던 라우트가 빠지면 알린다 (ai-chatbot cb60f8b: /chat/[id])", () => {
    const found = findMatcherBreaks(
      input(
        { ...APP, "middleware.ts": middleware(`['/((?!api|_next/static|_next/image|.*\\\\.png$).*)']`) },
        { ...APP, "middleware.ts": middleware(`['/', '/:id', '/api/:path*', '/login']`) },
      ),
    );
    assert.deepEqual(found, [{ file: "middleware.ts", line: 3, routes: ["/chat/[id]"] }]);
  });

  it("넓히기만 했거나 새로 생긴 라우트만 빠지면 조용하다", () => {
    assert.deepEqual(
      findMatcherBreaks(input({ ...APP, "middleware.ts": middleware(`['/']`) }, { ...APP, "middleware.ts": middleware(`['/', '/chat/:id']`) })),
      [],
    );
    const head = { ...APP, "app/settings/page.tsx": "", "middleware.ts": middleware(`['/', '/chat/:id', '/api/:path*', '/login']`) };
    assert.deepEqual(findMatcherBreaks(input({ ...APP, "middleware.ts": middleware(`['/', '/chat/:id', '/api/:path*', '/login']`) + "// x" }, head)), []);
  });

  it("src/ 아래 middleware, config가 없던 middleware에 matcher를 붙이는 경우", () => {
    const base = { ...APP, "src/middleware.ts": "export function middleware() {}\n" };
    const head = { ...APP, "src/middleware.ts": middleware(`['/chat/:id']`) };
    assert.deepEqual(findMatcherBreaks(input(base, head))[0].routes, ["/", "/api/chat", "/login"]);
  });

  it("판단할 수 없는 matcher나 이번에 생긴 middleware는 건너뛴다", () => {
    assert.deepEqual(findMatcherBreaks(input(APP, { ...APP, "middleware.ts": middleware(`['/']`) })), []);
    const objectMatcher = { ...APP, "middleware.ts": middleware(`[{ source: '/' }]`) };
    assert.deepEqual(findMatcherBreaks(input({ ...APP, "middleware.ts": middleware(`['/:path*']`) }, objectMatcher)), []);
  });
});
