# Writing rules

<sub>**English** · [한국어](../ko/guide/writing-rules.md)</sub>

Every team has bugs that keep coming back. Turn one into a Mangbo rule, commit it to your repository, and Mangbo will patrol for it before every push, exactly like the built-in rules.

## Anatomy of a rule

A rule is a plain JavaScript object.

```js
export default {
  id: "unguarded-json-parse",          // lowercase letters, digits, hyphens
  alarm: "ground",                     // "sky" 🦅 security · "ground" 🐍 crash · "latent" 🦂 lurking
  sites(file, { ts, checker }) {},     // required: suspicious spots
  detect(file, { ts, checker }) {},    // optional: signals when the structure is certain
  severity(file, site, { ts, checker }) {}, // optional: "critical" (default) or "minor"
};
```

Every rule, built-in or yours, goes through the same steps:

```
sites  → no spots, nothing to do
detect → "safe" dismisses, "alarm" raises an alarm (no model)
       → no signal: the spot's question is asked 3 times, alarm only if all 3 say it fails
```

### `sites(file, context)` — required

Return **where** to ask and a **narrow question** for that place.

```js
{ startLine: 12, endLine: 12, question: "Can this JSON.parse receive malformed input and crash the caller?" }
```

- `file` is a TypeScript `SourceFile`. Only spots that overlap the change are judged.
- Write the question in English and ask about **one failure that can be answered yes or no**. Broad questions like "is there a problem here?" invite false positives.

### `detect(file, context)` — optional

Emit signals when the structure alone is certain. Spots with a signal are never sent to the model.

```js
{ kind: "alarm", line: 12, message: "Malformed JSON throws straight to the caller." }
{ kind: "safe",  line: 20, message: "Parsed inside try." }
```

- When a spot has both `alarm` and `safe`, `alarm` wins.
- `message` is shown as the alarm text. Give `{ en: "…", ko: "…" }` to follow the report language. A plain English string also works: Korean reports rewrite it in Korean.
- **The best way to cut false positives is good `safe` signals.** The fewer spots that reach the model, the fewer chances it has to be wrong.

### `context`

| Name | Description |
|---|---|
| `ts` | The TypeScript module Mangbo uses. **Use this instead of `import "typescript"`.** Node checks only work on the same instance |
| `checker` | The project's type checker. `undefined` when there is no `tsconfig.json` |

## Example: `JSON.parse` outside `try`

`mangbo/rules.mjs`:

```js
const lineOf = (file, node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

/** JSON.parse calls in the file */
function parseCalls(ts, file) {
  const found = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === "JSON.parse") found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Wrapped in try within the same function? */
function insideTry(ts, node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isTryStatement(current)) return true;
    if (ts.isFunctionLike(current)) return false;
  }
  return false;
}

export default [
  {
    id: "unguarded-json-parse",
    alarm: "ground",
    sites: (file, { ts }) =>
      parseCalls(ts, file).map((node) => ({
        startLine: lineOf(file, node),
        endLine: lineOf(file, node),
        question: "Can this JSON.parse receive malformed input and crash the caller?",
      })),
    detect: (file, { ts }) =>
      parseCalls(ts, file)
        .filter((node) => insideTry(ts, node))
        .map((node) => ({ kind: "safe", line: lineOf(file, node), message: "Parsed inside try." })),
  },
];
```

Calls inside `try` are settled as safe by structure. Only the rest are sent to the model with "can this input be malformed?", so code that is actually safe, like parsing a constant string, gets filtered out by the model.

`.mangbo/config.json`:

```json
{ "plugins": ["./mangbo/rules.mjs"] }
```

## Loading

`plugins` accepts two forms:

| Form | Example | Resolved from |
|---|---|---|
| Path | `"./mangbo/rules.mjs"` | the repository root |
| Package | `"mangbo-rules-nextjs"` | packages installed in the repository (`npm install -D`) |

- The module exports one rule or an array of rules (a rule pack) as `default`.
- Files must be ES modules (`.mjs`, or `.js` in a `"type": "module"` package).
- If a plugin fails to load or has the wrong shape, Mangbo explains why and **keeps patrolling with the built-in rules**. A plugin mistake never blocks your push.
- Ids that clash with a built-in rule are rejected. To replace a built-in rule, turn it off with [`disabledRules`](configuration.md#disabledrules) and use a new id.

> [!WARNING]
> Plugins are code that runs on your machine on every `git push`. As with ESLint plugins, only add ones you trust.

## What makes a good rule

A rule belongs in Mangbo when:

1. **It starts from a bug that actually happened.** Test the rule against the commit that introduced it.
2. **It stays quiet on healthy code.** Run `npx mangbo review --base=<first commit>` over the whole repository and open every alarm. If most are false, add more `safe` signals or narrow the spots.
3. **It asks about failures, not style.** "This would be nicer" is not Mangbo's job.
