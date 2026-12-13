# 망보 기획 (v2, 2026-12-13)

## 정체성
- 코멘트는 적게, 크리티컬한 것만. 로컬 LLM 전용 셀프호스팅 리뷰어.
- 크리티컬이 없으면 한 줄로 끝낸다. 스타일·nit 등급은 존재하지 않는다.
- 1차 지원: TS, JS, JSX/TSX(React), Next.js. 언어는 `languages/<lang>` 플러그인으로 확장.

## 파이프라인
1. **후보 생성 (결정론)**: tsc/eslint 신규 진단, tree-sitter·ast-grep 크리티컬 룰, 시그니처 변경 → 호출부
2. **LLM 스윕**: hunk 단위, 크래시·보안·누수만, 없으면 `[]` 강제
3. **슬라이싱**: 후보마다 근거 코드만 2~6k 토큰
4. **판정**: 좁은 질문 + N회 샘플링 투표 (경보별 만장일치/다수결)
5. **근거 대조 (결정론)**: 인용한 줄·심볼이 실제 코드에 존재하는지 확인, 없으면 폐기
6. **랭킹 · 상한 컷**: 기본 5건

출력은 문법 제약(GBNF / JSON 스키마)으로 강제한다.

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
- 1순위 지표: 클린 PR당 오탐 수 < 0.1

## 로드맵
| 단계 | 범위 | 완료 기준 |
|---|---|---|
| M0 | 런타임 설치, 모델 2~3개로 판정 실험, 룰 3개 | 작은 모델 판정 신뢰도 go/no-go |
| M1 | 파이프라인 전체, 룰 15개, 투표, 근거 대조, `mangbo review` | 클린 PR 오탐 < 0.2 |
| M2 | 페르소나, `mangbo pr --post`, bench | 매 PR 실사용 |
| M3 | 룰 팩 플러그인 API, 문서, 수치 공개 | 오픈소스 v0.1 |
| M4 | 재현 테스트 검증, Vue/Svelte, self-hosted Action | — |
