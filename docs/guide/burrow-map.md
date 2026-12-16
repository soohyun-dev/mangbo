# Burrow Map

<sub>**English** · [한국어](../ko/guide/burrow-map.md)</sub>

Code review usually looks at **the lines that changed**. Real incidents happen in the lines that didn't.
Rename one field in `types.ts` and 26 pages that use the type break. Delete one page and the navigation links now point to a 404.

The Burrow Map finds **the connections your change broke outside the diff**. Like a meerkat burrow, code is a network of tunnels: when one collapses, others get blocked.

```
🐍 Ground alarm — src/lib/lotto/types.ts  (Burrow Map)
   This change breaks 25 places in 16 files: Property 'bonus' does not exist on type 'Draw'.
   · src/lib/lotto/validate.ts:41
   · src/lib/lotto/validate.ts:52
   · src/lib/lotto/data.ts:5
   · src/lib/lotto/stats.ts:24
   · src/lib/lotto/stats.ts:197
   · 20 more
```

- One alarm per file that caused the break. Renaming a single name can break dozens of places, and you still get one alarm.
- When the break travels through other files, `←` shows the path: `src/page.ts:2  ← src/index.ts ← src/format.ts`
- Burrow Map alarms are confirmed by the compiler and the file structure. **The model is never used.**
- Every Burrow Map alarm is critical and blocks the push.

## The principle: compare before and after

The Burrow Map runs the same check on **before the change** (the base branch) and **after** (now), and reports only what fails now.

- Places that were already broken are not this change's fault, so they are not reported.
- Type errors inside the changed files themselves are already shown by your editor, so they are not reported.
- Test and story files (`*.test.*`, `*.spec.*`, `*.stories.*`, `__tests__/`, `tests/`, `test-utils`) are not reported. A broken test doesn't break the shipped app, and your test run catches it.
- In a monorepo, each changed file is checked with its nearest `tsconfig.json`, so package path aliases are followed.

---

## Type breaks

Files that import a changed file, directly or indirectly, are type-checked before and after. **New type errors** are reported.

| A change like | Breaks |
|---|---|
| Renaming a field of a type | components that read the field |
| Adding a required parameter | existing call sites |
| Removing an export | files that imported it |
| Reorganizing re-exports | files that used it through `index.ts` |

**Requires**: a TypeScript project with a `tsconfig.json`

---

## Broken links

When pages, API routes or `public` files are deleted or moved, Mangbo finds **links that still point to the old address**.

```tsx
// after deleting src/app/stats/page.tsx…
<Link href="/stats">Stats</Link>         // 🐍 404
router.push(`/stats?range=${range}`);    // 🐍 404
fetch("/data/lotto.json");               // 🐍 if public/data/lotto.json was deleted
```

**Links it reads**: JSX `href` attributes, `href` and `pathname` values in objects, `router.push`/`replace`/`prefetch`, `redirect`/`permanentRedirect`, and the first argument of `fetch`

**The route table** is built for each folder that has a `next.config` (monorepos are supported):

- `page` and `route` files under `app/` and `src/app/` (route groups `(group)`, dynamic `[id]`, catch-all `[...slug]` and `[[...slug]]`)
- `pages/` and `src/pages/` (files starting with `_`, like `_app`, are excluded)
- files in `public/`, and the `sitemap`, `robots` and `manifest` metadata files
- the `source` of `redirects` and `rewrites` in `next.config`

**Stays quiet when**

- the address did not change (for example, the page moved into a route group folder)
- a redirect still catches the old address
- the app uses `basePath`, or its middleware calls `rewrite`
- the link is external, protocol-relative (`//cdn…`), or starts with a variable (`` `${API}/stats` ``)

**Requires**: a Next.js project, and a change that deletes files

---

## Broken pairs

Some code only works in pairs. Mangbo finds pairs where **one side is gone**. These pass the type checker and break silently.

### Events

**Every sender of a custom event is gone, but listeners remain.**

```ts
// if this line is removed from save()…
window.dispatchEvent(new Event(CHANGE_EVENT));

// …this listener never runs again 🐍
window.addEventListener(CHANGE_EVENT, onChange);
```

- Event names are read through the type checker, so constants like `const CHANGE_EVENT = "…"` are followed.
- Senders: `new Event(…)`, `new CustomEvent(…)`, `.emit(…)` · Listeners: `addEventListener`, `.on`, `.once`
- If any sender in the project uses a name that cannot be known statically (`new Event(name)`), this check stays quiet.
- All-lowercase names like `resize` are ignored, because the browser may keep sending them.

### Context

**A Context with an empty default (`createContext(null)`) has its Provider rendered nowhere, but readers remain.** The readers now get `null`.

```tsx
// if <ThemeProvider> is removed from app/layout.tsx…
const theme = useContext(ThemeContext);   // 🐍 now null
```

- Starting from entry points (files under `app/` or `pages/`, and files that call `createRoot`), Mangbo follows the components that wrap the Provider (`Providers` → `ThemeProvider` → `ThemeContext.Provider`).
- Contexts with a default value, code that passes Providers around as values (e.g. in an array), and libraries without an entry point are not judged.

Test and story files (`*.test.*`, `*.spec.*`, `*.stories.*`, `__tests__/`) are excluded from pair checks. A test that wraps a Provider or sends an event directly is not part of the app.

**Requires**: a TypeScript project with a `tsconfig.json`

---

## Server/client boundary

**A server component starts passing a plain function to a client component** (Next.js App Router). It builds, but the page fails to render with "Functions cannot be passed directly to Client Components".

```tsx
// app/settings/page.tsx (a server component)
<SaveButton onSave={() => revalidate()} />   // 🐍 SaveButton is "use client"
```

- Server components are found by following what renders what: starting from the default export of `app/`'s `page`, `layout`, `template`, `default`, `not-found` and `loading`, through the components they render in JSX, up to a component from a `"use client"` file. A server file that only imports a constant from a module does not make that module's components server components.
- It is also caught when the change is on the other side: a shared component gains `"use client"` while a server component still passes it a function.
- Server Actions can cross: functions in a `"use server"` file, or with `"use server"` at the top of their body.
- Only client components from the project itself, and only functions written inline or declared in the project with a lowercase name, are judged. Capitalized names may be components, and library components are not followed.
- On 9 production Next.js apps (hundreds of server files and client component uses), the current code had **0** such places, as it should: they would not render.

**Requires**: a TypeScript project with a `tsconfig.json`

---

## Route params

**A page reads a `params` name its path no longer has** (Next.js App Router). Rename the folder `app/posts/[id]` to `[slug]`, and a page that still reads `params.id` gets `undefined`. When `params` is typed by hand, the type checker doesn't notice.

```tsx
// app/posts/[slug]/page.tsx (the folder used to be [id])
const { id } = await params;   // 🐍 always undefined
```

- Looks at `page`, `layout`, `template`, `default` and `route` files: the default export, `generateMetadata`, and route handlers (`GET`, `POST`, …).
- The dynamic segments of the file's own path count, including parent folders, catch-alls (`[...slug]`, `[[...slug]]`) and route groups.
- Reads through `params.id`, `props.params.id`, `const { id } = await params`, `use(params)` and an alias (`const p = await params; p.id`). If `params` is passed along whole or destructured with `...rest`, the file is skipped.
- On 1,867 route files of 10 production apps, the current code had **1** such place (in umami, a settings page reading a `teamId` its path does not have). Only places new since the base are reported.

**Requires**: a TypeScript project with a `tsconfig.json`

---

## Middleware matcher

**A route that went through middleware no longer does** (Next.js). Narrow `config.matcher` in `middleware.ts` (or `proxy.ts`), and a page that middleware used to guard opens without the guard. Nothing errors.

```ts
// before: matcher: ['/((?!api|_next/static|_next/image).*)']
export const config = { matcher: ['/', '/:id', '/api/:path*', '/login'] };
// ⚠️ /chat/[id] no longer goes through middleware
```

- Reads the matcher before and after the change the way Next.js does (path-to-regexp: `:id`, `:path*`, `(regex)`), then tries every page and route handler that existed before the change.
- A matcher that isn't plain strings (objects with `has`/`missing`, variables) is skipped, and so is a middleware added or removed in this change.
- **This is a notice, not an alarm: it never blocks.** On 49 real matcher changes in 13 apps it spoke up 10 times. One was a real gap (ai-chatbot dropped `/chat/[id]` and added it back later); most were deliberate (public pages, cron endpoints). Read it, and move on if it is what you meant.

---

## Declared flows

Some connections can't be inferred from code alone: "this must always lead to that." You can write them down in `.mangbo/config.json`:

```json
{
  "flows": [
    {
      "name": "load draws",
      "steps": ["src/lib/lotto/useDraws.ts#useDraws", "src/lib/lotto/loadDrawsClient.ts#loadDrawsClient"]
    }
  ]
}
```

- A step is `path-from-repo-root#exportName`. A step is connected to the next when it **reaches** it: by calling it, passing it as a callback (`.then(saveToken)`), or rendering it in JSX.
- The path may go through other functions, up to three of them (`login → handleSubmit → persist → writeStorage → saveToken`).
- Mangbo raises an alarm when a connection that held before the change no longer holds, or when a step function is gone.

```
🐍 Ground alarm — src/lib/lotto/useDraws.ts  (Burrow Map)
   Flow `load draws` is broken: `useDraws` no longer reaches `loadDrawsClient`
```

If the config does not match the code (a missing function, or steps that were never connected), Mangbo shows a `⚠️` notice instead of an alarm and does not block the push.

**Requires**: a TypeScript project with a `tsconfig.json`

---

## Measurements

| Check | Experiment (broken on purpose in a scratch clone) | 24 real merged PRs |
|---|---|---|
| Type breaks | Renamed one field → 25 places in 16 files (test files excluded), 4.7s | 0 false positives |
| Broken links | Deleted the `/stats` page → 6 links, 2.4s | 0 false positives |
| Broken pairs | Removed one `dispatchEvent` line → 1 orphaned listener, 3.8s | 0 false positives |
| Declared flows | Made `useDraws` stop calling `loadDrawsClient` → 1 alarm | — |

Details are in the [measurement log](../M0-RESULTS.md#굴-지도-1단계-diff-밖에서-새로-깨진-타입-m2) (Korean).
