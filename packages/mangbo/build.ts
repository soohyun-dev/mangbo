/**
 * npm 패키지 빌드: CLI를 JS 파일 하나로 묶고, README를 npm 페이지에서도 링크가 살도록 고쳐 담는다.
 * TypeScript는 사용자의 프로젝트를 읽는 데 쓰므로 묶지 않고 의존성으로 둔다.
 */
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const { version } = JSON.parse(readFileSync(join(here, "package.json"), "utf8")) as { version: string };
const REPOSITORY = "https://github.com/soohyun-dev/mangbo";

rmSync(join(here, "dist"), { recursive: true, force: true });
await build({
  entryPoints: [join(root, "packages/cli/src/main.ts")],
  outfile: join(here, "dist/mangbo.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  external: ["typescript"],
  define: { "process.env.MANGBO_VERSION": JSON.stringify(version) },
  legalComments: "none",
});

/** 저장소 안의 상대 링크를 GitHub 주소로: npm 페이지에는 저장소 파일이 없다 */
function absoluteLinks(markdown: string): string {
  return markdown
    .replace(/(src=")(assets\/[^"]+)/g, `$1${REPOSITORY}/raw/main/$2`)
    .replace(/(\]\()((?:docs|assets)\/[^)]+|LICENSE)/g, `$1${REPOSITORY}/blob/main/$2`)
    .replace(/(href=")(docs\/[^"]+|README\.ko\.md|LICENSE)/g, `$1${REPOSITORY}/blob/main/$2`);
}

writeFileSync(join(here, "README.md"), absoluteLinks(readFileSync(join(root, "README.md"), "utf8")));
copyFileSync(join(root, "LICENSE"), join(here, "LICENSE"));
console.log(`mangbo ${version} 빌드 완료: dist/mangbo.js`);
