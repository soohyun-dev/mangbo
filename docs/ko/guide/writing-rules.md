# 규칙 만들기

<sub>[English](../../guide/writing-rules.md) · **한국어**</sub>

팀마다 반복해서 터지는 버그가 있습니다. 그런 버그를 망보 규칙으로 만들어 저장소에 넣으면, 기본 규칙과 똑같이 push 전에 순찰합니다.

## 규칙의 모양

규칙은 평범한 JavaScript 객체입니다.

```js
export default {
  id: "unguarded-json-parse",     // 소문자·숫자·하이픈
  alarm: "ground",                // "sky" 🦅 보안 · "ground" 🐍 크래시 · "latent" 🦂 잠복
  sites(file, { ts, checker }) {},     // 필수: 의심 지점
  detect(file, { ts, checker }) {},    // 선택: 구조로 확실할 때의 신호
  severity(file, site, { ts, checker }) {}, // 선택: "critical"(기본) 또는 "minor"
};
```

망보는 모든 규칙을 같은 순서로 돌립니다. 기본 규칙도 이 모양입니다.

```
sites  → 지점이 없으면 끝
detect → "safe"면 기각, "alarm"이면 경보 (모델 없이)
       → 신호가 없으면 지점의 question을 모델에게 3번 물어 모두 "실패"일 때만 경보
```

### `sites(file, context)` — 필수

모델에게 물을 **위치**와 그 위치에 맞춘 **좁은 질문**을 돌려줍니다.

```js
{ startLine: 12, endLine: 12, question: "Can this JSON.parse receive malformed input and crash the caller?" }
```

- `file`은 TypeScript `SourceFile`입니다. 이번 변경과 겹치는 지점만 판정합니다.
- 질문은 영어로, "예/아니오로 답할 수 있는 실패 하나"를 묻습니다. "이 코드에 문제가 있나?" 같은 넓은 질문은 오탐을 부릅니다.

### `detect(file, context)` — 선택

구조만으로 확실한 경우 신호를 냅니다. 신호가 있는 지점은 모델에게 묻지 않습니다.

```js
{ kind: "alarm", line: 12, message: "깨진 JSON이 오면 예외가 그대로 올라간다." }
{ kind: "safe",  line: 20, message: "try 안에서 파싱한다." }
```

- 같은 지점에 `alarm`과 `safe`가 함께 있으면 `alarm`이 이깁니다.
- `message`는 경보 설명으로 그대로 쓰입니다. 한국어로 쓰면 그대로, 영어로 쓰면 망보가 한국어로 다듬습니다.
- 영어 보고(`"language": "en"`)도 지원하려면 `{ en: "…", ko: "…" }`로 두 문장을 줍니다.
- **오탐을 줄이는 가장 좋은 방법은 `safe` 신호를 잘 만드는 것입니다.** 모델에게 묻는 지점이 적을수록 틀릴 기회도 줄어듭니다.

### `context`

| 이름 | 설명 |
|---|---|
| `ts` | 망보가 쓰는 TypeScript 모듈. **직접 `import "typescript"` 하지 말고 이것을 쓰세요.** 같은 판이어야 노드 판별이 맞습니다 |
| `checker` | 프로젝트 타입 검사기. `tsconfig.json`이 없으면 `undefined` |

## 예제: try 밖의 `JSON.parse`

`mangbo/rules.mjs`:

```js
const lineOf = (file, node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

/** 파일 안의 JSON.parse 호출 */
function parseCalls(ts, file) {
  const found = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === "JSON.parse") found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** 같은 함수 안에서 try로 감싸여 있는가 */
function insideTry(ts, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTryStatement(current)) return true;
    if (ts.isFunctionLike(current)) return false;
  }
  return false;
}

export default [
  {
    id: "unguarded-json-parse",
    alarm: "ground",
    sites: (file, { ts }) =>
      parseCalls(ts, file).map((node) => ({
        startLine: lineOf(file, node),
        endLine: lineOf(file, node),
        question: "Can this JSON.parse receive malformed input and crash the caller?",
      })),
    detect: (file, { ts }) =>
      parseCalls(ts, file)
        .filter((node) => insideTry(ts, node))
        .map((node) => ({ kind: "safe", line: lineOf(file, node), message: "try 안에서 파싱한다." })),
  },
];
```

try 안의 호출은 구조로 안전 처리하고, 나머지만 "이 입력이 깨질 수 있나?"를 모델에게 묻습니다. 상수 문자열을 파싱하는 코드처럼 실제로는 안전한 경우를 모델이 걸러 냅니다.

`.mangbo/config.json`:

```json
{ "plugins": ["./mangbo/rules.mjs"] }
```

```
🐍 땅 경보 — src/lib/readSaved.ts:2  (3표 일치)
   저장된 값이 깨져 있으면 JSON.parse가 예외를 던져 화면이 그려지지 않는다.
```

## 불러오기

`plugins`에는 두 가지를 적을 수 있습니다.

| 형식 | 예 | 찾는 곳 |
|---|---|---|
| 경로 | `"./mangbo/rules.mjs"` | 저장소 루트 기준 |
| 패키지 | `"mangbo-rules-nextjs"` | 저장소에 설치된 패키지 (`npm install -D`) |

- 모듈은 규칙 하나 또는 규칙 배열(룰 팩)을 `default`로 내보냅니다.
- 파일은 ES 모듈이어야 합니다 (`.mjs`, 또는 `"type": "module"` 패키지의 `.js`).
- 불러오지 못하거나 모양이 틀리면 망보는 이유를 경고하고 **기본 규칙으로 순찰을 이어 갑니다.** 플러그인 실수로 push가 막히지 않습니다.
- 기본 규칙과 id가 겹치면 거부합니다. 기본 규칙을 대신하려면 [`disabledRules`](configuration.md#disabledrules)로 끄고 새 id를 쓰세요.

> [!WARNING]
> 플러그인은 `git push` 때마다 내 머신에서 실행되는 코드입니다. ESLint 플러그인처럼, 믿을 수 있는 것만 넣으세요.

## 좋은 규칙의 기준

망보에 넣을 규칙은 다음을 만족해야 합니다.

1. **실제로 터진 버그에서 출발합니다.** 그 버그를 만든 커밋으로 규칙을 시험하세요.
2. **정상 코드에서 울지 않습니다.** 저장소 전체에 `npx mangbo review --base=<첫 커밋>`을 돌려 경보를 직접 열어 보세요. 대부분이 오탐이라면 `safe` 신호를 더 만들거나 지점을 좁히세요.
3. **스타일이 아니라 실패를 묻습니다.** "이렇게 쓰는 게 더 낫다"는 망보의 일이 아닙니다.
