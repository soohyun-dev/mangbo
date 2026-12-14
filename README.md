<p align="center">
  <img src="assets/mangbo.jpg" alt="Mangbo: a meerkat sentry wearing a night-vision helmet and holding binoculars" width="240" />
</p>

<h1 align="center">Mangbo</h1>

<p align="center"><strong>English</strong> · <a href="README.ko.md">한국어</a></p>

<p align="center">
  <strong>The code reviewer that only cries wolf when there is a wolf.</strong><br />
  Local-only. Low false positives. Built for TypeScript, React and Next.js.
</p>

<p align="center">
  <a href="docs/guide/getting-started.md">Getting started</a> ·
  <a href="docs/guide/commands.md">Commands</a> ·
  <a href="docs/guide/alarms.md">Alarms</a> ·
  <a href="docs/guide/burrow-map.md">Burrow Map</a> ·
  <a href="docs/guide/how-it-works.md">How it works</a> ·
  <a href="docs/ACCURACY.md">Accuracy</a>
</p>

---

A meerkat colony posts a sentry, and the sentry only calls when a real predator shows up.
*Mangbo* (망보, Korean for "keeping watch") works the same way. No style nits, no taste comments, only the bugs that will actually break in production.

```
$ git push
🌅 Shift started. Patrolled 1 file, 1 changed line. (5s)

🐍 Ground alarm — src/lib/lotto/types.ts  (Burrow Map)
   This change breaks 25 places in 16 files: Property 'bonus' does not exist on type 'Draw'.
   · src/lib/lotto/validate.ts:41
   · src/lib/lotto/validate.ts:52
   · src/lib/lotto/data.ts:5
   · src/lib/lotto/stats.ts:24
   · src/lib/lotto/stats.ts:197
   · 20 more

🚨 1 alarm. All else quiet.
error: failed to push some refs
```

## Features

- **🔒 Local only** — Runs on a local LLM through [Ollama](https://ollama.com). Your code never leaves your machine, and there is no API bill.
- **🎯 Low false positives first** — Suspicious spots are chosen deterministically, and when the code structure settles the question, the model is never asked. When it is asked, it gets one narrow question three times, and Mangbo only raises an alarm if all three answers agree.
- **🕳️ Burrow Map** — Finds what your change breaks *outside the diff*: types, page links, event and Context pairs, the Next.js server/client boundary and route params, and flows you declare, compared before and after the change.
- **⚛️ Frontend first** — TypeScript, JavaScript, React, Next.js.
- **🪶 Small model** — The default model `qwen3.5:9b` runs on a 16 GB Mac, and Mangbo unloads it as soon as the patrol ends.

## Quick start

You need **Node.js 20+**, **Git** and **[Ollama](https://ollama.com)**.

```sh
ollama pull qwen3.5:9b          # get the model (once)

cd your-project
npx mangbo init                 # check the setup and install a pre-push hook
git push                        # Mangbo now patrols every push
```

Critical alarms stop the push. Minor alarms are shown but never block.
In a hurry? `MANGBO_SKIP=1 git push` skips one patrol.

Mangbo answers in your system language (Korean or English). Set `"language": "en"` in `.mangbo/config.json` or pass `--lang=en` to choose.

## What it catches

| Alarm | What | Example |
|---|---|---|
| 🦅 Sky alarm | Security | Untrusted values flowing into `dangerouslySetInnerHTML` or `innerHTML` |
| 🐍 Ground alarm | Runtime crashes | A promise that can reject, with nobody handling the rejection |
| 🦂 Lurking alarm | Bugs that will go off eventually | Listeners, subscriptions or timers registered in `useEffect` and never cleaned up |
| 🐍 Burrow Map | Connections your change broke | A renamed type field breaks other files · a deleted page is still linked · an event nobody sends anymore |

See [Alarms](docs/guide/alarms.md) and [Burrow Map](docs/guide/burrow-map.md) for every rule, with examples.

## How accurate is it?

Mangbo is measured on **real code**, not on examples written to pass.

| Check | Result |
|---|---|
| Replaying 24 merged PRs (two personal Next.js projects) | 2 alarms, **both real bugs**, 0 false positives |
| Burrow Map on the same 24 PRs | **0 false positives** |
| Scanning unseen open source (excalidraw, 557 files) | 47 of 54 suspicious spots settled without the model, 6 alarms |

The method and its limits are in [Accuracy](docs/ACCURACY.md). Every measurement, including failed experiments, is logged (in Korean) in [M0-RESULTS](docs/M0-RESULTS.md).

## Commands

```sh
mangbo init                # check the setup and install the pre-push hook (--uninstall to remove)
mangbo review              # patrol the current branch against main
mangbo pr 42               # patrol GitHub PR #42 (--post: post the report as a PR comment)
```

All options are in [Commands](docs/guide/commands.md), and the config file is described in [Configuration](docs/guide/configuration.md).
Bugs that keep coming back in your team can become [rule plugins](docs/guide/writing-rules.md).

## Status

**v0.2** is [on npm](https://www.npmjs.com/package/mangbo). Local patrols, the pre-push hook, PR comments, rule plugins and the Burrow Map all work. What comes next is in the [roadmap](docs/PLAN.md) (Korean).

## Contributing

Issues and pull requests are welcome. When you propose a new rule, include **a real commit that introduced the bug** and **real code where it must stay quiet**. Mangbo is more embarrassed by a false alarm than by a miss.

```sh
npm install
npm test
npm run typecheck
```

## License

[MIT](LICENSE) · Meet the mascot in [CHARACTER.md](docs/CHARACTER.md) (Korean)
