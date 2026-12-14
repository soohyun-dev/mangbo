import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSource } from "../src/ast.ts";
import { findRedirectSites } from "../src/sites/redirectSites.ts";

function siteLines(code: string): number[] {
  return findRedirectSites(parseSource(code)).map((site) => site.startLine);
}

describe("오픈 리다이렉트 지점", () => {
  it("쿼리 값을 그대로 리다이렉트하는 곳", () => {
    const cases = [
      `export function GET(request: NextRequest) {
  const next = request.nextUrl.searchParams.get("next");
  return NextResponse.redirect(new URL(next ?? "/", request.url));
}`,
      `export default async function Page({ searchParams }: Props) {
  const { callbackUrl } = await searchParams;
  redirect(callbackUrl);
}`,
      `export default function Page({ searchParams: { returnTo } }: Props) {
  redirect(returnTo);
}`,
      `function Login() {
  const params = useSearchParams();
  const router = useRouter();
  const onDone = () => router.push(params.get("redirect") || "/home");
}`,
      `function Login() {
  const to = useSearchParams().get("to");
  window.location.href = to!;
}`,
      `async function signIn(formData: FormData) {
  "use server";
  redirect(String(formData.get("redirectTo")));
}`,
      // nuqs로 읽은 URL 쿼리 상태 (openstatus onboarding)
      `function Onboarding() {
  const [{ step, callbackUrl }, setSearchParams] = useQueryStates(parsers);
  const router = useRouter();
  useEffect(() => { if (callbackUrl) router.push(callbackUrl); }, [callbackUrl]);
}`,
      `function Login() {
  const [next] = useQueryState("next");
  window.location.href = next ?? "/";
}`,
      // origin 뒤에 붙이면 next=@evil.com으로 https://site@evil.com이 된다
      `export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const next = requestUrl.searchParams.get("next");
  if (next) return NextResponse.redirect(requestUrl.origin + next);
}`,
      `export function GET(req: NextApiRequest) {
  const url = new URLSearchParams(location.search).get("next");
  location.assign(\`\${url}\`);
}`,
    ];
    for (const code of cases) assert.equal(siteLines(code).length, 1, code);
  });

  it("검증 함수를 거친 값은 지점이 아니다", () => {
    const cases = [
      `const next = sanitizeRedirectTo(searchParams.get("next"));
redirect(next);`,
      `const next = searchParams.get("next");
if (isValidInternalRedirect(next)) redirect(next);`,
      // documenso: 같은 변수에 검증한 값을 다시 담는다
      `let returnTo = new URL(request.url).searchParams.get("returnTo") ?? undefined;
returnTo = isValidReturnTo(returnTo) ? normalizeReturnTo(returnTo) : undefined;
throw redirect(returnTo || "/");`,
      `function go() {
  const next = searchParams.get("next");
  if (!isSafeUrl(next)) return redirect("/");
  redirect(next);
}`,
    ];
    for (const code of cases) assert.deepEqual(siteLines(code), [], code);
  });

  it("경로가 고정되었거나 pathname만 쓰면 지점이 아니다", () => {
    const cases = [
      `const slug = searchParams.get("slug");
redirect(\`/workspace/\${slug}\`);`,
      `const next = searchParams.get("next");
redirect("/app/" + next);`,
      `const next = new URL(searchParams.get("next")!, base).pathname;
redirect(next);`,
      `redirect("/login");`,
      `const id = params.id;
router.push(id);`,
    ];
    for (const code of cases) assert.deepEqual(siteLines(code), [], code);
  });

  it("앞이 '/'뿐인 템플릿은 //evil.com이 될 수 있어 지점이다", () => {
    assert.equal(siteLines(`const next = searchParams.get("next");\nredirect(\`/\${next}\`);`).length, 1);
  });
});
