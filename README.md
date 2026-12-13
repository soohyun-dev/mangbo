<p align="center">
  <img src="assets/mangbo.jpg" alt="망보: 야간투시경 헬멧을 쓰고 쌍안경을 든 미어캣 보초" width="280" />
</p>

<h1 align="center">Mangbo (망보)</h1>

<p align="center">
  <em>Mangbo</em> — Korean for "keeping watch".<br />
  내 맥 안에서만 도는, 오탐이 가장 적은 코드리뷰 보초.
</p>

미어캣 무리의 보초는 **진짜 천적이 나타났을 때만** 웁니다.
망보도 그렇습니다. 스타일 지적도, 취향 코멘트도 없습니다. 크리티컬한 오류만 경보합니다.

- **로컬 전용**: 로컬 LLM(Qwen 등)만 사용합니다. 외부 API 호출 없음, 비용 0, 코드 유출 0.
- **저오탐 우선**: 결정론 탐지 → 좁은 질문 판정 → 투표 → 근거 대조를 통과한 지적만 게시합니다.
- **프론트 우선**: TypeScript / JavaScript / React / Next.js. 언어는 플러그인으로 확장합니다.

## 경보 체계

| 경보 | 의미 |
|---|---|
| 🦅 하늘 경보 | 보안 · 데이터 유출 |
| 🐍 땅 경보 | 런타임 크래시 · 데이터 손상 |
| 🦂 잠복 경보 | 레이스 · 누수 · stale closure 등 언젠가 반드시 터지는 문제 |

문제가 없으면 한 줄로 끝납니다.

```
🌙 망보 근무 이상 무. (무경보 12번째 PR)
```

캐릭터 소개는 [docs/CHARACTER.md](docs/CHARACTER.md).

## 상태

M0 — 로컬 모델 판정 능력 검증 단계. 기획은 [docs/PLAN.md](docs/PLAN.md).

## 라이선스

[MIT](LICENSE)
