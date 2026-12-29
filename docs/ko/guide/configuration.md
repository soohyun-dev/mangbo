# 설정

<sub>[English](../../guide/configuration.md) · **한국어**</sub>

설정 없이도 동작합니다. 바꾸고 싶은 값만 저장소 루트의 `.mangbo/config.json`에 적습니다.

```json
{
  "persona": true,
  "model": "qwen3.5:9b",
  "base": "main",
  "plugins": ["./mangbo/rules.mjs"],
  "disabledRules": []
}
```

우선순위: **명령줄 옵션 > 설정 파일 > 기본값**

| 키 | 타입 | 기본값 | 설명 |
|---|---|---|---|
| [`language`](#language) | `"ko"` \| `"en"` | 시스템 언어 | 보고 언어 |
| [`persona`](#persona) | boolean | `true` | 망보 말투로 보고할지 |
| [`model`](#model) | string | `qwen3.5:9b` | 모델 서버의 모델 이름 |
| [`server`](#server) | string | 이 머신의 Ollama | 모델 서버: Ollama, 또는 OpenAI 호환 서버(`…/v1`) |
| [`base`](#base) | string | `main` | `mangbo review`의 비교 기준 |
| [`plugins`](#plugins) | string[] | `[]` | 불러올 규칙 플러그인 |
| [`disabledRules`](#disabledrules) | string[] | `[]` | 끌 기본 규칙 id |
| [`review`](review.md#켜고-끄기) | object | `{ "pr": true, "local": false, "comments": false, "maxComments": 10 }` | 요약과 리뷰 의견 |
| [`ignore`](#ignore) | string[] | `[]` | 순찰하지 않을 경로 (생성 코드, 가져온 파일) |
| [`flows`](#flows) | object[] | `[]` | 흐름 점검이 지킬 흐름 |

설정 파일은 커밋해서 팀과 공유하는 것을 권장합니다.

## `language`

보고·PR 코멘트·안내 문구의 언어입니다. 없으면 시스템 언어(`LANG`)가 한국어일 때 `ko`, 아니면 `en`입니다. 명령마다 `--lang=en`으로 바꿀 수도 있습니다.

## `persona`

`true`면 보초 일지 형식으로 보고합니다.

```
🌅 교대 완료. 파일 4개, 변경 87줄 순찰. (6초)

🐍 땅 경보 — src/hooks/useDraws.ts:12  (3표 일치)
   데이터 파일을 불러오지 못하면 처리되지 않은 reject가 발생하고 화면이 로딩 상태에 멈춘다.

🚨 경보 1건. 그 외 이상 없음.
```

`false`면 아이콘과 말투 없이 목록만 출력합니다. CI 로그나 다른 도구로 넘길 때 편합니다.

```
파일 4개, 변경 87줄 검사.
[크리티컬] src/hooks/useDraws.ts:12 (unhandled-promise) 데이터 파일을 불러오지 못하면 …
크리티컬 1건.
```

무경보 연속 기록(`무경보 12번째 순찰`)은 push 전 순찰에서만 세고, `persona: true`일 때 보고에 표시됩니다. 같은 커밋을 다시 push하면 한 번만 세고, 크리티컬 경보가 나면 0으로 돌아갑니다. 기록은 `.git/mangbo/streak.json`에 있어 커밋되지 않습니다.

PR 코멘트(`mangbo pr --post`)에서는 결과에 맞는 망보 그림도 맨 위에 붙습니다. 크리티컬 경보면 외치는 망보, 경미한 경보만 있으면 쌍안경으로 살피는 망보, 이상이 없으면 엄지를 든 망보입니다. `false`면 글만 남깁니다.

## `model`

판정과 한국어 설명에 쓸 Ollama 모델입니다. 먼저 `ollama pull <이름>`으로 받아 두세요.

망보의 질문은 JSON 스키마로 답을 받는 짧은 판정이라, 큰 모델이 꼭 낫지는 않습니다. 기본 모델을 고른 근거는 [측정 기록 › 모델 비교](../../M0-RESULTS.md#모델-비교-기본-설정-3회-평균)에 있습니다.

| 모델 | 메모리 | 회차당 오탐 | 재현율 |
|---|---|---|---|
| **qwen3.5:9b** (기본) | 약 8GB | **1.3** | 89% |
| qwen2.5-coder:14b | 약 10GB | 2.7 | 86% |
| qwen3:14b | 약 10GB | 5.7 | 100% |

<sub>규칙 탐지기 없이 모델만으로 판정한 M0 케이스 기준. 탐지기를 켠 실제 동작에서는 오탐이 더 적습니다.</sub>

## `server`

모델이 도는 곳입니다. 기본은 이 머신의 Ollama입니다(Ollama와 같은 `OLLAMA_HOST`를 따릅니다).

```json
{ "server": "http://localhost:1234/v1" }
```

- **`/v1`로 끝나는 주소는 OpenAI 호환 서버**로 봅니다: LM Studio, llama.cpp 서버, vLLM, Ollama의 `/v1`. `/chat/completions`에 JSON 스키마로 묻고, 추론(thinking)은 끄도록 요청합니다. 서버에 키가 필요하면 `MANGBO_API_KEY`를 Bearer 토큰으로 보냅니다.
- 그 밖의 주소는 Ollama입니다(`http://gpu-box:11434`).
- 명령줄 `--server=<주소>`나 `MANGBO_SERVER`로도 정합니다. 순서: `--server`, 이 설정, `MANGBO_SERVER`, `OLLAMA_HOST`.
- `model`은 그 서버가 쓰는 이름입니다(`/v1/models`에 나옵니다).
- 망보는 코드를 이 서버로 보냅니다. 코드가 밖으로 나가지 않으려면 내 머신이나 내 네트워크 안의 서버를 쓰세요.

## `base`

`mangbo review`가 비교할 브랜치나 커밋입니다. 기준과 지금 사이의 공통 조상(merge-base)부터 바뀐 것을 봅니다.

`mangbo init`이 설치한 훅은 설치 시점의 `origin/HEAD`(보통 `origin/main`)를 기준으로 훅 명령에 직접 기록하므로, 이 값보다 우선합니다.

## `plugins`

팀이 직접 만든 규칙을 불러옵니다. 저장소 기준 경로(`"./mangbo/rules.mjs"`)나 저장소에 설치된 패키지 이름을 적습니다. 만드는 방법은 [규칙 만들기](writing-rules.md)에 있습니다.

## `disabledRules`

끌 기본 규칙의 id입니다: `effect-cleanup`, `unhandled-promise`, `html-injection`, `open-redirect`, `swallowed-navigation`, `discarded-debounce`, `near-miss-key`, `inverted-guard`, `missing-interpolation`, `invalid-nesting`. 흐름 점검은 끌 수 없습니다.

```json
{ "disabledRules": ["html-injection"] }
```

## `ignore`

순찰하지 않을 경로입니다. 저장소 루트 기준입니다. 이 파일들의 경보와, 이 파일들에서 깨진 흐름 점검 경보를 모두 뺍니다.

```json
{ "ignore": ["src/generated/", "*.gen.ts", "**/legacy/*.tsx"] }
```

- `*`는 한 폴더 안의 아무 글자, `?`는 한 글자, `**`는 폴더 여러 단계입니다.
- 폴더(`src/generated`, `src/generated/`)를 적으면 그 아래 전부입니다.
- `/`가 없는 패턴(`*.gen.ts`, `generated`)은 `.gitignore`처럼 어느 깊이에서든 맞춥니다.
- 줄 하나나 파일 하나라면 [`mangbo-ignore` 주석](alarms.md#경보-하나만-끄기)을 쓰세요.

## `flows`

흐름 점검이 지킬 흐름입니다. 각 흐름은 `name`과 두 개 이상의 `steps`(`"경로#export 이름"`)를 가집니다. 자세한 내용은 [흐름 점검 › 적어 둔 흐름](burrow-map.md#적어-둔-흐름)에 있습니다.

