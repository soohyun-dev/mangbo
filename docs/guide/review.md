# Review

<sub>**English** · [한국어](../ko/guide/review.md)</sub>

Alarms catch the few bugs Mangbo can prove. **Review** is the rest of a code review: what the pull request does, and what a careful reviewer would say about the changed lines. Like the alarms, it runs on your local model.

```
📋 Summary
   Adds a guard so empty messages are not sent, and moves the send button into the form.

💬 2 review comments
   components/prompt-form.tsx:41 [Bug · high] `input === ''` lets a whitespace-only message through, so `onSubmit` sends an empty message. Use `!input.trim()`.
      ↳ if (!input?.trim()) {
   app/api/revalidate/route.ts:438 [Security · high] An invalid secret still answers 200, so callers cannot tell the request was refused. Return 401.
```

On a pull request (`mangbo pr --post`) you get:

- **Summary** at the top of the report: what the pull request does as a whole, and a collapsed table with one line per changed file.
- **Review comments** on the changed lines, each with its kind (bug, security, performance, maintainability) and importance. A small, certain fix comes as a GitHub suggestion you can apply in one click. **Experimental and off by default**; see [Review comments are experimental](#review-comments-are-experimental).
- Review comments **never block** a push or fail a check. Only alarms do.

## Any language

Review reads the diff, not a syntax tree, so it works on every file a person would review: TypeScript, Vue, Svelte, Java, Python, Go, CSS, SQL… Lockfiles, build output, snapshots, minified files and images are skipped.

Alarms and the Burrow Map still need TypeScript or JavaScript, because they prove things from the code's structure.

## How it keeps comments worth reading

A local model left alone writes a lot of comments, and most of them are noise ("consider adding error handling"). Review is built to say less:

1. **Each file is reviewed three times.** The model gets the file's diff with line numbers and is told to raise only concrete problems on the changed lines (a wrong condition, an unhandled case, an injection, a misleading name), each naming the input that goes wrong and what happens then. Style, missing tests, missing docs and "might" are ruled out. A comment survives only if **at least two of the three reviews** point at the same problem: a real bug comes back when you ask again, a guess changes every time.
2. **Filtered.** A comment on a line the change didn't touch, general advice, and low-importance remarks are dropped.
3. **Checked again.** Every remaining comment goes back to the model with the code: is the problem real in this code, concrete, and worth fixing? When unsure, it is dropped.
4. **Capped.** The most important comments first, at most 10 per pull request (`maxComments`).

## Review comments are experimental

The summary and file descriptions are reliable with `qwen3.5:9b`. Line comments are not yet. We planted 8 real bugs (taken from fix commits, reversed) and reviewed them with the settings above. Across runs with the same settings, `qwen3.5:9b` found between 0 and 3 of them, and still left a few guesses on ordinary commits.

So comments are off unless you turn them on: `--comments` for one run, or `"review": { "comments": true }`. They are worth trying with a bigger model on a machine that has the memory for it, or on a GPU server through [`server`](configuration.md#server).

## Turning it on and off

| Where | Default | |
|---|---|---|
| `mangbo pr` | on | `"review": { "pr": false }` to turn off |
| `mangbo review` | off | `--review` once, or `"review": { "local": true }` |
| push hook | never | The hook only decides whether to block the push |

`--no-review` turns it off for one run. Without a model (`--no-model`, hosted runners) there is no review.

```json
{
  "review": { "pr": true, "local": false, "comments": false, "maxComments": 10, "model": "qwen3.5:9b" }
}
```

`model` lets review use a different model from the alarms. Before it starts, Mangbo warns when a model is over half of the machine's memory: on a 16 GB Mac a 9.3 GB model made the model server hold about 11 GB and froze the screen, while `qwen3.5:9b` (7.6 GB) was fine.

## Speed

Without comments, each changed file is one question: a pull request of a few files takes well under a minute. With comments on, each file is three questions and each comment that survives the vote is one more: on a 16 GB Mac with `qwen3.5:9b`, a few files take one to two minutes, and a 9-file pull request about eight. A file whose diff is over 400 lines gets a description but no comments. Answers are cached by the whole question, so pushing again only asks about files that changed.
