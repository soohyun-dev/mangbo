# 시작하기

<sub>[English](../../guide/getting-started.md) · **한국어**</sub>

이 문서는 망보를 설치하고 첫 순찰을 돌리는 데까지 안내합니다. 5분이면 충분합니다.

## 요구 사항

| | 버전 | 확인 |
|---|---|---|
| Node.js | 20 이상 (소스에서 실행하면 22.18 이상) | `node -v` |
| Git | 아무 최신 버전 | `git --version` |
| Ollama | 0.22 이상 | `ollama -v` |
| 메모리 | 16GB 권장 | 기본 모델이 실행 중 약 8GB를 씁니다 |

망보는 TypeScript·JavaScript 프로젝트를 봅니다. 흐름 점검의 타입 검사와 짝 검사는 `tsconfig.json`이 있는 프로젝트에서 동작합니다.

## 1. Ollama와 모델 준비

[ollama.com](https://ollama.com)에서 Ollama를 설치하고 앱을 실행한 뒤, 기본 모델을 받습니다.

```sh
ollama pull qwen3.5:9b
```

다른 모델을 쓰려면 [설정 › model](configuration.md#model)을 보세요.

## 2. 저장소에 설치

순찰할 저장소의 루트에서 실행합니다.

```sh
npx mangbo init
```

```
✅ Ollama 연결, 모델 qwen3.5:9b 준비됨
✅ push 전 순찰 훅 설치: .git/hooks/pre-push
   기준 브랜치 origin/main에서 바뀐 줄만 본다. 한 번 건너뛰기: MANGBO_SKIP=1 git push
```

`init`은 두 가지를 합니다.

1. Ollama가 응답하는지, 모델이 받아져 있는지 확인합니다.
2. `git push` 직전에 망보가 순찰하도록 pre-push 훅을 설치합니다. 이미 다른 pre-push 훅이 있거나 husky처럼 다른 도구가 훅 폴더(`core.hooksPath`)를 관리하면 덮어쓰지 않고, 그 훅에 직접 넣을 명령 한 줄을 알려 줍니다.

모델이 아직 없어도 훅은 설치됩니다. 모델이 준비되기 전까지는 순찰을 건너뛰고 push를 막지 않습니다.

## 3. 첫 순찰

훅이 설치되면 평소처럼 push하면 됩니다.

```sh
git push
```

훅 없이 지금 바로 보고 싶다면:

```sh
npx mangbo review
```

문제가 없으면 한 줄로 끝납니다.

```
🌅 교대 완료. 파일 4개, 변경 87줄 순찰. (6초)

🌙 망보 근무 이상 무. 굴은 안전하다. (무경보 12번째 순찰)
```

## 결과 읽기

| 표시 | 의미 | push |
|---|---|---|
| 🦅 🐍 🦂 경보 | 크리티컬. 배포하면 실제로 터집니다 | 막음 |
| 📝 경미 | 알아 두면 좋지만 급하지 않은 곳 (예: 클립보드 복사 실패, 실패를 알리고 다시 던지는 호출) | 통과 |
| 📡 | Ollama에 연결하지 못해 순찰을 건너뜀 | 통과 |

경보마다 판정 근거가 붙습니다. `구조 확인`은 코드 구조만으로 확정한 것이고, `3표 일치`는 모델에게 세 번 물어 모두 같은 답이 나온 것입니다.

## 경보를 건너뛰어야 할 때

정말 급하다면 이번 push만 건너뛸 수 있습니다.

```sh
MANGBO_SKIP=1 git push
```

경보가 틀렸다고 생각되면 [이슈](https://github.com/soohyun-dev/mangbo/issues)로 알려 주세요. 오탐은 망보에게 가장 중요한 버그입니다.

## 소스에서 실행

개발 중인 최신 코드를 쓰거나 망보에 기여하려면 저장소를 받아서 실행합니다. Node.js 22.18 이상은 TypeScript를 바로 실행하므로 빌드가 필요 없습니다.

```sh
git clone https://github.com/soohyun-dev/mangbo.git ~/mangbo
cd ~/mangbo && npm install

cd your-project
node ~/mangbo/packages/cli/src/main.ts init
```

`init`이 설치하는 훅은 지금 실행한 망보 경로를 그대로 가리킵니다. `npx mangbo init`으로 설치했다면 훅은 같은 버전을 `npx mangbo@<버전>`으로 부릅니다(npx 캐시가 지워져도 동작).

## 제거

```sh
npx mangbo init --uninstall
```

망보가 설치한 훅만 지웁니다. 무경보 기록은 `.git/mangbo/`에 있으며, 지워도 됩니다.

## 다음

- [명령어](commands.md): 모든 명령과 옵션
- [설정](configuration.md): `.mangbo/config.json`
- [경보](alarms.md): 망보가 잡는 것과 잡지 않는 것
