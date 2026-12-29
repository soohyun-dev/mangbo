# Alarms

<sub>**English** · [한국어](../ko/guide/alarms.md)</sub>

Mangbo has few rules, and each one is narrowed down to the cases that **actually break**.
Anything not listed here (style, naming, performance taste, "this would be nicer") is not Mangbo's job.

| Alarm | Rule | Severity |
|---|---|---|
| 🦅 Sky alarm | [`html-injection`](#html-injection) | critical |
| 🦅 Sky alarm | [`open-redirect`](#open-redirect) | critical |
| 🐍 Ground alarm | [`unhandled-promise`](#unhandled-promise) | critical or minor |
| 🐍 Ground alarm | [`swallowed-navigation`](#swallowed-navigation) | critical |
| 🐍 Ground alarm | [`discarded-debounce`](#discarded-debounce) | critical |
| 🐍 Ground alarm | [`near-miss-key`](#near-miss-key) | critical |
| 🐍 Ground alarm | [`inverted-guard`](#inverted-guard) | critical |
| 🐍 Ground alarm | [`missing-interpolation`](#missing-interpolation) | critical |
| 🐍 Ground alarm | [`invalid-nesting`](#invalid-nesting) | minor |
| 🦂 Lurking alarm | [`effect-cleanup`](#effect-cleanup) | critical |
| 🐍 Ground alarm (Burrow Map) | [Burrow Map](burrow-map.md) | critical |

**Critical** alarms block the push, **minor** ones are only shown. To turn rules off or add your own, see [Configuration](configuration.md#disabledrules) and [Writing rules](writing-rules.md).

### Turning one alarm off

When an alarm is wrong, or the code is that way on purpose, silence it where it is with a comment:

```ts
save(); // mangbo-ignore
// mangbo-ignore unhandled-promise -- the next poll retries
poll();
```

```tsx
{/* mangbo-ignore html-injection */}
<div dangerouslySetInnerHTML={{ __html: trustedHtml }} />
```

- Put it at the end of the alarm's line, or on a comment line right above it.
- Name rule ids (comma-separated) to silence only those. With no id, every rule on that line is silenced.
- `mangbo-ignore-file` anywhere in a file silences the whole file (optionally only the rules you name).
- For a Burrow Map break, put `mangbo-ignore burrow-map` on the broken line.
- Anything after `--` is your reason. Mangbo does not read it, but your teammates will.

Silenced spots are skipped before the model is asked.

---

## `html-injection`

🦅 An untrusted value is written somewhere that is parsed as HTML. This leads to XSS.

**Where it looks**: `dangerouslySetInnerHTML={{ __html }}`, assignments to `innerHTML` and `outerHTML`, `insertAdjacentHTML`, `document.write`

```tsx
// 🦅 alarm: a value from the URL becomes HTML as-is
const q = searchParams.get("q");
return <div dangerouslySetInnerHTML={{ __html: `<b>${q}</b>` }} />;
```

**Stays quiet when**

- the value is a string constant, a template without interpolation, or an imported value (fixed at build time)
- the value comes from `sanitize(...)`
- the value serializes an existing DOM element (`svg.outerHTML`). This is accepted only when the type is a DOM element

---

## `open-redirect`

🦅 A value the user controls (URL query, form) decides where the page redirects. An attacker sends a link on your domain that lands on their phishing page.

**Where it looks**: `redirect()`·`permanentRedirect()`, `NextResponse.redirect()`, `router.push()`·`router.replace()`, `location.href =`, `location.assign()`·`location.replace()`, when the value comes from `searchParams`, `useSearchParams()`, `query` or `formData`

```ts
// 🦅 alarm: ?next=@evil.example turns this into https://your.site@evil.example
const next = requestUrl.searchParams.get("next");
return NextResponse.redirect(requestUrl.origin + next);
```

**Stays quiet when**

- the value goes through a check whose name says so (`isSafeRedirect(next)`, `sanitizeRedirectTo(...)`, `isValidInternalRedirect(...)`), either around the redirect or as an early return before it
- the value is placed after a fixed path (`` `/workspace/${slug}` ``, `"/app/" + next`), or only its `pathname` is used
- a path starting with just `/` (`` `/${next}` ``) is still a spot: `next=/evil.example` makes it `//evil.example`

---

## `swallowed-navigation`

🐍 `redirect()` and `notFound()` from `next/navigation` work by throwing a special error. Called inside a `try` whose `catch` swallows that error, the navigation silently never happens: the user stays on the page, or the action "succeeds" without moving on.

**Where it looks**: `redirect()`, `permanentRedirect()`, `notFound()`, `forbidden()`, `unauthorized()` imported from `next/navigation` (aliases included), called inside a `try` block that has a `catch`, in the same function

```ts
// 🐍 alarm: the catch swallows NEXT_REDIRECT
try {
  await db.save(form);
  redirect("/done");
} catch (error) {
  console.error(error);
  return { error: "failed" };
}
```

**Stays quiet when**

- the `catch` rethrows (`throw`), or lets Next's errors through (`unstable_rethrow(error)`, `isRedirectError(error)`, checking `error.digest`)
- the `catch` calls the same function again (`catch { notFound(); }`)
- the call is after the `try/catch`, in a `try` with only `finally`, or inside a callback defined in the `try`

This rule never asks the model: the `catch` block decides it.

---

## `discarded-debounce`

🐍 `debounce()` and `throttle()` don't call the function they wrap: they return a new function, and the wrapped code only runs when that one is called. Throw it away and the wrapped code never runs: a scroll handler that never updates, a search box that never searches.

**Where it looks**: a `debounce(...)` or `throttle(...)` call whose result is discarded (a statement on its own), or a `useCallback(() => debounce(...))` that only returns a new one on every call. Only when it is clearly the function-wrapping kind: imported from lodash, lodash-es, `lodash.debounce`, throttle-debounce, es-toolkit and the like, called as `_.debounce`/`lodash.debounce`, or wrapping a function literal.

```tsx
// 🐍 alarm: the debounced function is created and thrown away
const handleScroll = useCallback(() => {
  debounce(() => setHasScrolled(window.scrollY > 0), 100);
}, []);
```

**Stays quiet when**

- the returned function is kept and called: `useMemo(() => debounce(...), [])`, `useRef(debounce(...))`, `const run = debounce(...)`, `useCallback(debounce(...), [])`, `debounce(...)()`
- a function with the same name is another API, such as Angular signal forms' `debounce(path, ms)`

This rule never asks the model. Over 34,108 files of 21 public repositories it raised no alarm; it catches the bug fixed in vercel/commerce `9b4408c`.

---

## `near-miss-key`

🐍 A call asks an object for a key that the object was never given, and the key is one letter away from one it was given. The key is a plain `string`, so type checking passes; at run time the lookup finds nothing: the wrong model, a missing setting, an error.

**Where it looks**: `receiver.method('some-key')` where `receiver` is a variable defined in your project with an object literal in its initializer (in this file or imported from another). Mangbo follows the variable to that definition, collects the keys written in quotes there (`'artifact-model': ...`), and compares. It raises an alarm only when the key used is not among them and exactly one of them is one edit away (one letter added, removed, changed, or two neighbors swapped).

```ts
// lib/ai/providers.ts
export const myProvider = customProvider({
  languageModels: {
    'title-model': openai('gpt-4-turbo'),
    'artifact-model': openai('gpt-4o-mini'),
  },
});

// artifacts/code/server.ts
// 🐍 alarm: myProvider has 'artifact-model', not 'artifacts-model'
const model = myProvider.languageModel('artifacts-model');
```

**Stays quiet when**

- the key is defined, or no defined key is one edit away
- the keys differ only in a digit (`'dall-e-2'` and `'dall-e-3'`) or only in case
- the key is shorter than 6 characters
- the defined name is written without quotes (`defaultValues: ...`): those are usually option names, not keys to look up
- there is no type information to follow the variable

This rule never asks the model. Over about 35,000 files of 20 public repositories it raised no alarm; it catches the bug fixed in vercel/ai-chatbot `95a2af2`.

---

## `inverted-guard`

🐍 A check for a bad value is negated the wrong way. `if (!isInvalidDate(date)) return null;` returns when the date is *valid*, so the code below only runs with an invalid date, and then formats it: the component never shows a good date and breaks on a bad one.

**Where it looks**: inside a function, an `if (!isInvalidX(value))` or `if (!isNotValidX(value))` with no `else` whose only statement returns nothing (`return`, `return null`, `return undefined`, `return false`), followed by code that passes `value` to a call or reads a property of it.

```tsx
// 🐍 alarm: returns when the date is valid, formats it when it is not
if (!isInvalidDate(date)) {
  return null;
}
return <Text>{formatDistanceToNow(date)}</Text>;
```

**Stays quiet when**

- the check is not negated (`if (isInvalidDate(date)) return null`), or asks the positive question (`if (!isValidDate(date))`)
- the name classifies an error rather than a value (`isInvalidGrantError`)
- the code after the check does not use the value, the `if` has an `else`, or it does more than return
- the check takes more than one argument

This rule never asks the model. Over about 37,000 files of 21 public repositories it raised no alarm; it catches the bug fixed in umami `af958b6`.

---

## `missing-interpolation`

🐍 A value was meant to go into a string, but the variable's name went in as text. `fetch('${API_URL}/login')` in single quotes requests the address `${API_URL}/login` literally; `` `?token=recipientToken` `` sends the word `recipientToken` instead of the token.

**Where it looks**: a name the code can see at that spot (a parameter, a variable, an import, `this.x`, or `window`, `process`, `document`, `location`, `globalThis`, `import.meta`) written as text in one of these forms:

| Form | Example | Fix |
|---|---|---|
| `${name}` inside quotes | `'${API_URL}/api'` | use backticks |
| `{name}` in a template | `` `-> {newPhase}` `` | `${newPhase}` |
| `$name` stuck to a word in a template | `` `session-$tenantId` `` | `${tenantId}` |
| `\${name}` in a template | `` `<b>\${stats.total}</b>` `` | remove the backslash |
| a query value naming its key, in a template that already uses `${}` | `` `/signed?token=recipientToken` `` | `${recipientToken}` |

```ts
// 🐍 alarm: the request goes to the literal address "${API_URL}/api/login"
const res = await fetch('${API_URL}/api/login', { method: "POST" });
```

**Stays quiet when**

- the name is not visible at that spot (a global defined in another script stays quiet)
- the braces belong to another syntax: `{{name}}`, `{name:Type}`, GraphQL `$id`, OData `?$skip`, JSON Schema `"$ref"`, JSX `<span>{i}</span>` and `={value}`, path tokens such as `{projectRoot}/dist`
- the template is tagged (`` sql`…` ``, `` gql`…` ``), which has its own placeholders
- the string is code being generated: it contains a nested template's backtick, declares the name itself (`const i = …`), or is a regular-expression character class
- a query value is a field name rather than the key's value (`?fields=jobTitle`)

This rule never asks the model. Over about 99,000 files of 19 public repositories (apps, and code-generating tools such as Vite, Astro and TanStack Router) it raised no alarm. On the code just before 58 public commits found by searching for fixes of this kind, it caught 30; most of the misses were other bugs, or names defined in another file. It also catches the bug fixed in documenso `38a8279`.

---

## `invalid-nesting`

🐍 **Minor.** HTML the browser will not keep as written. A `<div>` inside a `<p>` makes the parser close the `<p>` first, so the page built from server-rendered HTML no longer matches React's tree: React reports a hydration error and renders again on the client. The same happens for `<a>` in `<a>`, `<button>` in `<button>`, `<form>` in `<form>`, and a heading in a heading.

The common case hides the `<p>` inside a component: shadcn's `DialogDescription`, `AlertDialogDescription` and `SheetDescription` render Radix's `Description`, which is a `<p>`.

```tsx
// 🐍 alarm: DialogDescription renders a <p>, and a <p> cannot hold another <p>
<DialogDescription>
  <p>Add or remove principals from this item's ACL.</p>
</DialogDescription>
```

**How it knows what a component renders**

- HTML tags as written; a router `Link` (Next.js, React Router, Remix, TanStack Router) is an `<a>`
- known library components: Radix `Dialog.Description` (`<p>`) and `Title` (`<h2>`), MUI `Typography` with a body variant and `DialogContentText` (`<p>`), react-bootstrap `Card.Text`, Chakra and Mantine `Text` (`<p>`)
- your own components, with type information: it follows the declaration to the one element the component returns, if the component passes its children into it (`{...props}` or `{children}`)
- without type information, a `…Description` imported from a shadcn path (`ui/dialog`, `ui/alert-dialog`, `ui/sheet`, `ui/drawer`) is taken as a `<p>`

**Stays quiet when**

- a component's output is unknown: a library it does not know, a component with more than one `return`, or `as`, `component`, `asChild` or `render` props
- the nesting goes through a component's children (`<p><Card><div/></Card></p>`): the component decides where they go
- `<button>` or `<svg>` sits in between, which ends the `<p>`'s scope
- it is the old Next.js `<Link><a>…</a></Link>`, or a `Link` with `legacyBehavior` or `passHref`
- the file is `.ts`

**Severity**: minor. The screen usually still shows, after React renders again, so it does not block the push.

This rule never asks the model. Over the 19 repositories above it raised 21 alarms, all real invalid nesting that is still in their code (papermark 15, cal.com 4, inbox-zero 2), and no false alarm. On the code just before 102 public commits found by searching for nesting fixes (`validateDOMNesting`, "cannot be a descendant of"), it caught 39 when the components each file imports were available, and 27 from the changed file alone. Most misses were fixed inside a wrapper whose children come from other files, went through a library it does not know, or were other bugs.

---

## `unhandled-promise`

🐍 A promise that can fail has no one handling its rejection. In the browser it becomes an unhandled error, and the screen often stays stuck in its loading state.

```ts
// 🐍 alarm: if the data file cannot load, setDraws is never called
useEffect(() => {
  import("@data/lotto.json").then((m) => setDraws(m.default));
}, []);
```

Mangbo only asks the model **after it has found a path to rejection**. A path is:

- an external async API (`fetch`, promise-returning library functions)
- a dynamic `import()`
- a `throw` inside an async function or a `then` callback, `Promise.reject`, or a `new Promise` that calls `reject`

**Stays quiet when**

- the called function is built to catch all of its own failures (catch and log, an async function wrapped in `try/catch`)
- the type is `any`, so there is no way to know what comes back
- no path to rejection was found

**Severity**: if every path to rejection comes from a browser API whose failure only loses user feedback (clipboard, share, vibrate, fullscreen, media playback, wake lock), the alarm is **minor**. A call that drops the promise of an async function from the same file (`save(props);` with no `await`) is also only **minor**: it is often fire-and-forget on purpose. Otherwise it is critical.

---

## `effect-cleanup`

🦂 Something registered in `useEffect` is never cleaned up. Listeners and timers outlive the component, memory leaks, and the unmounted component's state keeps getting updated.

**Pairs it checks**

| Register | Release |
|---|---|
| `addEventListener` | `removeEventListener` with the same target, event and handler |
| `observe` (Resize, Intersection, Mutation observers) | `disconnect` or `unobserve` |
| `setInterval` | `clearInterval` |
| `subscribe`, `listen`, `watch`, `onXxx(() => …)` | calling the returned unsubscribe, or `unsubscribe` |

```tsx
// 🦂 alarm: the window listener outlives the component
useEffect(() => {
  window.addEventListener("resize", onResize);
}, []);
```

**Stays quiet when**

- every registration is released in cleanup, including on early-return paths
- the listener uses `{ once: true }`
- the effect returns the unsubscribe function directly (`return store.subscribe(...)`). This is accepted only when the type confirms it is a function

A missing cleanup for a `window` or `document` listener, or for `setInterval`, raises an alarm right away without the model (`structural`). Registrations that might disappear together with their element, such as a listener on an element inside the component, are left to the model.

---

## How an alarm was decided

Every alarm says how it was confirmed.

| Mark | Meaning |
|---|---|
| `structural` | The code structure alone settled it. The model was not used |
| `3/3 votes` | The model was asked the same question three times and answered "it fails" every time |

A single different answer means no alarm. The full process is in [How it works](how-it-works.md).
