# 망보 기획 (v3, 2026-12-13)

## 정체성
- 코멘트는 적게, 크리티컬한 것만. 로컬 LLM 전용 셀프호스팅 리뷰어.
- 크리티컬이 없으면 한 줄로 끝낸다. 스타일·nit 등급은 존재하지 않는다.
- 1차 지원: TS, JS, JSX/TSX(React), Next.js(App Router). 언어는 `languages/<lang>` 플러그인으로 확장.
- v1 제외: Vue, Svelte, Angular, React Native, CSS·HTML, Node 백엔드 전용 패턴. 확장 후보: Vue·Svelte, Phaser(씬 종료 시 이벤트·타이머 정리).

## 사용 대상
- **1차: 만든 사람 본인.** 혼자 Next 사이드 프로젝트 여러 개를 운영하며 리뷰해 줄 동료가 없는 개발자. 맥북에서 push 전에 돌린다.
- **2차: 오픈소스 사용자.** React·Next를 쓰는 개인 개발자·소규모 팀 중
  - 코드를 외부 AI 서비스로 보낼 수 없는 사람 (보안 정책, 고객사 코드, 비공개 프로젝트)
  - 구독료 없이 쓰고 싶은 사람
  - Apple Silicon 맥(16GB 이상) 또는 GPU가 있는 PC 사용자
- **의도적으로 제외: 조직 단위 클라우드 CI.** 로컬 LLM을 클라우드 러너에서 돌리기 어렵고, 그 시장은 SaaS의 영역이다.
- 포지션: **개발자 개인의 맥에서 push 전에 지켜 주는 보초.**

## 파이프라인
1. **후보 생성 (결정론)**: tsc/eslint 신규 진단, tree-sitter·ast-grep 크리티컬 룰, 시그니처 변경 → 호출부
2. **LLM 스윕**: hunk 단위, 크래시·보안·누수만, 없으면 `[]` 강제
3. **슬라이싱**: 후보마다 근거 코드만 2~6k 토큰
4. **판정**: 좁은 질문 + N회 샘플링 투표 (경보별 만장일치/다수결)
5. **근거 대조 (결정론)**: 인용한 줄·심볼이 실제 코드에 존재하는지 확인, 없으면 폐기
6. **랭킹 · 상한 컷**: 기본 5건

출력은 문법 제약(GBNF / JSON 스키마)으로 강제한다.

## 굴 지도 (Burrow Map): 흐름 추적
다른 곳에서 고친 코드 때문에 A → B → C 실행 흐름이 끊긴 것을 잡는다. 피해 지점이 이번 diff에 없는 파일이어도 경보한다.

### 잡는 유형
| 유형 | 예시 |
|---|---|
| 계약 변경 | `getUser()`가 throw 대신 `null`을 반환하게 됐는데 호출부는 null 체크가 없음 |
| 문자열 연결 끊김 | 라우트를 옮겼는데 `router.push("/옛 경로")`가 남음. API 경로, 쿼리 키, 이벤트 이름, storage 키도 해당 |
| 단계 건너뜀 | early return이 추가되어 다음 단계(C)가 더는 호출되지 않음 |
| 암묵적 의존 깨짐 | Provider 제거로 `useContext`가 기본값을 받음, middleware matcher 변경으로 인증 단계가 빠짐 |
| 의미 변경 | 단위(ms → s), 정렬 순서, 기본값 변경 |

### 동작
1. **변경 심볼 추출**: diff → 함수·타입·상수·라우트 파일·문자열 키
2. **계약 변화 계산 (결정론)**: 시그니처, 반환 경로(null 반환 추가, throw 제거, async 여부), 기본값, export 상수, props 타입, 라우트 경로의 전후 비교
3. **연결 탐색 (결정론, 기본 깊이 2~3)**
   - 코드 연결: 호출부, import, 타입 참조 (TS LanguageService)
   - 문자열 연결: 경로 ↔ `app/` 라우트, `fetch('/api/x')` ↔ API 라우트, 쿼리 키, 이벤트 이름, storage 키
   - 트리 연결: Provider ↔ `useContext`, middleware matcher ↔ 라우트
4. **공짜 신호 우선**: 프로젝트 전체 tsc에서 diff 밖 파일에 새로 생긴 에러는 LLM 없이 흐름 끊김으로 확정
5. **판정 (LLM, 연결 하나당 질문 하나)**: [바뀌기 전 B] + [바뀐 후 B] + [A의 코드 조각] → "A가 B의 예전 동작에 의존해 이제 잘못 동작하는가?" 기존 판정기(투표·근거 대조)를 재사용
6. **경보**: 원인 지점과 피해 지점을 체인으로 함께 표시

```
🐍 땅 경보 — 굴 통로 끊김

  CheckoutButton.handleClick ──▶ saveOrder() ──✖──▶ router.push("/checkout/done")
     checkout.tsx:12               api/order.ts:30         app/checkout/done 이(가) 사라짐

  원인: app/checkout/done/page.tsx → app/order/complete/page.tsx 로 이동 (이번 PR)
  영향: 결제 성공 후 404 페이지로 이동
```

### 중요 흐름 지정 (선택)
```yaml
# .mangbo/flows.yaml
flows:
  - name: 결제
    steps: [CheckoutButton.handleClick, saveOrder, clearCart, { route: /order/complete }]
```
PR이 지정된 흐름의 한 단계라도 건드리면 그 흐름 전체를 더 엄격하게 검사한다(투표 수·탐색 깊이 증가).

### 한계
- 레포 밖(별도 백엔드 API 응답 형식 등)은 추적하지 못한다.
- 동적 import, 변수로 조합한 경로 같은 런타임 연결은 놓칠 수 있다.
- 연결이 많으면 계약 변화가 큰 순서로 상한(기본 20쌍)까지만 판정하고, 나머지는 "확인하지 못한 연결 N개"로 표시한다.

## 경보
- 🦅 sky: 보안 · 데이터 유출
- 🐍 ground: 런타임 크래시 · 데이터 손상
- 🦂 latent: 레이스 · 누수 · stale closure · hydration 불일치

## v1 룰 (탐지 쿼리 + 판정 질문 쌍)
- 🦅 외부 입력 → `dangerouslySetInnerHTML`/`innerHTML`/`v-html`
- 🦅 시크릿의 클라이언트 노출 (`NEXT_PUBLIC_*`, client 컴포넌트의 서버 env)
- 🦅 오픈 리다이렉트
- 🦅 `eval`/`new Function`, origin 미검증 `postMessage`
- 🐍 optional 값 접근
- 🐍 처리되지 않은 Promise
- 🐍 state 직접 변경
- 🐍 서버/클라이언트 경계 위반
- 🐍 렌더 중 setState / 무한 effect
- 🐍 시그니처 변경 후 호출부 미수정
- 🦂 effect 정리 누락
- 🦂 fetch 레이스 (abort 없음)
- 🦂 stale closure
- 🦂 index key + 재정렬·삭제
- 🦂 hydration 불일치

## 런타임
- 모델(Qwen 등)과 런타임(Ollama / MLX-LM / llama.cpp / LM Studio)은 별개. OpenAI 호환 API 어댑터 하나로 모두 지원.
- 개발 머신: M2 Pro 16GB → 7~14B Q4, 컨텍스트 ~16k, 동시 추론 1개.
- 모델·런타임 선정은 `mangbo bench`(eval 셋)로 결정한다.

## 페르소나
- 경보 체계 (🦅 🐍 🦂)
- 보초 일지: 요약 상단 3줄
- 무경보 연속 기록
- `persona: off`로 끌 수 있음

## Eval
- 프론트 시드 버그 셋 (오픈소스 버그 수정 커밋 역적용, 룰당 5건 이상)
- 클린 PR 셋 (개인 프로젝트 실제 PR)
- 흐름 케이스: 파일 X 수정 → 파일 Y가 깨지는 여러 파일짜리 케이스
- 샘플링으로 결과가 흔들리므로 비교는 항상 여러 회차 평균으로 한다 (`--runs`)
- 1순위 지표: 클린 PR당 오탐 수 < 0.1

## 로드맵
| 단계 | 범위 | 완료 기준 |
|---|---|---|
| M0 | 런타임 설치, 모델 2~3개로 판정 실험, 룰 3개 | 작은 모델 판정 신뢰도 go/no-go |
| M1 | 파이프라인 전체, 룰 15개, 투표, 근거 대조, `mangbo review`. 굴 지도: 전체 tsc로 diff 밖 새 에러 + 직접 호출부(깊이 1) 계약 변화 판정 | 클린 PR 오탐 < 0.2 |
| M2 | 페르소나, `mangbo pr --post`, bench. 굴 지도: 문자열 연결, Next 전용 연결(Provider·middleware), 체인 경보 출력 | 매 PR 실사용 |
| M3 | 룰 팩 플러그인 API, 문서, 수치 공개. 굴 지도: `flows.yaml`, 깊이 2~3 연쇄 추적 | 오픈소스 v0.1 |
| M4 | 재현 테스트 검증, Playwright 흐름 실행 검증, Vue/Svelte, self-hosted Action | — |
