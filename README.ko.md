<p align="center">
  <img src="assets/mangbo-logo.png" alt="망보: 야간투시경 헬멧과 전술 조끼 차림으로 쌍안경을 든 미어캣 보초" width="260" />
</p>

<h1 align="center">망보 Mangbo</h1>

<p align="center">
  <strong>진짜 천적이 나타났을 때만 우는 코드리뷰 보초.</strong><br />
  내 머신 안에서만 돕니다. 틀리게 울지 않습니다. TypeScript · React · Next.js용.
</p>

<p align="center">
  <a href="https://github.com/soohyun-dev/mangbo/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/soohyun-dev/mangbo/ci.yml?branch=main&style=flat&colorA=000000&colorB=000000&label=build" alt="빌드 상태" /></a>
  <a href="https://www.npmjs.com/package/mangbo"><img src="https://img.shields.io/npm/v/mangbo?style=flat&colorA=000000&colorB=000000" alt="npm 버전" /></a>
  <a href="https://www.npmjs.com/package/mangbo"><img src="https://img.shields.io/npm/dm/mangbo?style=flat&colorA=000000&colorB=000000" alt="npm 다운로드" /></a>
  <a href="https://ollama.com"><img src="https://img.shields.io/badge/runs%20on-Ollama-000000?style=flat&colorA=000000" alt="Ollama에서 실행" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/mangbo?style=flat&colorA=000000&colorB=000000" alt="MIT 라이선스" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>한국어</strong>
</p>

<p align="center">
  <a href="docs/ko/guide/getting-started.md">시작하기</a> ·
  <a href="docs/ko/guide/commands.md">명령어</a> ·
  <a href="docs/ko/guide/alarms.md">경보</a> ·
  <a href="docs/ko/guide/burrow-map.md">흐름 점검</a> ·
  <a href="docs/ko/guide/review.md">리뷰</a> ·
  <a href="docs/ko/guide/agents.md">코딩 에이전트</a> ·
  <a href="docs/ko/guide/how-it-works.md">동작 방식</a> ·
  <a href="docs/ko/ACCURACY.md">정확도</a>
</p>

---

미어캣 무리의 보초는 **진짜 천적이 나타났을 때만** 웁니다. 망보도 그렇습니다.
스타일 지적도, 취향 코멘트도 없습니다. 배포하면 실제로 터지는 문제만 경보합니다.

```sh
npx mangbo init    # 프로젝트마다 한 번: 연결 확인 + push 전 순찰 훅 설치
git push           # 이제 push할 때마다 망보가 순찰합니다
```

```
$ git push
🌅 교대 완료. 파일 1개, 변경 1줄 순찰. (5초)

🐍 땅 경보 — src/lib/lotto/types.ts  (흐름 점검)
   이번 변경으로 파일 16개, 25곳이 깨진다: Property 'bonus' does not exist on type 'Draw'.
   · src/lib/lotto/validate.ts:41
   · src/lib/lotto/validate.ts:52
   · src/lib/lotto/data.ts:5
   · src/lib/lotto/stats.ts:24
   · src/lib/lotto/stats.ts:197
   · 외 20곳

🚨 경보 1건. 그 외 이상 없음.
error: failed to push some refs
```

## 왜 망보인가

|  | 린터 | 클라우드 AI 리뷰어 | **망보** |
|---|---|---|---|
| 코드가 가는 곳 | 내 머신 | 외부 서버로 전송 | **내 머신** |
| 비용 | 무료 | 좌석·토큰 과금 | **무료** (로컬 모델) |
| 지적하는 것 | 스타일과 정해진 패턴 | 모델이 눈에 띈 모든 것 | 증명되는 버그는 **경보**(막음) + PR **요약**, 리뷰 의견은 실험 중 |
| diff 밖이 깨진 것 | — | 경우에 따라 | **흐름 점검**: 타입·링크·이벤트·서버/클라이언트 경계 |
| 판정 방식 | 고정 규칙 | 큰 모델 | 구조로 먼저, 그다음 작은 모델 **3표 만장일치** |

## 특징

- **🔒 로컬 전용.** 로컬 LLM([Ollama](https://ollama.com))만 씁니다. 코드가 머신 밖으로 나가지 않고, API 비용이 들지 않습니다.
- **🎯 틀리게 울지 않도록 설계.** 의심 지점은 결정론으로 고릅니다. 구조로 정해지면 모델에 묻지 않습니다. 물을 때는 좁은 질문 하나를 세 번 묻고, 셋이 같을 때만 경보합니다.
- **🕳️ 흐름 점검.** 이번 변경이 **diff 밖에서** 깨뜨린 것을 찾습니다. 타입, 페이지 링크, 이벤트·Context 짝, Next.js 서버·클라이언트 경계, 라우트 파라미터, middleware matcher 범위, 직접 선언한 흐름까지 봅니다.
- **📝 크리티컬과 경미.** 크리티컬 경보는 push를 막습니다. 경미한 경보는 접어서 보여 주기만 합니다.
- **💬 언어를 가리지 않는 리뷰.** PR 요약, 바뀐 파일마다 한 줄 설명, 켜서 쓰는 실험 기능으로 바뀐 줄에 대한 리뷰 의견(버그·보안·성능·유지보수)을 답니다. 의견은 달기 전에 한 번 더 확인하고, 작은 수정은 한 번에 적용하는 GitHub 제안으로 답니다. 어떤 언어든 됩니다. [리뷰](docs/ko/guide/review.md) 참고.
- **🤖 PR 코멘트.** `mangbo pr 42 --post`로 PR에 보고를 남기고, 커밋을 올릴 때마다 그 코멘트를 갱신합니다.
- **🧩 규칙 플러그인.** 팀에서 자꾸 되풀이되는 버그를 규칙으로 만들 수 있습니다.
- **🪶 가벼운 모델.** 기본 모델 `qwen3.5:9b`는 도는 동안 약 8GB를 쓰고 16GB 맥에서 돕니다. 순찰이 끝나면 바로 내립니다. `--no-model`이면 구조로 판단하는 점검은 모델 없이 돕니다.

## 빠른 시작

필요한 것: **Node.js 20+**, **Git**, **[Ollama](https://ollama.com)**

```sh
ollama pull qwen3.5:9b     # 모델 받기 (한 번만)

cd your-project
npx mangbo init            # 연결 확인 + push 전 훅 설치
git push                   # 순찰
```

급할 때는 `MANGBO_SKIP=1 git push`로 한 번 건너뛸 수 있습니다.
망보는 시스템 언어(한국어·영어)로 답합니다. `--lang=ko`나 `.mangbo/config.json`의 `"language": "ko"`로 정할 수 있습니다.

## 무엇을 잡나

| 경보 | 규칙 | 예 |
|---|---|---|
| 🦅 하늘 | [`html-injection`](docs/ko/guide/alarms.md#html-injection) | URL 값이 `dangerouslySetInnerHTML`·`innerHTML`로 들어감 |
| 🦅 하늘 | [`open-redirect`](docs/ko/guide/alarms.md#open-redirect) | 검사 없는 `redirect(searchParams.get("next"))` |
| 🐍 땅 | [`unhandled-promise`](docs/ko/guide/alarms.md#unhandled-promise) | 실패할 수 있는 요청을 아무도 처리하지 않아 화면이 로딩에 멈춤 |
| 🐍 땅 | [`swallowed-navigation`](docs/ko/guide/alarms.md#swallowed-navigation) | `try` 안의 `redirect()`를 `catch`가 삼켜 페이지가 이동하지 않음 |
| 🐍 땅 | [`discarded-debounce`](docs/ko/guide/alarms.md#discarded-debounce) | `debounce()`한 함수를 만들고 버려 감싼 코드가 돌지 않음 |
| 🐍 땅 | [`near-miss-key`](docs/ko/guide/alarms.md#near-miss-key) | 객체에 정의한 키와 한 글자 다른 키로 찾음(`'artifact-model'` 대신 `'artifacts-model'`) |
| 🐍 땅 | [`inverted-guard`](docs/ko/guide/alarms.md#inverted-guard) | 잘못된 값 검사를 거꾸로 부정함(`if (!isInvalidDate(date)) return null`) |
| 🐍 땅 (경미) | [`invalid-nesting`](docs/ko/guide/alarms.md#invalid-nesting) | 브라우저가 고쳐 읽는 HTML, 하이드레이션 오류(`<p>`나 shadcn `<DialogDescription>` 안의 `<div>`) |
| 🐍 땅 | [`missing-interpolation`](docs/ko/guide/alarms.md#missing-interpolation) | 값 대신 변수 이름이 글자로 남음(따옴표 속 `fetch('${API_URL}/login')`) |
| 🦂 잠복 | [`effect-cleanup`](docs/ko/guide/alarms.md#effect-cleanup) | `useEffect`에서 등록한 리스너·구독·인터벌을 해제하지 않음 |
| 🐍 땅 | [흐름 점검](docs/ko/guide/burrow-map.md) | 필드 이름을 바꿔 다른 파일 16개가 깨짐 · 지운 페이지를 링크가 가리킴 · 서버 컴포넌트가 클라이언트 컴포넌트에 함수를 넘김 |

규칙마다 경보하지 않는 경우까지 [경보](docs/ko/guide/alarms.md)에 정리해 두었습니다.

## PR마다 자동 리뷰

```sh
npx mangbo init --github --hosted   # 준비 없이: GitHub 기본 러너, 모델 없이
npx mangbo init --github            # 전체 리뷰: Ollama가 있는 내 머신을 러너로
```

**`--hosted`**는 GitHub 기본 러너에서 모델 없이 돕니다. 파일을 커밋하면 끝입니다. PR마다 흐름 점검과 구조로 확정하는 점검을 모두 하고, 모델이 필요한 지점은 "확인하지 못함"으로 남깁니다.

모델까지 쓰는 전체 리뷰는 Ollama가 있는 머신에서 돕니다. 그 머신을 `mangbo` 라벨의 [self-hosted GitHub Actions 러너](https://docs.github.com/actions/hosting-your-own-runners)로 등록하면 됩니다. 만들어지는 워크플로는 이렇습니다.

```yaml
# .github/workflows/mangbo.yml
name: mangbo
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    if: github.event.pull_request.draft == false
    runs-on: [self-hosted, mangbo]
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - run: npm ci --ignore-scripts      # 리뷰에 쓸 타입
      - run: npx --yes mangbo@latest pr ${{ github.event.pull_request.number }} --post --lang=ko
        env:
          GH_TOKEN: ${{ github.token }}
```

PR마다 보고 코멘트 하나가 달리고 커밋을 올릴 때마다 갱신됩니다. 크리티컬 경보는 바뀐 줄에도 바로 달립니다. 체크는 크리티컬 경보가 있을 때만 실패합니다.
코멘트 맨 위의 망보 표정만 봐도 결과를 알 수 있습니다.

<table>
  <tr>
    <td align="center"><img src="assets/states/alert.png" alt="경보를 외치는 망보" width="140" /></td>
    <td align="center"><img src="assets/states/warning.png" alt="쌍안경으로 살피는 망보" width="140" /></td>
    <td align="center"><img src="assets/states/safe.png" alt="엄지를 든 망보" width="140" /></td>
  </tr>
  <tr>
    <td align="center">🚨 <strong>경보</strong><br /><sub>크리티컬 경보, 체크 실패</sub></td>
    <td align="center">📝 <strong>미세경고</strong><br /><sub>경미한 경보만, 막지 않음</sub></td>
    <td align="center">🌙 <strong>안전</strong><br /><sub>경보 없음</sub></td>
  </tr>
</table>

사진 없이 담백한 보고를 원하면 설정 파일에 `"persona": false`를 넣으세요.

## 코딩 에이전트에서 쓰기

```sh
npx mangbo init --agent
```

Claude Code Stop 훅과 [스킬](docs/ko/guide/agents.md)을 넣습니다. 에이전트가 끝내려 할 때 망보가 바뀐 코드를 새 파일까지 순찰하고, 막는 경보가 있으면 에이전트를 돌려보내 고치게 합니다. Codex, Cursor 등 다른 에이전트는 스킬 파일을 따르면 되고, `mangbo review --json --untracked`는 어느 스크립트에든 경보마다 파일, 줄, 규칙, 심각도, 코드 구조로 정했는지 모델이 정했는지를 담은 JSON 하나를 줍니다.

## 얼마나 정확한가

망보는 통과하도록 만든 예제가 아니라 **실제 코드**로 잽니다. 아래 경보는 모두 직접 열어 분류했습니다.

| 검증 | 결과 |
|---|---|
| 개인 Next.js 프로젝트 2개의 머지된 PR 24개 | 경보 2개, **둘 다 진짜 버그**, 오탐 0 |
| 오픈소스 저장소 15개의 머지된 PR 750개 | 있는 그대로 잰 뒤 오탐 원인을 고치고, 망보가 본 적 없는 저장소에서 다시 확인 |
| 앱 11개, PR 550개의 흐름 점검 | 처음 오탐 8건, 고친 뒤 **0건** |
| `near-miss-key`, `inverted-guard`를 저장소 20개의 현재 코드(파일 약 37,000개)에 | 오탐 **0건**, 각 규칙의 근거가 된 실제 버그 수정은 잡음 |
| 실제 버그 수정 7건의 직전 코드 (재현율) | **7건 중 3건** 잡음. 놓친 4건 중 2건은 설치된 타입이 필요하고, 2건은 일부러 둠 |

전체 수치, 측정 방법과 한계는 [정확도](docs/ko/ACCURACY.md)에, 실패한 시도까지 모든 측정은 [측정 기록](docs/M0-RESULTS.md)에 남겨 둡니다.

## 명령어

```sh
mangbo init         # 확인 + push 전 훅 설치 (--uninstall로 제거)
mangbo review       # 지금 브랜치를 main과 비교해 순찰
mangbo pr 42        # GitHub PR #42 순찰 (--post: PR 코멘트로 게시)
```

전체 옵션은 [명령어](docs/ko/guide/commands.md)에 있습니다. 모델, 비교 기준 브랜치, 끌 규칙 같은 설정은 [`.mangbo/config.json`](docs/ko/guide/configuration.md)에 둡니다.

## 자주 묻는 질문

<details>
<summary><strong>코드가 밖으로 나가나요?</strong></summary>

아니요. 모델은 내 머신의 Ollama에서 돕니다. 밖으로 나가는 것은 보고서뿐이고, 그것도 `--post`로 PR 코멘트를 요청했을 때만입니다.
</details>

<details>
<summary><strong>규칙이 왜 이렇게 적나요?</strong></summary>

자주 틀리는 리뷰어는 무시당합니다. 망보는 그 버그를 만든 실제 커밋과, 규칙이 조용해야 할 실제 코드를 보여 줄 수 있을 때만 규칙을 더합니다. 틀리게 우느니 차라리 놓치는 쪽을 택합니다.
</details>

<details>
<summary><strong>경보가 틀렸으면요?</strong></summary>

그 자리에서 끕니다. 줄 끝에 `// mangbo-ignore`, 또는 윗줄에 `// mangbo-ignore unhandled-promise -- 이유`를 씁니다. [경보 하나만 끄기](docs/ko/guide/alarms.md#경보-하나만-끄기)를 보세요. 그 코드와 함께 [이슈](https://github.com/soohyun-dev/mangbo/issues)도 남겨 주세요. 망보가 가장 신경 쓰는 버그가 오탐입니다.
</details>

<details>
<summary><strong>Ollama나 GPU가 없으면요?</strong></summary>

그래도 순찰합니다. 모델이 없으면(`--no-model`, Ollama가 꺼져 있음, 모델을 받지 않음) 구조로 정하는 것은 모두 돕니다: 흐름 점검, `swallowed-navigation`, `discarded-debounce`, `near-miss-key`, `inverted-guard`, `missing-interpolation`, `invalid-nesting`, 탐지기가 판정할 수 있는 지점. 모델 판정이 필요한 지점은 짐작하지 않고 "확인하지 못한 지점 N곳"으로 알립니다. 다른 머신의 Ollama는 Ollama와 같은 `OLLAMA_HOST`로 가리킵니다.
</details>

<details>
<summary><strong>다른 모델을 써도 되나요?</strong></summary>

네, Ollama 모델이면 됩니다. `--model=<이름>`이나 설정 파일의 `"model"`로 바꿉니다. LM Studio, llama.cpp 서버, vLLM도 됩니다. [`server`](docs/ko/guide/configuration.md#server)를 그 서버의 OpenAI 호환 `/v1` 주소로 두세요. 큰 모델은 조금 더 잡지만 오탐도 늘어납니다. 비교는 [정확도](docs/ko/ACCURACY.md#모델-비교)에 있습니다.
</details>

<details>
<summary><strong>Vue, Svelte, 백엔드는요?</strong></summary>

아직입니다. TypeScript · React · Next.js부터 시작했습니다. 다음 계획은 [로드맵](docs/PLAN.md)에 있습니다.
</details>

## 기여

이슈와 PR을 환영합니다. 새 규칙을 제안할 때는 **그 버그를 만든 실제 커밋**과 **경보하지 않아야 할 실제 코드**를 함께 올려 주세요. 망보는 놓치는 것보다 틀리게 우는 것을 더 부끄러워합니다.

```sh
npm install
npm test
npm run typecheck
```

## 라이선스

[MIT](LICENSE) · 캐릭터 소개는 [CHARACTER.md](docs/CHARACTER.md)
