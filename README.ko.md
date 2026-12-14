<p align="center">
  <img src="assets/mangbo.jpg" alt="망보: 야간투시경 헬멧을 쓰고 쌍안경을 든 미어캣 보초" width="240" />
</p>

<h1 align="center">망보 Mangbo</h1>

<p align="center"><a href="README.md">English</a> · <strong>한국어</strong></p>

<p align="center">
  <strong>내 맥 안에서만 도는, 오탐이 가장 적은 코드리뷰 보초.</strong><br />
  <sub><em>Mangbo</em> — Korean for "keeping watch". A local-only, low-false-positive code reviewer for TypeScript &amp; React.</sub>
</p>

<p align="center">
  <a href="docs/ko/guide/getting-started.md">시작하기</a> ·
  <a href="docs/ko/guide/commands.md">명령어</a> ·
  <a href="docs/ko/guide/alarms.md">경보</a> ·
  <a href="docs/ko/guide/burrow-map.md">흐름 점검</a> ·
  <a href="docs/ko/guide/how-it-works.md">동작 방식</a> ·
  <a href="docs/ko/ACCURACY.md">정확도</a>
</p>

---

미어캣 무리의 보초는 **진짜 천적이 나타났을 때만** 웁니다. 망보도 그렇습니다.
스타일 지적도, 취향 코멘트도 없습니다. 배포하면 실제로 터지는 문제만 경보합니다.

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

## 특징

- **🔒 로컬 전용** — 로컬 LLM([Ollama](https://ollama.com))만 사용합니다. 코드가 머신 밖으로 나가지 않고, API 비용이 들지 않습니다.
- **🎯 저오탐 우선** — 의심 지점은 결정론으로 고르고, 구조로 확정할 수 있으면 모델에 묻지 않습니다. 모델에 물을 때는 좁은 질문 하나를 세 번 물어 만장일치일 때만 경보합니다.
- **🕳️ 흐름 점검** — 한 파일을 고쳐서 **diff 밖의 다른 곳이 깨지는** 흐름을 찾습니다. 타입, 페이지 링크, 이벤트·Context 짝, Next.js 서버·클라이언트 경계와 라우트 파라미터를 변경 전후로 비교합니다.
- **⚛️ 프론트엔드 우선** — TypeScript · JavaScript · React · Next.js.
- **🪶 가벼운 모델** — 기본 모델 `qwen3.5:9b`는 16GB 맥에서 돌아갑니다. 순찰이 끝나면 모델을 바로 내립니다.

## 빠른 시작

필요한 것: **Node.js 20+**, **Git**, **[Ollama](https://ollama.com)**

```sh
ollama pull qwen3.5:9b          # 모델 받기 (한 번만)

cd your-project
npx mangbo init                 # 연결 확인 + git push 전 순찰 훅 설치
git push                        # 이제 push할 때마다 망보가 순찰합니다
```

크리티컬 경보가 있으면 push가 멈춥니다. 경미한 경보는 보여 주기만 합니다.
급할 때는 `MANGBO_SKIP=1 git push`로 한 번 건너뛸 수 있습니다.

## 무엇을 잡나

| 경보 | 무엇 | 예 |
|---|---|---|
| 🦅 하늘 경보 | 보안 | 믿을 수 없는 값이 `dangerouslySetInnerHTML`·`innerHTML`로 들어감 |
| 🐍 땅 경보 | 런타임 크래시 | 실패할 수 있는 Promise의 reject를 아무도 받지 않음 |
| 🦂 잠복 경보 | 언젠가 반드시 터지는 문제 | `useEffect`에서 등록한 리스너·구독·타이머를 정리하지 않음 |
| 🐍 흐름 점검 | 이번 변경이 끊은 연결 | 타입을 바꿔 다른 파일이 깨짐 · 지운 페이지를 링크가 가리킴 · 보내는 곳이 사라진 이벤트 |

자세한 규칙과 예시는 [경보](docs/ko/guide/alarms.md)와 [흐름 점검](docs/ko/guide/burrow-map.md)에 있습니다.

## 얼마나 정확한가

망보는 직접 만든 예제가 아니라 **실제 코드**로 잽니다.

| 검증 | 결과 |
|---|---|
| 실제 머지된 PR 24개 재현 (개인 Next.js 프로젝트 2개) | 경보 2개, **둘 다 진짜 버그**, 오탐 0 |
| 흐름 점검 — 같은 PR 24개 | **오탐 0** |
| 보지 않은 오픈소스 스캔 (excalidraw 557파일) | 의심 지점 54개 중 47개를 모델 없이 정리, 경보 6개 |

측정 방법과 한계는 [정확도](docs/ko/ACCURACY.md)에, 모든 결과와 실패한 시도는 [측정 기록](docs/M0-RESULTS.md)에 남겨 둡니다.

## 명령어

```sh
mangbo init                # 확인 + push 전 훅 설치 (--uninstall로 제거)
mangbo review              # 지금 브랜치를 main과 비교해 순찰
mangbo pr 42               # GitHub PR #42 순찰 (--post: PR 코멘트로 게시)
```

전체 옵션은 [명령어](docs/ko/guide/commands.md), 설정 파일은 [설정](docs/ko/guide/configuration.md)을 보세요.
팀에서 반복되는 버그는 [규칙 플러그인](docs/ko/guide/writing-rules.md)으로 직접 추가할 수 있습니다.

## 상태

**v0.2** — [npm](https://www.npmjs.com/package/mangbo)에 배포되었습니다. 로컬 순찰, push 전 훅, PR 코멘트, 규칙 플러그인, 흐름 점검까지 동작합니다. 다음 계획은 [로드맵](docs/PLAN.md)에 있습니다.

## 기여

이슈와 PR을 환영합니다. 새 규칙을 제안할 때는 **그 규칙이 잡는 실제 버그 커밋**과 **오탐이 나지 않아야 할 실제 코드**를 함께 올려 주세요. 망보는 놓치는 것보다 틀리게 우는 것을 더 부끄러워합니다.

```sh
npm install
npm test
```

## 라이선스

[MIT](LICENSE) · 캐릭터 소개는 [CHARACTER.md](docs/CHARACTER.md)
