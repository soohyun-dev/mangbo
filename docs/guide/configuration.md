# Configuration

<sub>**English** · [한국어](../ko/guide/configuration.md)</sub>

Mangbo works without any configuration. Put only what you want to change in `.mangbo/config.json` at the repository root.

```json
{
  "language": "en",
  "persona": true,
  "model": "qwen3.5:9b",
  "base": "main",
  "plugins": ["./mangbo/rules.mjs"],
  "disabledRules": [],
  "flows": []
}
```

Precedence: **command-line options > config file > defaults**

| Key | Type | Default | Description |
|---|---|---|---|
| [`language`](#language) | `"en"` \| `"ko"` | system language | Report language |
| [`persona`](#persona) | boolean | `true` | Report in Mangbo's sentry voice |
| [`model`](#model) | string | `qwen3.5:9b` | Model name on the model server |
| [`server`](#server) | string | local Ollama | Model server: Ollama, or an OpenAI-compatible server (`…/v1`) |
| [`base`](#base) | string | `main` | What `mangbo review` compares against |
| [`plugins`](#plugins) | string[] | `[]` | Rule plugins to load |
| [`disabledRules`](#disabledrules) | string[] | `[]` | Built-in rule ids to turn off |
| [`review`](review.md#turning-it-on-and-off) | object | `{ "pr": true, "local": false, "comments": false, "maxComments": 10 }` | Summary and review comments |
| [`ignore`](#ignore) | string[] | `[]` | Paths not to patrol (generated code, vendored files) |
| [`flows`](#flows) | object[] | `[]` | Flows the Burrow Map should guard |

We recommend committing the file so the whole team shares it.

## `language`

The language of reports, PR comments and messages. Without it, Mangbo uses `ko` when the system language (`LANG`) is Korean and `en` otherwise. Any command can override it with `--lang=en`.

## `persona`

When `true`, Mangbo reports like a sentry on the radio:

```
🌅 Shift started. Patrolled 4 files, 87 changed lines. (6s)

🐍 Ground alarm — src/hooks/useDraws.ts:12  (3/3 votes)
   If loading the data file fails, the rejection is unhandled and the screen stays in its loading state.

🚨 1 alarm. All else quiet.
```

When `false`, it prints a plain list without icons or voice. Handy for CI logs and other tools.

```
Checked 4 files, 87 changed lines.
[critical] src/hooks/useDraws.ts:12 (unhandled-promise) If loading the data file fails, …
1 critical.
```

In PR comments (`mangbo pr --post`), `persona` also puts Mangbo's face for the result at the top: sounding the alarm for a critical alarm, looking through binoculars when only minor ones were found, a thumbs up when all is quiet. With `false` the comment is text only.

The quiet-patrol streak (`12 quiet patrols in a row`) counts only pre-push patrols and is shown when `persona` is `true`. Pushing the same commit again counts once, and a critical alarm resets it to zero. It is stored in `.git/mangbo/streak.json`, so it is never committed.

## `model`

The Ollama model used for verdicts and explanations. Pull it first with `ollama pull <name>`.

Mangbo asks short, schema-constrained questions, so a bigger model is not automatically better. Here is how the default was chosen ([full log](../M0-RESULTS.md#모델-비교-기본-설정-3회-평균), Korean):

| Model | Memory | False positives per run | Recall |
|---|---|---|---|
| **qwen3.5:9b** (default) | ~8 GB | **1.3** | 89% |
| qwen2.5-coder:14b | ~10 GB | 2.7 | 86% |
| qwen3:14b | ~10 GB | 5.7 | 100% |

<sub>Model-only verdicts on the M0 cases, without the structural detectors. With detectors on, as in real use, there are fewer false positives.</sub>

## `server`

Where the model runs. By default, Ollama on this machine (`OLLAMA_HOST` is honored, as by Ollama itself).

```json
{ "server": "http://localhost:1234/v1" }
```

- An address ending in **`/v1`** is treated as an **OpenAI-compatible server**: LM Studio, the llama.cpp server, vLLM, or Ollama's own `/v1`. Mangbo uses `/chat/completions` with a JSON schema and asks the server to skip thinking. `MANGBO_API_KEY` is sent as a Bearer token if your server needs one.
- Anything else is Ollama (`http://gpu-box:11434`).
- Also `--server=<url>` on the command line, or `MANGBO_SERVER`. Order: `--server`, this setting, `MANGBO_SERVER`, `OLLAMA_HOST`.
- `model` is the name your server uses (`/v1/models` lists them).
- Mangbo sends your code to this server. Keep it on your machine or your own network to keep the promise that code doesn't leave.

## `base`

The branch or commit `mangbo review` compares against. Mangbo checks what changed since the merge-base of that base and your working tree.

The hook installed by `mangbo init` writes the base (`origin/HEAD` at install time, usually `origin/main`) into the hook command, so it takes precedence over this value.

## `plugins`

Rules your team wrote. List paths relative to the repository root (`"./mangbo/rules.mjs"`) or names of packages installed in the repository. See [Writing rules](writing-rules.md).

## `disabledRules`

Built-in rule ids to turn off: `effect-cleanup`, `unhandled-promise`, `html-injection`, `open-redirect`, `swallowed-navigation`, `discarded-debounce`, `near-miss-key`, `inverted-guard`, `missing-interpolation`, `invalid-nesting`. The Burrow Map cannot be turned off.

```json
{ "disabledRules": ["html-injection"] }
```

## `ignore`

Paths not to patrol, relative to the repository root. Alarms in these files are dropped, and so are Burrow Map breaks located in them.

```json
{ "ignore": ["src/generated/", "*.gen.ts", "**/legacy/*.tsx"] }
```

- `*` matches within one folder, `?` one character, `**` any number of folders.
- A folder (`src/generated`, `src/generated/`) covers everything under it.
- A pattern without `/` (`*.gen.ts`, `generated`) matches at any depth, like `.gitignore`.
- For a single line or file, use a [`mangbo-ignore` comment](alarms.md#turning-one-alarm-off) instead.

## `flows`

Flows the Burrow Map should guard. Each flow has a `name` and two or more `steps` (`"path#exportName"`). See [Burrow Map › Declared flows](burrow-map.md#declared-flows).
