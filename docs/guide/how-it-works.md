# How it works

<sub>**English** · [한국어](../ko/guide/how-it-works.md)</sub>

Ask a small local model to "review this code" and it will happily produce a stream of plausible comments. Most of them are wrong.
Mangbo **never hands the whole code to the model.** The code structure decides what to ask, and when the structure can answer, the model is not asked at all.

```
 changed lines
    │
    ▼
① pick suspicious spots ──── deterministic (TypeScript AST)
    │
    ▼
② decide by structure ────── proven safe → done
    │                       proven broken → ④
    │ unsure
    ▼
③ one narrow question ×3 ─── any "safe" answer → done
    │ "fails" all 3 times
    ▼
④ explain → report

 (separately) Burrow Map: compare the project before and after ── confirmed by the compiler
```

## ① Pick suspicious spots

From the code that overlaps the changed lines, Mangbo picks only the **spots** a rule cares about: a `then` chain, the body of a `useEffect`, an `innerHTML` assignment.
No spots means no model call. Most real PRs end here.

## ② Decide by structure

For each spot, detectors walk the code with the TypeScript type checker, following called functions across files.

- **Proven safe**: registrations are paired with releases, the called function is built never to reject, the value is a constant, and so on
- **Proven broken**: structure alone makes the bug certain, e.g. a `window` listener with no cleanup
- **Unsure**: only these go on to ③

Rules that need information outside the spot, like `unhandled-promise`, go to ③ **only after a path to failure has been found**. Mangbo does not ask the model "could this fail?". It asks "what happens when this `import()` fails?".

## ③ One narrow question, three times

The model receives one spot and one question.

> If the promise on line 12 rejects, does anything handle the rejection? If not, what happens to the user?

- The answer is constrained by a JSON schema: a failure scenario, the evidence line numbers, and a verdict (`confirmed` or `rejected`).
- The same question is asked three times (`temperature 0.6`), and Mangbo raises an alarm **only if all three are `confirmed`**. It stops at the first `rejected`.
- Malformed model output never becomes an alarm.

## ④ Explain

The model writes its failure scenario in English. For Korean reports, Mangbo asks the model to rewrite it as one natural Korean sentence, and falls back to the original if that fails.
After the patrol, the model is unloaded from memory (`--keep-model` keeps it).

## Burrow Map

The Burrow Map runs separately from the steps above and compares the whole project before and after the change. It never uses the model. See [Burrow Map](burrow-map.md).

## Why it works this way

Each step was chosen by measurement. Excerpts from the [measurement log](../M0-RESULTS.md) (Korean):

| When we added | False positives per run | Recall |
|---|---|---|
| Asking the model about the whole snippet | 3.3 | 79% |
| + narrow, spot-level questions | 0.7 | 85% |

<sub>qwen3.5:9b, 20 unseen holdout cases, average of 3 runs</sub>

| Codebase | Suspicious spots | Settled without the model | Alarms |
|---|---|---|---|
| excalidraw (557 files) | 54 | 47 | 6 |
| 24 PRs from personal projects | 11 | — | 2 (both real) |

What we tried and dropped (a refutation step, bigger models), and why, is in the log too.

## Privacy

- Code and prompts go only to your local Ollama (`localhost:11434`).
- The only thing Mangbo ever sends out is the report comment posted by `mangbo pr --post`, through the `gh` CLI under your account.
