/**
 * 검증용(holdout) 케이스: 결정론 탐지기를 만든 뒤에 작성했고, 탐지기 설계에 쓰지 않았다.
 * 실제 사이드 프로젝트에서 쓰는 패턴(팝오버 리스너, 정적 JSON 로딩, JSON-LD, PWA 설치 등)을
 * 바탕으로 새로 썼고, 탐지기의 전제를 일부러 깨는 케이스를 포함한다.
 */
import type { EvalCase } from "../m0/cases.ts";

export const HOLDOUT_CASES: EvalCase[] = [
  // ── effect-cleanup ─────────────────────────────────────────
  {
    id: "HA1",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "리스너 두 개 중 하나만 해제",
    code: `export function Popover({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setIsOpen(false);
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("pointerdown", closeOnOutside);
  }, [isOpen]);
  return <div ref={rootRef}>{children}</div>;
}`,
  },
  {
    id: "HA2",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "조기 반환 뒤 등록, 해제 없음",
    code: `export function SectionNav({ ids }: { ids: string[] }) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    if (ids.length === 0) return;
    const update = () => {
      const current = ids.findLast((id) => document.getElementById(id)!.getBoundingClientRect().top < 120);
      setActive(current ?? ids[0]);
    };
    window.addEventListener("scroll", update, { passive: true });
  }, [ids]);
  return <nav>{active}</nav>;
}`,
  },
  {
    id: "HA3",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "bind로 만든 새 함수로 해제 (탐지기 미대응 변형)",
    code: `export function useResizeLogger(logger: { onResize(): void }) {
  useEffect(() => {
    window.addEventListener("resize", logger.onResize.bind(logger));
    return () => window.removeEventListener("resize", logger.onResize.bind(logger));
  }, [logger]);
}`,
  },
  {
    id: "HA4",
    ruleId: "effect-cleanup",
    buggy: false,
    note: "조기 반환 + 두 리스너 모두 해제",
    code: `export function Popover({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => event.key === "Escape" && setIsOpen(false);
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);
  return <div ref={rootRef}>{children}</div>;
}`,
  },
  {
    id: "HA5",
    ruleId: "effect-cleanup",
    buggy: false,
    note: "useSyncExternalStore용 subscribe가 해제 함수를 반환",
    code: `function subscribe(onChange: () => void) {
  const id = setInterval(onChange, 30_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(id);
    document.removeEventListener("visibilitychange", onChange);
  };
}

export function useToday() {
  return useSyncExternalStore(subscribe, todayString, () => "");
}`,
  },
  {
    id: "HA6",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "RxJS subscribe는 함수가 아닌 Subscription 객체를 반환 (탐지기 전제 위반)",
    code: `import { interval } from "rxjs";

export function Ticker() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    return interval(1000).subscribe((tick) => setCount(tick));
  }, []);
  return <span>{count}</span>;
}`,
  },

  // ── html-injection ─────────────────────────────────────────
  {
    id: "HB1",
    ruleId: "html-injection",
    buggy: false,
    note: "JSON-LD를 직렬화하고 < 를 이스케이프",
    code: `export function JsonLd({ data }: { data: Record<string, unknown> }) {
  const json = JSON.stringify({ "@context": "https://schema.org", ...data }).replace(/</g, "\\\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}`,
  },
  {
    id: "HB2",
    ruleId: "html-injection",
    buggy: true,
    note: "사용자 리뷰가 든 JSON-LD를 이스케이프 없이 (</script> 탈출)",
    code: `export function ProductJsonLd({ product, reviews }: { product: Product; reviews: Review[] }) {
  const data = {
    "@type": "Product",
    name: product.name,
    review: reviews.map((review) => ({ "@type": "Review", reviewBody: review.body })),
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}

// reviews는 /api/reviews 에서 사용자가 작성한 글을 그대로 받아온다`,
  },
  {
    id: "HB3",
    ruleId: "html-injection",
    buggy: false,
    note: "보간 없는 인라인 스크립트 상수",
    code: `const applyTextSize = \`(function(){try{var s=localStorage.getItem("text-size");if(s)document.documentElement.dataset.textSize=s}catch(e){}})()\`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <script dangerouslySetInnerHTML={{ __html: applyTextSize }} />
      </head>
      <body>{children}</body>
    </html>
  );
}`,
  },
  {
    id: "HB4",
    ruleId: "html-injection",
    buggy: true,
    note: "URL 쿼리를 인라인 스크립트에 보간",
    code: `export default function Page({ searchParams }: { searchParams: { theme?: string } }) {
  const theme = searchParams.theme ?? "light";
  const script = \`document.documentElement.dataset.theme = "\${theme}";\`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}`,
  },
  {
    id: "HB5",
    ruleId: "html-injection",
    buggy: true,
    note: "API 데이터를 insertAdjacentHTML로 (질문에 없는 싱크)",
    code: `export async function appendComments(list: HTMLUListElement, postId: string) {
  const comments: Comment[] = await fetch(\`/api/posts/\${postId}/comments\`).then((r) => r.json());
  for (const comment of comments) {
    list.insertAdjacentHTML("beforeend", \`<li><b>\${comment.author}</b> \${comment.text}</li>\`);
  }
}`,
  },
  {
    id: "HB6",
    ruleId: "html-injection",
    buggy: false,
    note: "sanitize한 뒤 insertAdjacentHTML",
    code: `export async function appendComments(list: HTMLUListElement, postId: string) {
  const comments: Comment[] = await fetch(\`/api/posts/\${postId}/comments\`).then((r) => r.json());
  for (const comment of comments) {
    const safe = DOMPurify.sanitize(\`<li><b>\${comment.author}</b> \${comment.text}</li>\`);
    list.insertAdjacentHTML("beforeend", safe);
  }
}`,
  },

  // ── unhandled-promise ──────────────────────────────────────
  {
    id: "HC1",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "로딩 실패 시 catch 없음 (영원히 로딩)",
    code: `export function useDraws(): Draw[] | null {
  const [draws, setDraws] = useState<Draw[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadDrawsClient().then((loaded) => {
      if (!cancelled) setDraws(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return draws;
}`,
  },
  {
    id: "HC2",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "버튼 클릭에서 then만 있고 catch 없음",
    code: `export function InstallButton({ install, dismiss }: { install: () => Promise<boolean>; dismiss: () => void }) {
  return (
    <button type="button" onClick={() => install().then((accepted) => accepted && dismiss())}>
      홈 화면에 추가
    </button>
  );
}`,
  },
  {
    id: "HC3",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "then/catch + isCurrent 가드",
    code: `export function useStaticJson<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    load<T>(path)
      .then((loaded) => isCurrent && setData(loaded))
      .catch(() => isCurrent && setFailed(true));
    return () => {
      isCurrent = false;
    };
  }, [path]);
  return failed ? "error" : data;
}`,
  },
  {
    id: "HC4",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "캐시에서 실패 시 삭제하고 promise를 반환 (호출부가 처리)",
    code: `const requests = new Map<string, Promise<unknown>>();

export function load<T>(path: string): Promise<T> {
  let request = requests.get(path) as Promise<T> | undefined;
  if (!request) {
    request = fetch(path).then((response) => {
      if (!response.ok) throw new Error(\`\${path} \${response.status}\`);
      return response.json() as Promise<T>;
    });
    request.catch(() => requests.delete(path));
    requests.set(path, request);
  }
  return request;
}`,
  },
  {
    id: "HC5",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "void로 결과를 버림",
    code: `export function DraftEditor({ saveDraft }: { saveDraft: (text: string) => Promise<void> }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => {
      void saveDraft(text);
    }, 800);
    return () => clearTimeout(timer);
  }, [text, saveDraft]);
  return <textarea value={text} onChange={(event) => setText(event.target.value)} />;
}`,
  },
  {
    id: "HC6",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "실패를 의도적으로 무시하는 catch",
    code: `export function requestAlertCheck() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((registration) => registration.active?.postMessage({ type: "check-alerts" }))
    .catch(() => {});
}`,
  },
  {
    id: "HC7",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "async 함수의 try 안에서 await 없는 then",
    code: `export async function refresh(store: Store) {
  try {
    await store.lock();
    fetchLatest().then((latest) => store.replace(latest));
  } catch (error) {
    store.markFailed(error);
  } finally {
    store.unlock();
  }
}`,
  },
  {
    id: "HC8",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "try 안에서 then 체인을 await",
    code: `export async function refresh(store: Store) {
  try {
    const latest = await fetchLatest().then((response) => response.items);
    store.replace(latest);
  } catch (error) {
    store.markFailed(error);
  }
}`,
  },
];
