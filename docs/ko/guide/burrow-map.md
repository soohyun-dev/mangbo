# 흐름 점검 (Burrow Map)

<sub>[English](../../guide/burrow-map.md) · **한국어**</sub>

코드리뷰는 보통 **바뀐 줄**만 봅니다. 하지만 실제 사고는 바뀌지 않은 곳에서 납니다.
`types.ts`의 필드 이름 하나를 바꿨더니 그 타입을 쓰는 페이지 26개가 깨지고, 페이지 하나를 지웠더니 내비게이션 링크가 404를 가리킵니다.

흐름 점검은 **이번 변경이 diff 밖에서 끊어 놓은 연결**을 찾습니다. 코드는 import·링크·이벤트·호출로 이어져 있어서, 한 곳을 바꾸면 그 흐름을 타고 다른 곳이 깨집니다.

```
🐍 땅 경보 — src/lib/lotto/types.ts  (흐름 점검)
   이번 변경으로 파일 16개, 25곳이 깨진다: Property 'bonus' does not exist on type 'Draw'.
   · src/lib/lotto/validate.ts:41
   · src/lib/lotto/validate.ts:52
   · src/lib/lotto/data.ts:5
   · src/lib/lotto/stats.ts:24
   · src/lib/lotto/stats.ts:197
   · 외 20곳
```

- 원인이 된 파일마다 경보 하나로 묶습니다. 이름 하나를 바꿔 수십 곳이 깨져도 경보는 하나입니다.
- 다른 파일을 거쳐 이어졌다면 `←`로 거쳐 온 경로를 보여 줍니다: `src/page.ts:2  ← src/index.ts ← src/format.ts`
- 흐름 점검 경보는 컴파일러와 파일 구조로 확정합니다. **모델을 쓰지 않습니다.**
- 모든 흐름 점검 경보는 크리티컬이며 push를 막습니다.

## 원칙: 변경 전과 후를 비교한다

흐름 점검은 같은 검사를 **변경 전(기준 브랜치)** 과 **변경 후(지금)** 에 각각 돌려, 지금만 실패하는 것을 보고합니다.

- 원래부터 깨져 있던 곳은 이번 변경 탓이 아니므로 보고하지 않습니다.
- 바뀐 파일 자체의 타입 에러는 편집기가 이미 보여 주므로 보고하지 않습니다.
- 테스트·스토리 파일(`*.test.*`, `*.spec.*`, `*.stories.*`, `__tests__/`, `tests/`, `test-utils`)은 보고하지 않습니다. 테스트가 깨져도 배포된 앱은 깨지지 않고, 테스트 실행이 잡습니다.
- 모노레포에서는 바뀐 파일마다 가장 가까운 `tsconfig.json`으로 검사해서 패키지의 경로 별칭을 따라갑니다.

---

## 타입 끊김

바뀐 파일을 직접 또는 간접적으로 import하는 파일을 변경 전후로 타입 검사해, **새로 생긴 타입 에러**를 찾습니다.

| 이런 변경이 | 이런 곳을 깨뜨림 |
|---|---|
| 타입의 필드 이름 변경 | 그 필드를 읽는 컴포넌트 |
| 함수에 필수 인자 추가 | 기존 호출부 |
| export 삭제 | 그것을 import하던 파일 |
| re-export 경로 정리 | `index.ts`를 거쳐 쓰던 파일 |

**조건**: 저장소 루트에 `tsconfig.json`이 있는 TypeScript 프로젝트

---

## 링크 끊김

페이지·API·`public` 파일을 지우거나 옮겼는데 **옛 주소를 아직 가리키는 링크**를 찾습니다.

```tsx
// src/app/stats/page.tsx 를 지웠는데…
<Link href="/stats">통계</Link>          // 🐍 404
router.push(`/stats?range=${range}`);    // 🐍 404
fetch("/data/lotto.json");               // public/data/lotto.json 을 지웠다면 🐍
```

**보는 링크**: JSX의 `href` 속성, 객체의 `href`·`pathname` 값, `router.push`·`replace`·`prefetch`, `redirect`·`permanentRedirect`, `fetch`의 첫 인자

**주소표**: `next.config`가 있는 폴더마다 만듭니다 (모노레포 지원).

- `app/`, `src/app/`의 `page`·`route` 파일 (라우트 그룹 `(group)`, 동적 `[id]`, catch-all `[...slug]`, `[[...slug]]`)
- `pages/`, `src/pages/` (`_app` 등 `_`로 시작하는 파일 제외)
- `public/` 파일, `sitemap`·`robots`·`manifest` 메타데이터 파일
- `next.config`의 `redirects`·`rewrites`의 `source`

**경보하지 않는 경우**

- 주소가 그대로인 이동 (예: 라우트 그룹 폴더로 옮김)
- redirects가 옛 주소를 받아 줌
- `basePath`가 있거나 미들웨어가 `rewrite`하는 앱
- 외부 주소, `//cdn…`, 앞부분이 변수인 링크 (`` `${API}/stats` ``)

**조건**: Next.js 프로젝트에서, 파일이 지워진 변경일 때

---

## 끊긴 짝

짝을 이뤄야 동작하는 두 쪽 가운데 **한쪽만 사라진** 곳을 찾습니다. 타입 검사는 통과하지만 조용히 망가집니다.

### 이벤트

직접 만든 이벤트를 **보내는 곳이 모두 사라졌는데 듣는 곳은 남은** 경우입니다.

```ts
// save()에서 이 줄을 지웠다면…
window.dispatchEvent(new Event(CHANGE_EVENT));

// 이 리스너는 더 이상 불리지 않는다 🐍
window.addEventListener(CHANGE_EVENT, onChange);
```

- 이벤트 이름은 타입 검사기로 읽습니다. `const CHANGE_EVENT = "…"` 같은 상수도 따라갑니다.
- 보내는 쪽: `new Event(…)`, `new CustomEvent(…)`, `.emit(…)` · 듣는 쪽: `addEventListener`, `.on`, `.once`
- 이름을 정적으로 알 수 없는 송신(`new Event(name)`)이 프로젝트에 하나라도 있으면 판단하지 않습니다.
- `resize`처럼 소문자로만 된 이름은 브라우저가 계속 보낼 수 있으므로 보지 않습니다.

### Context

`createContext(null)`처럼 **빈 기본값**을 가진 Context의 Provider가 앱 어디에서도 렌더되지 않는데 읽는 곳은 남은 경우입니다. 읽는 곳은 `null`을 받습니다.

```tsx
// app/layout.tsx 에서 <ThemeProvider> 를 지웠다면…
const theme = useContext(ThemeContext);   // 🐍 이제 null
```

- 진입점(`app/`·`pages/` 폴더의 파일, `createRoot`로 앱을 띄우는 파일)에서 출발해 Provider를 감싼 컴포넌트(`Providers` → `ThemeProvider` → `ThemeContext.Provider`)를 따라갑니다.
- 기본값이 있는 Context, Provider를 배열 등 값으로 넘기는 코드, 진입점이 없는 라이브러리는 판단하지 않습니다.

테스트·스토리 파일(`*.test.*`, `*.spec.*`, `*.stories.*`, `__tests__/`)은 짝 검사에서 제외합니다. 테스트가 Provider를 감싸거나 이벤트를 직접 보내도 앱의 짝은 아니기 때문입니다.

**조건**: `tsconfig.json`이 있는 TypeScript 프로젝트

---

## 서버·클라이언트 경계

**서버 컴포넌트가 클라이언트 컴포넌트에 일반 함수를 넘기기 시작한 곳** (Next.js App Router). 빌드는 되지만 페이지를 그릴 때 "Functions cannot be passed directly to Client Components" 오류가 납니다.

```tsx
// app/settings/page.tsx (서버 컴포넌트)
<SaveButton onSave={() => revalidate()} />   // 🐍 SaveButton은 "use client"
```

- 서버 컴포넌트는 렌더 관계로 찾습니다: `app/`의 `page`, `layout`, `template`, `default`, `not-found`, `loading`의 기본 내보내기에서 시작해, JSX로 렌더하는 컴포넌트를 `"use client"` 파일의 컴포넌트를 만나기 전까지 따라갑니다. 서버 파일이 어떤 모듈에서 상수만 가져다 쓴다고 그 모듈의 컴포넌트가 서버 컴포넌트가 되지는 않습니다.
- 반대쪽이 바뀌어도 잡습니다: 공용 컴포넌트에 `"use client"`를 붙였는데 서버 컴포넌트가 여전히 함수를 넘기는 경우.
- 서버 액션은 넘어갈 수 있습니다: `"use server"` 파일의 함수, 또는 본문 맨 위에 `"use server"`가 있는 함수.
- 프로젝트 안의 클라이언트 컴포넌트만, 그리고 JSX에 바로 쓰거나 프로젝트에 소문자 이름으로 선언한 함수만 판단합니다. 대문자 이름은 컴포넌트일 수 있고, 라이브러리 컴포넌트는 따라가지 않습니다.
- 운영 중인 Next.js 앱 9개(서버 파일·클라이언트 컴포넌트 사용 각각 수백 곳)의 현재 코드에서 잡힌 곳은 **0**이었습니다. 실제로 있으면 페이지가 그려지지 않으니 당연한 결과입니다.

**필요한 것**: `tsconfig.json`이 있는 TypeScript 프로젝트

---

## 라우트 파라미터

**페이지가 경로에 더는 없는 `params` 이름을 읽는 곳** (Next.js App Router). `app/posts/[id]` 폴더를 `[slug]`로 바꿨는데 페이지가 여전히 `params.id`를 읽으면 `undefined`가 됩니다. `params` 타입을 손으로 적었다면 타입 검사도 알아채지 못합니다.

```tsx
// app/posts/[slug]/page.tsx (원래 폴더는 [id])
const { id } = await params;   // 🐍 항상 undefined
```

- `page`, `layout`, `template`, `default`, `route` 파일의 기본 내보내기, `generateMetadata`, 라우트 핸들러(`GET`, `POST` …)를 봅니다.
- 그 파일 경로의 동적 세그먼트가 맞는 이름입니다. 부모 폴더, catch-all(`[...slug]`, `[[...slug]]`), 라우트 그룹도 셉니다.
- `params.id`, `props.params.id`, `const { id } = await params`, `use(params)`, 별칭(`const p = await params; p.id`)으로 읽는 것을 봅니다. `params`를 통째로 넘기거나 `...rest`로 구조 분해하면 그 파일은 건너뜁니다.
- 운영 중인 앱 10개의 라우트 파일 1,867개에서 현재 코드에 이런 곳은 **1곳**이었습니다 (umami의 설정 페이지가 경로에 없는 `teamId`를 읽음). 변경 전부터 있던 것은 경보하지 않고, 이번에 새로 생긴 것만 경보합니다.

**필요한 것**: `tsconfig.json`이 있는 TypeScript 프로젝트

---

## middleware matcher

**원래 middleware를 거치던 라우트가 이제 거치지 않습니다** (Next.js). `middleware.ts`(또는 `proxy.ts`)의 `config.matcher`를 좁히면, middleware가 지키던 페이지가 아무 오류 없이 그냥 열립니다.

```ts
// 전: matcher: ['/((?!api|_next/static|_next/image).*)']
export const config = { matcher: ['/', '/:id', '/api/:path*', '/login'] };
// ⚠️ /chat/[id]가 이제 middleware를 거치지 않는다
```

- 변경 전후의 matcher를 Next.js와 같은 방식(path-to-regexp: `:id`, `:path*`, `(정규식)`)으로 읽고, 변경 전에도 있던 페이지·라우트 핸들러를 모두 대 봅니다.
- 문자열이 아닌 matcher(`has`·`missing`이 있는 객체, 변수)는 건너뜁니다. 이번에 생기거나 사라진 middleware도 건너뜁니다.
- **경보가 아니라 안내라서 push를 막지 않습니다.** 앱 13개의 실제 matcher 변경 49건에서 10번 알렸는데, 진짜 빈틈은 1건(ai-chatbot이 `/chat/[id]`를 빠뜨렸다가 나중에 다시 넣음)이고 대부분은 일부러 뺀 것(공개 페이지, cron)이었습니다. 읽어 보고 의도한 것이면 넘어가면 됩니다.

---

## 적어 둔 흐름

코드만 보고는 알 수 없는 "이건 꼭 이어져 있어야 한다"를 직접 적어 둘 수 있습니다. `.mangbo/config.json`:

```json
{
  "flows": [
    {
      "name": "회차 데이터 로딩",
      "steps": ["src/lib/lotto/useDraws.ts#useDraws", "src/lib/lotto/loadDrawsClient.ts#loadDrawsClient"]
    }
  ]
}
```

- 단계는 `저장소 기준 경로#export 이름`입니다. 앞 단계 함수가 다음 단계에 **닿으면** 이어진 것으로 봅니다: 호출, 콜백으로 넘김(`.then(saveToken)`), JSX로 렌더.
- 다른 함수를 거쳐도 됩니다. 거치는 함수는 3개까지 따라갑니다 (`login → handleSubmit → persist → writeStorage → saveToken`).
- 변경 전에는 이어져 있었는데 지금 끊겼거나, 단계 함수가 사라졌으면 경보합니다.

```
🐍 땅 경보 — src/lib/lotto/useDraws.ts  (흐름 점검)
   흐름 `회차 데이터 로딩`이 끊겼다: `useDraws`이(가) 더 이상 `loadDrawsClient`까지 이어지지 않는다
```

설정이 코드와 맞지 않으면(없는 함수, 처음부터 이어지지 않는 단계) 경보 대신 `⚠️` 안내만 보여 주고 push를 막지 않습니다.

**조건**: `tsconfig.json`이 있는 TypeScript 프로젝트

---

## 측정

| 검사 | 실험 (임시 복제본에서 일부러 끊음) | 실제 머지된 PR 24개 |
|---|---|---|
| 타입 끊김 | 필드 이름 1줄 변경 → 16개 파일 25곳 (테스트 파일 제외), 4.7초 | 오탐 0 |
| 링크 끊김 | `/stats` 페이지 삭제 → 링크 6곳, 2.4초 | 오탐 0 |
| 끊긴 짝 | `dispatchEvent` 1줄 삭제 → 남은 리스너 1곳, 3.8초 | 오탐 0 |
| 적어 둔 흐름 | `useDraws`가 `loadDrawsClient`를 더 이상 부르지 않게 변경 → 경보 1개 | — |

자세한 내용은 [측정 기록](../../M0-RESULTS.md#굴-지도-1단계-diff-밖에서-새로-깨진-타입-m2)에 있습니다.
