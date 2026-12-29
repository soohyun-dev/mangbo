# 경보

<sub>[English](../../guide/alarms.md) · **한국어**</sub>

망보는 규칙이 적습니다. 대신 각 규칙은 **실제로 터지는 경우만** 경보하도록 좁혀져 있습니다.
여기에 없는 것(스타일, 이름, 성능 취향, "이렇게 하면 더 좋다")은 지적하지 않습니다.

| 경보 | 규칙 | 심각도 |
|---|---|---|
| 🦅 하늘 경보 | [`html-injection`](#html-injection) | 크리티컬 |
| 🦅 하늘 경보 | [`open-redirect`](#open-redirect) | 크리티컬 |
| 🐍 땅 경보 | [`unhandled-promise`](#unhandled-promise) | 크리티컬 또는 경미 |
| 🐍 땅 경보 | [`swallowed-navigation`](#swallowed-navigation) | 크리티컬 |
| 🐍 땅 경보 | [`discarded-debounce`](#discarded-debounce) | 크리티컬 |
| 🐍 땅 경보 | [`near-miss-key`](#near-miss-key) | 크리티컬 |
| 🐍 땅 경보 | [`inverted-guard`](#inverted-guard) | 크리티컬 |
| 🐍 땅 경보 | [`missing-interpolation`](#missing-interpolation) | 크리티컬 |
| 🐍 땅 경보 | [`invalid-nesting`](#invalid-nesting) | 경미 |
| 🦂 잠복 경보 | [`effect-cleanup`](#effect-cleanup) | 크리티컬 |
| 🐍 땅 경보 (흐름 점검) | [흐름 점검](burrow-map.md) | 크리티컬 |

**크리티컬**은 push를 막고, **경미**는 보여 주기만 합니다. 규칙을 끄거나 직접 추가하려면 [설정](configuration.md#disabledrules)과 [규칙 만들기](writing-rules.md)를 보세요.

### 경보 하나만 끄기

경보가 틀렸거나 일부러 그렇게 둔 코드라면, 그 자리에 주석을 달아 끕니다.

```ts
save(); // mangbo-ignore
// mangbo-ignore unhandled-promise -- 다음 폴링에서 다시 시도한다
poll();
```

```tsx
{/* mangbo-ignore html-injection */}
<div dangerouslySetInnerHTML={{ __html: trustedHtml }} />
```

- 경보 줄 끝이나, 바로 윗줄(주석만 있는 줄)에 씁니다.
- 규칙 id를 쉼표로 적으면 그 규칙만 끕니다. id가 없으면 그 줄의 모든 규칙을 끕니다.
- 파일 어디에든 `mangbo-ignore-file`을 쓰면 파일 전체를 끕니다. 규칙 id를 적으면 그 규칙만 끕니다.
- 흐름 점검으로 깨진 곳은 그 줄에 `mangbo-ignore burrow-map`을 씁니다.
- `--` 뒤는 이유입니다. 망보는 읽지 않지만 팀원은 읽습니다.

꺼 둔 지점은 모델에 묻기 전에 건너뜁니다.

---

## `html-injection`

🦅 HTML로 해석되는 곳에 믿을 수 없는 값이 들어갑니다. XSS로 이어집니다.

**보는 곳**: `dangerouslySetInnerHTML={{ __html }}`, `innerHTML`·`outerHTML` 대입, `insertAdjacentHTML`, `document.write`

```tsx
// 🦅 경보: URL에서 온 값이 그대로 HTML이 된다
const q = searchParams.get("q");
return <div dangerouslySetInnerHTML={{ __html: `<b>${q}</b>` }} />;
```

**경보하지 않는 경우**

- 문자열 상수, 보간 없는 템플릿, import한 값 (빌드 시점에 정해짐)
- `sanitize(...)` 결과
- 이미 만들어진 DOM 요소를 직렬화한 값 (`svg.outerHTML`). 타입이 DOM 요소일 때만 인정합니다

---

## `open-redirect`

🦅 사용자가 정하는 값(URL 쿼리, 폼)이 이동할 주소를 정합니다. 공격자가 우리 도메인의 링크를 보내 자기 피싱 페이지로 보낼 수 있습니다.

**보는 곳**: `redirect()`·`permanentRedirect()`, `NextResponse.redirect()`, `router.push()`·`router.replace()`, `location.href =`, `location.assign()`·`location.replace()`. 값이 `searchParams`, `useSearchParams()`, `query`, `formData`에서 올 때만

```ts
// 🦅 경보: ?next=@evil.example이면 https://your.site@evil.example로 간다
const next = requestUrl.searchParams.get("next");
return NextResponse.redirect(requestUrl.origin + next);
```

**경보하지 않는 경우**

- 이름으로 검사임을 알 수 있는 함수를 거친 값 (`isSafeRedirect(next)`, `sanitizeRedirectTo(...)`, `isValidInternalRedirect(...)`). 리다이렉트를 감싸는 `if`든, 앞에서 빠져나가는 `if`든 같습니다
- 고정된 경로 뒤에 붙인 값 (`` `/workspace/${slug}` ``, `"/app/" + next`), 또는 `pathname`만 쓴 값
- `/`만 앞에 붙인 값(`` `/${next}` ``)은 여전히 지점입니다: `next=/evil.example`이면 `//evil.example`이 됩니다

---

## `swallowed-navigation`

🐍 `next/navigation`의 `redirect()`와 `notFound()`는 특별한 에러를 던져서 동작합니다. `try` 안에서 부르고 `catch`가 그 에러를 삼키면, 이동이 조용히 일어나지 않습니다. 사용자는 그 페이지에 남거나, 액션이 "성공"했는데 다음 화면으로 넘어가지 않습니다.

**보는 곳**: `next/navigation`에서 가져온 `redirect()`, `permanentRedirect()`, `notFound()`, `forbidden()`, `unauthorized()`(별칭 포함)를, 같은 함수 안의 `catch`가 있는 `try` 블록에서 부를 때

```ts
// 🐍 경보: catch가 NEXT_REDIRECT를 삼킨다
try {
  await db.save(form);
  redirect("/done");
} catch (error) {
  console.error(error);
  return { error: "failed" };
}
```

**경보하지 않는 경우**

- `catch`가 다시 던지거나(`throw`), Next의 에러를 내보내는 경우 (`unstable_rethrow(error)`, `isRedirectError(error)`, `error.digest` 확인)
- `catch`에서 같은 함수를 다시 부르는 경우 (`catch { notFound(); }`)
- `try/catch` 뒤에서 부르거나, `finally`만 있는 `try`, `try` 안에서 정의한 콜백 안에서 부르는 경우

이 규칙은 모델에 묻지 않습니다. `catch` 블록을 보면 정해집니다.

---

## `discarded-debounce`

🐍 `debounce()`와 `throttle()`은 감싼 함수를 부르지 않고 새 함수를 돌려줍니다. 감싼 코드는 그 새 함수를 불러야 돕니다. 돌려받은 함수를 버리면 감싼 코드는 한 번도 돌지 않습니다. 스크롤 핸들러가 상태를 바꾸지 않거나, 검색창이 검색하지 않습니다.

**보는 곳**: 결과를 버리는(문장 하나로 끝나는) `debounce(...)`·`throttle(...)` 호출, 부를 때마다 새 함수를 돌려주기만 하는 `useCallback(() => debounce(...))`. 함수를 감싸는 종류가 분명할 때만 봅니다. lodash, lodash-es, `lodash.debounce`, throttle-debounce, es-toolkit 등에서 가져왔거나, `_.debounce`·`lodash.debounce`로 부르거나, 함수 리터럴을 감쌀 때입니다.

```tsx
// 🐍 경보: debounce한 함수를 만들고 바로 버린다
const handleScroll = useCallback(() => {
  debounce(() => setHasScrolled(window.scrollY > 0), 100);
}, []);
```

**조용한 경우**

- 돌려받은 함수를 보관하고 부를 때: `useMemo(() => debounce(...), [])`, `useRef(debounce(...))`, `const run = debounce(...)`, `useCallback(debounce(...), [])`, `debounce(...)()`
- 같은 이름의 다른 API일 때. 예: Angular 시그널 폼의 `debounce(path, ms)`

이 규칙은 모델에 묻지 않습니다. 공개 저장소 21개의 파일 34,108개에서 경보를 내지 않았고, vercel/commerce `9b4408c`에서 고친 버그를 잡습니다.

---

## `near-miss-key`

🐍 객체를 만들 때 넣지 않은 키로 찾는데, 그 키가 넣은 키 하나와 한 글자만 다릅니다. 키가 그냥 `string`이라 타입 검사는 통과하고, 실행하면 찾지 못합니다. 엉뚱한 모델, 빠진 설정, 에러로 이어집니다.

**보는 곳**: `receiver.method('some-key')`에서 `receiver`가 프로젝트 안에서 객체 리터럴을 품은 값으로 정의된 변수일 때입니다(같은 파일이든 다른 파일에서 가져왔든). 망보는 변수를 정의까지 따라가 거기 따옴표로 적힌 키(`'artifact-model': ...`)를 모아 견줍니다. 쓴 키가 그중에 없고, 한 글자 차이(한 글자 더함·뺌·바꿈, 이웃한 두 글자 맞바꿈)인 키가 정확히 하나 있을 때만 경보합니다.

```ts
// lib/ai/providers.ts
export const myProvider = customProvider({
  languageModels: {
    'title-model': openai('gpt-4-turbo'),
    'artifact-model': openai('gpt-4o-mini'),
  },
});

// artifacts/code/server.ts
// 🐍 경보: myProvider에는 'artifacts-model'이 없고 'artifact-model'이 있다
const model = myProvider.languageModel('artifacts-model');
```

**조용한 경우**

- 정의된 키이거나, 한 글자 차이인 키가 없을 때
- 숫자만 다르거나(`'dall-e-2'`와 `'dall-e-3'`) 대소문자만 다를 때
- 키가 6글자보다 짧을 때
- 정의 쪽 이름이 따옴표 없이 적혔을 때(`defaultValues: ...`). 대개 찾아 쓰는 키가 아니라 옵션 이름입니다
- 변수를 따라갈 타입 정보가 없을 때

이 규칙은 모델에 묻지 않습니다. 공개 저장소 20개의 파일 약 35,000개에서 경보를 내지 않았고, vercel/ai-chatbot `95a2af2`에서 고친 버그를 잡습니다.

---

## `inverted-guard`

🐍 잘못된 값인지 묻는 검사를 거꾸로 부정했습니다. `if (!isInvalidDate(date)) return null;`은 날짜가 *올바를 때* 나가 버립니다. 그래서 아래 코드는 잘못된 날짜일 때만 돌고, 그 날짜를 포맷합니다. 컴포넌트는 올바른 날짜를 한 번도 보여 주지 못하고, 잘못된 날짜에서는 깨집니다.

**보는 곳**: 함수 안의 `if (!isInvalidX(value))`나 `if (!isNotValidX(value))`로, `else`가 없고 안에서 아무것도 돌려주지 않고 나가기만(`return`, `return null`, `return undefined`, `return false`) 할 때입니다. 그 뒤 코드가 `value`를 호출 인자로 넘기거나 속성을 읽어야 경보합니다.

```tsx
// 🐍 경보: 날짜가 올바르면 나가고, 잘못됐을 때 포맷한다
if (!isInvalidDate(date)) {
  return null;
}
return <Text>{formatDistanceToNow(date)}</Text>;
```

**조용한 경우**

- 부정하지 않았거나(`if (isInvalidDate(date)) return null`), 긍정형으로 물을 때(`if (!isValidDate(date))`)
- 값이 아니라 에러 종류를 가리는 이름일 때(`isInvalidGrantError`)
- 검사 뒤 코드가 그 값을 쓰지 않거나, `if`에 `else`가 있거나, 나가기 전에 다른 일을 할 때
- 검사가 인자를 둘 이상 받을 때

이 규칙은 모델에 묻지 않습니다. 공개 저장소 21개의 파일 약 37,000개에서 경보를 내지 않았고, umami `af958b6`에서 고친 버그를 잡습니다.

---

## `missing-interpolation`

🐍 문자열에 값을 넣으려던 자리에 변수 이름이 글자로 들어갔습니다. 작은따옴표 속 `fetch('${API_URL}/login')`은 `${API_URL}/login`이라는 주소를 그대로 요청하고, `` `?token=recipientToken` ``은 토큰 대신 `recipientToken`이라는 글자를 보냅니다.

**보는 곳**: 그 자리에서 코드가 볼 수 있는 이름(매개변수, 변수, import, `this.x`, 또는 `window`, `process`, `document`, `location`, `globalThis`, `import.meta`)이 다음 모양으로 글자가 된 곳입니다.

| 모양 | 예 | 고칠 것 |
|---|---|---|
| 따옴표 속 `${name}` | `'${API_URL}/api'` | 백틱으로 감싼다 |
| 템플릿 속 `{name}` | `` `-> {newPhase}` `` | `${newPhase}` |
| 템플릿 속 단어에 붙은 `$name` | `` `session-$tenantId` `` | `${tenantId}` |
| 템플릿 속 `\${name}` | `` `<b>\${stats.total}</b>` `` | 역슬래시를 뺀다 |
| 이미 `${}`를 쓰는 템플릿에서 키 이름을 품은 쿼리 값 | `` `/signed?token=recipientToken` `` | `${recipientToken}` |

```ts
// 🐍 경보: "${API_URL}/api/login"이라는 주소를 글자 그대로 요청한다
const res = await fetch('${API_URL}/api/login', { method: "POST" });
```

**조용한 경우**

- 그 자리에서 보이지 않는 이름일 때(다른 스크립트 파일에서 정의한 전역은 조용합니다)
- 중괄호가 다른 문법일 때: `{{name}}`, `{name:Type}`, GraphQL `$id`, OData `?$skip`, JSON 스키마 `"$ref"`, JSX `<span>{i}</span>`와 `={value}`, `{projectRoot}/dist` 같은 경로 토큰
- 태그 템플릿(`` sql`…` ``, `` gql`…` ``)일 때: 저마다 자리표시자 문법이 있습니다
- 코드를 만드는 문자열일 때: 안쪽 템플릿의 백틱이 있거나, 그 이름을 직접 선언하거나(`const i = …`), 정규식 문자 클래스일 때
- 쿼리 값이 키의 값이 아니라 필드 이름일 때(`?fields=jobTitle`)

이 규칙은 모델에 묻지 않습니다. 공개 저장소 19개(앱과, Vite·Astro·TanStack Router처럼 코드를 만드는 도구)의 파일 약 99,000개에서 경보를 내지 않았습니다. 이런 버그를 고친 공개 커밋 58개를 검색으로 모아 고치기 직전 코드에 돌려 30개를 잡았고, 놓친 것은 대부분 다른 종류의 버그이거나 다른 파일에서 정의한 이름이었습니다. documenso `38a8279`에서 고친 버그도 잡습니다.

---

## `invalid-nesting`

🐍 **경미.** 브라우저가 쓴 그대로 두지 않는 HTML입니다. `<p>` 안에 `<div>`가 있으면 파서가 `<p>`를 먼저 닫습니다. 그러면 서버가 그린 HTML로 만든 화면이 React 트리와 달라져, React가 하이드레이션 오류를 내고 클라이언트에서 다시 그립니다. `<a>` 안의 `<a>`, `<button>` 안의 `<button>`, `<form>` 안의 `<form>`, 제목 안의 제목도 같습니다.

흔한 경우는 `<p>`가 컴포넌트 안에 숨어 있을 때입니다. shadcn의 `DialogDescription`, `AlertDialogDescription`, `SheetDescription`은 Radix `Description`, 곧 `<p>`를 그립니다.

```tsx
// 🐍 경보: DialogDescription은 <p>를 그리고, <p> 안에는 <p>가 올 수 없다
<DialogDescription>
  <p>Add or remove principals from this item's ACL.</p>
</DialogDescription>
```

**컴포넌트가 무엇을 그리는지 아는 방법**

- HTML 태그는 쓴 그대로, 라우터 `Link`(Next.js, React Router, Remix, TanStack Router)는 `<a>`
- 알려진 라이브러리 컴포넌트: Radix `Dialog.Description`(`<p>`)과 `Title`(`<h2>`), 본문 variant의 MUI `Typography`와 `DialogContentText`(`<p>`), react-bootstrap `Card.Text`, Chakra·Mantine `Text`(`<p>`)
- 프로젝트 컴포넌트는 타입 정보로 선언을 따라가, 컴포넌트가 돌려주는 요소가 하나이고 children을 그 안에 넣을 때(`{...props}`나 `{children}`) 그 태그로 봅니다
- 타입 정보가 없으면 shadcn 경로(`ui/dialog`, `ui/alert-dialog`, `ui/sheet`, `ui/drawer`)에서 들여온 `…Description`을 `<p>`로 봅니다

**조용한 경우**

- 컴포넌트가 무엇을 그릴지 모를 때: 모르는 라이브러리, `return`이 둘 이상인 컴포넌트, `as`·`component`·`asChild`·`render` 속성
- 컴포넌트의 children을 거쳐 중첩될 때(`<p><Card><div/></Card></p>`): children을 어디에 둘지는 컴포넌트가 정합니다
- 사이에 `<button>`이나 `<svg>`가 있을 때: `<p>`의 범위가 거기서 끊깁니다
- 예전 Next.js의 `<Link><a>…</a></Link>`, `legacyBehavior`·`passHref`가 붙은 `Link`
- `.ts` 파일

**심각도**: 경미. React가 다시 그린 뒤 화면은 대개 나오므로 push를 막지 않습니다.

이 규칙은 모델에 묻지 않습니다. 위 저장소 19개에서 경보 21건을 냈고, 모두 그 코드에 지금도 남아 있는 진짜 잘못된 중첩이었습니다(papermark 15, cal.com 4, inbox-zero 2). 오탐은 없었습니다. 중첩 수정을 검색(`validateDOMNesting`, "cannot be a descendant of")해서 모은 공개 커밋 102개의 고치기 직전 코드에서, 파일이 들여오는 컴포넌트까지 있을 때 39개, 바뀐 파일만으로 27개를 잡았습니다. 놓친 것은 대부분 children을 다른 파일에서 받는 감싸개 안에서 고쳤거나, 모르는 라이브러리를 거쳤거나, 다른 버그였습니다.

---

## `unhandled-promise`

🐍 실패할 수 있는 Promise의 reject를 아무도 받지 않습니다. 브라우저에서는 처리되지 않은 에러가 되고, 화면은 로딩 상태에 멈추기 쉽습니다.

```ts
// 🐍 경보: 데이터 파일을 못 받으면 setDraws가 영원히 불리지 않는다
useEffect(() => {
  import("@data/lotto.json").then((m) => setDraws(m.default));
}, []);
```

망보는 **reject 경로를 직접 찾았을 때만** 모델에게 묻습니다. 경로가 되는 것:

- 네트워크·파일 같은 외부 비동기 API (`fetch`, 라이브러리의 Promise 반환 함수)
- 동적 `import()`
- async 함수나 `then` 콜백 안의 `throw`, `Promise.reject`, `reject`를 부르는 `new Promise`

**경보하지 않는 경우**

- 호출하는 함수가 안에서 오류를 모두 잡도록 만들어져 있음 (catch 후 기록, `try/catch`로 감싼 async)
- 타입이 `any`라서 무엇이 오는지 알 수 없음
- reject 경로를 찾지 못함

**심각도**: reject 경로가 모두 실패해도 피드백만 빠지는 브라우저 API(클립보드, 공유, 진동, 전체 화면, 미디어 재생, 화면 꺼짐 방지)에서만 나오면 **경미**입니다. 같은 파일의 async 함수를 부르고 promise를 버리는 호출(`await` 없는 `save(props);`)도 **경미**입니다: 일부러 기다리지 않는 경우가 많습니다. 그 밖에는 크리티컬입니다.

---

## `effect-cleanup`

🦂 `useEffect`에서 등록한 것을 정리하지 않습니다. 컴포넌트가 사라져도 리스너·타이머가 남아 메모리가 새고, 사라진 컴포넌트의 상태를 바꾸려 합니다.

**보는 짝**

| 등록 | 해제 |
|---|---|
| `addEventListener` | 같은 대상·이벤트·핸들러의 `removeEventListener` |
| `observe` (Resize·Intersection·Mutation Observer) | `disconnect` 또는 `unobserve` |
| `setInterval` | `clearInterval` |
| `subscribe`·`listen`·`watch`·`onXxx(() => …)` | 반환된 해제 함수 호출, `unsubscribe` |

```tsx
// 🦂 경보: window 리스너가 컴포넌트보다 오래 산다
useEffect(() => {
  window.addEventListener("resize", onResize);
}, []);
```

**경보하지 않는 경우**

- cleanup에서 짝을 맞춰 해제함 (조기 return 경로 포함)
- `{ once: true }` 리스너
- 구독 함수가 돌려준 해제 함수를 그대로 반환함 (`return store.subscribe(...)`). 타입으로 함수임을 확인할 때만 인정합니다

`window`·`document`에 붙인 리스너나 `setInterval`을 정리하지 않으면 모델 없이 바로 경보합니다(`구조 확인`). 컴포넌트 안의 요소에 붙인 리스너처럼 요소와 함께 사라질 수도 있는 등록은 모델에게 묻습니다.

---

## 판정 근거

경보마다 어떻게 확정했는지 붙습니다.

| 표시 | 뜻 |
|---|---|
| `구조 확인` | 코드 구조만으로 확정했습니다. 모델을 쓰지 않았습니다 |
| `3표 일치` | 같은 질문을 모델에게 세 번 물어 세 번 모두 "실패한다"고 답했습니다 |

한 번이라도 다른 답이 나오면 경보하지 않습니다. 자세한 과정은 [동작 방식](how-it-works.md)에 있습니다.
