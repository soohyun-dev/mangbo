import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findRouteBreaks } from "../src/burrow/routeLinks.ts";

const CONFIG = "next.config.ts";
const NAV = "src/components/Nav.tsx";

/** 파일 목록과 내용으로 가상의 저장소를 만든다 */
function breaks(baseFiles: string[], head: Record<string, string>) {
  return findRouteBreaks({ baseFiles, headFiles: Object.keys(head), read: (file) => head[file] });
}

const routes = ["src/app/page.tsx", "src/app/stats/page.tsx", "src/app/round/[round]/page.tsx", "public/data/lotto.json"];

describe("흐름 점검: 사라진 페이지를 가리키는 링크", () => {
  it("지운 페이지를 가리키는 href를 잡고, 원인 파일을 남긴다", () => {
    const head = {
      [CONFIG]: "export default {};",
      "src/app/page.tsx": "",
      "src/app/round/[round]/page.tsx": "",
      [NAV]: `export const NAV = [{ href: "/stats" }, { href: "/" }];`,
    };
    const found = breaks([CONFIG, NAV, ...routes], head);
    assert.deepEqual(found, [{ file: NAV, line: 1, link: "/stats", cause: "src/app/stats/page.tsx" }]);
  });

  it("변수가 들어간 링크도 동적 라우트를 따라간다", () => {
    const head = {
      [CONFIG]: "",
      "src/app/page.tsx": "",
      "src/app/stats/page.tsx": "",
      [NAV]: "const a = <Link href={`/round/${draw.round}`} />;\nrouter.push(`/round/${n}?tab=1`);",
    };
    const found = breaks([CONFIG, NAV, ...routes], head);
    assert.deepEqual(
      found.map((item) => [item.line, item.link]),
      [
        [1, "/round/…"],
        [2, "/round/…?tab=1"],
      ],
    );
  });

  it("지운 public 파일을 fetch하면 잡는다", () => {
    const head = { [CONFIG]: "", "src/app/page.tsx": "", "src/lib/load.ts": `fetch("/data/lotto.json");` };
    assert.equal(breaks([CONFIG, "src/lib/load.ts", ...routes], head)[0]?.cause, "public/data/lotto.json");
  });

  it("주소가 그대로인 이동(라우트 그룹으로 옮김)은 경보가 아니다", () => {
    const head = {
      [CONFIG]: "",
      "src/app/(main)/stats/page.tsx": "",
      "src/app/round/[round]/page.tsx": "",
      "public/data/lotto.json": "",
      [NAV]: `<a href="/stats" />`,
    };
    assert.deepEqual(breaks([CONFIG, NAV, ...routes], head), []);
  });

  it("next.config의 redirect가 받아 주면 경보가 아니다", () => {
    const head = {
      [CONFIG]: `export default { redirects: async () => [{ source: "/stats", destination: "/", permanent: true }] };`,
      "src/app/page.tsx": "",
      [NAV]: `<a href="/stats" />`,
    };
    assert.deepEqual(breaks([CONFIG, NAV, ...routes], head), []);
  });

  it("basePath나 미들웨어 rewrite가 있으면 판단하지 않는다", () => {
    const nav = { [NAV]: `<a href="/stats" />`, "src/app/page.tsx": "" };
    assert.deepEqual(breaks([CONFIG, NAV, ...routes], { ...nav, [CONFIG]: `export default { basePath: "/docs" };` }), []);
    const rewriting = { ...nav, [CONFIG]: "", "src/middleware.ts": "return NextResponse.rewrite(url);" };
    assert.deepEqual(breaks([CONFIG, NAV, ...routes], rewriting), []);
  });

  it("Next 프로젝트가 아니거나, 외부 주소·앞이 변수인 링크는 보지 않는다", () => {
    const nav = { [NAV]: "<a href=\"https://x.com/stats\" />; fetch(`${API}/stats`); <a href=\"//cdn/stats\" />" };
    assert.deepEqual(breaks([NAV, ...routes], { [NAV]: `<a href="/stats" />` }), []);
    assert.deepEqual(breaks([CONFIG, NAV, ...routes], { [CONFIG]: "", ...nav }), []);
  });

  it("모노레포: 앱 폴더 안의 링크만 그 앱의 라우트와 맞춘다", () => {
    const appConfig = "apps/web/next.config.mjs";
    const base = [appConfig, "apps/web/app/pricing/page.tsx", "packages/ui/Nav.tsx", "apps/web/Nav.tsx"];
    const head = {
      [appConfig]: "",
      "packages/ui/Nav.tsx": `<a href="/pricing" />`,
      "apps/web/Nav.tsx": `<a href="/pricing" />`,
    };
    assert.deepEqual(
      breaks(base, head).map((item) => item.file),
      ["apps/web/Nav.tsx"],
    );
  });
});
