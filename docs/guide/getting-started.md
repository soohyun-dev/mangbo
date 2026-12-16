# Getting started

<sub>**English** · [한국어](../ko/guide/getting-started.md)</sub>

This page takes you from install to your first patrol. It takes about five minutes.

## Requirements

| | Version | Check |
|---|---|---|
| Node.js | 20 or later (22.18 or later when running from source) | `node -v` |
| Git | any recent version | `git --version` |
| Ollama | 0.22 or later | `ollama -v` |
| Memory | 16 GB recommended | the default model uses about 8 GB while running |

Mangbo reviews TypeScript and JavaScript projects. The Burrow Map's type and pair checks need a project with a `tsconfig.json`.

## 1. Set up Ollama and the model

Install Ollama from [ollama.com](https://ollama.com), open the app, then pull the default model:

```sh
ollama pull qwen3.5:9b
```

To use a different model, see [Configuration › model](configuration.md#model).

## 2. Install in your repository

Run this at the root of the repository you want to patrol:

```sh
npx mangbo init
```

```
✅ Ollama connected, model qwen3.5:9b ready
✅ Installed the pre-push patrol hook: .git/hooks/pre-push
   Only lines changed since origin/main are checked. Skip once: MANGBO_SKIP=1 git push
```

`init` does two things:

1. Checks that Ollama responds and the model is installed.
2. Installs a pre-push hook so Mangbo patrols right before every `git push`. If another pre-push hook already exists, or a tool such as husky manages the hooks folder (`core.hooksPath`), Mangbo leaves it alone and prints the one line to add to that hook yourself.

The hook is installed even if the model is not ready yet. Until it is, patrols are skipped and pushes are never blocked.

## 3. Your first patrol

Once the hook is in place, push as usual:

```sh
git push
```

To patrol right now without pushing:

```sh
npx mangbo review
```

When nothing is wrong, the report is short:

```
🌅 Shift started. Patrolled 4 files, 87 changed lines. (6s)

🌙 All quiet on watch. The burrow is safe. (12 quiet patrols in a row)
```

## Reading the report

| Mark | Meaning | Push |
|---|---|---|
| 🦅 🐍 🦂 alarm | Critical. This will actually break in production | blocked |
| 📝 minor | Worth knowing but not urgent (e.g. a failed clipboard copy, a call that tells the user and rethrows) | allowed |
| 📡 | Could not reach Ollama, so the patrol was skipped | allowed |

Every alarm says how it was decided. `structural` means the code structure alone settled it. `3/3 votes` means the model was asked three times and answered the same way every time.

## When you need to skip

If you really are in a hurry, skip a single push:

```sh
MANGBO_SKIP=1 git push
```

If you think an alarm is wrong, please [open an issue](https://github.com/soohyun-dev/mangbo/issues). False alarms are the most important bugs Mangbo can have.

## Language

Mangbo answers in your system language: Korean if `LANG` is Korean, English otherwise. To choose explicitly, add `"language": "en"` (or `"ko"`) to `.mangbo/config.json`, or pass `--lang=en` to any command.

## Running from source

To use the latest development code or to contribute, clone the repository and run it directly. Node.js 22.18+ runs TypeScript natively, so there is no build step.

```sh
git clone https://github.com/soohyun-dev/mangbo.git ~/mangbo
cd ~/mangbo && npm install

cd your-project
node ~/mangbo/packages/cli/src/main.ts init
```

The hook installed by `init` points at the Mangbo you ran. If you ran `npx mangbo init`, the hook calls the same version through `npx mangbo@<version>`, so it keeps working even after the npx cache is cleared.

## Uninstall

```sh
npx mangbo init --uninstall
```

This removes only the hook Mangbo installed. The quiet-patrol streak lives in `.git/mangbo/` and can be deleted.

## Next

- [Commands](commands.md): every command and option
- [Configuration](configuration.md): `.mangbo/config.json`
- [Alarms](alarms.md): what Mangbo catches, and what it deliberately ignores
