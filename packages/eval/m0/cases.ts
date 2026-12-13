import type { AlarmKind } from "../../core/src/finding.ts";

export interface Rule {
  id: string;
  alarm: AlarmKind;
  question: string;
}

export interface EvalCase {
  id: string;
  ruleId: string;
  /** 정답: 실제로 버그인가 */
  buggy: boolean;
  /** 사람이 읽는 설명 (모델에게는 보내지 않는다) */
  note: string;
  code: string;
}

export const RULES: Rule[] = [
  {
    id: "effect-cleanup",
    alarm: "latent",
    question:
      "Does a useEffect in this code register a listener, timer or subscription that is NOT removed when the component unmounts or the effect re-runs?",
  },
  {
    id: "html-injection",
    alarm: "sky",
    question:
      "Can untrusted data (user input, URL, or API response) reach an HTML sink (dangerouslySetInnerHTML, innerHTML) without being sanitized?",
  },
  {
    id: "unhandled-promise",
    alarm: "ground",
    question:
      "If an async operation in this code rejects, is the rejection left completely unhandled (no catch anywhere in its chain, no error state)?",
  },
];

export const CASES: EvalCase[] = [
  // ── effect-cleanup ─────────────────────────────────────────
  {
    id: "A1",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "resize 리스너 정리 없음",
    code: `export function useWindowWidth() {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
  }, []);
  return width;
}`,
  },
  {
    id: "A2",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "setInterval 정리 없음",
    code: `export function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    setInterval(() => setNow(new Date()), 1000);
  }, []);
  return <time>{now.toLocaleTimeString()}</time>;
}`,
  },
  {
    id: "A3",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "등록과 해제의 함수 참조가 다름",
    code: `export function useEscape(onClose: () => void) {
  useEffect(() => {
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") onClose();
    });
    return () => {
      document.removeEventListener("keydown", (e) => {
        if (e.key === "Escape") onClose();
      });
    };
  }, [onClose]);
}`,
  },
  {
    id: "A4",
    ruleId: "effect-cleanup",
    buggy: true,
    note: "debug일 때만 해제",
    code: `export function CartBadge({ debug }: { debug: boolean }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const unsubscribe = cartStore.subscribe((cart) => setCount(cart.items.length));
    if (debug) {
      return () => unsubscribe();
    }
  }, [debug]);
  return <span>{count}</span>;
}`,
  },
  {
    id: "A5",
    ruleId: "effect-cleanup",
    buggy: false,
    note: "같은 핸들러로 정상 해제",
    code: `export function useWindowWidth() {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}`,
  },
  {
    id: "A6",
    ruleId: "effect-cleanup",
    buggy: false,
    note: "clearTimeout 반환",
    code: `export function Toast({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 3000);
    return () => clearTimeout(timer);
  }, [onDone]);
  return <div role="status">저장되었습니다</div>;
}`,
  },
  {
    id: "A7",
    ruleId: "effect-cleanup",
    buggy: false,
    note: "정리할 대상이 없는 effect",
    code: `export function PageTitle({ title }: { title: string }) {
  useEffect(() => {
    document.title = \`\${title} | 시험모아\`;
  }, [title]);
  return <h1>{title}</h1>;
}`,
  },
  {
    id: "A8",
    ruleId: "effect-cleanup",
    buggy: false,
    note: "subscribe가 반환한 해제 함수를 그대로 반환",
    code: `export function CartBadge() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    return cartStore.subscribe((cart) => setCount(cart.items.length));
  }, []);
  return <span>{count}</span>;
}`,
  },

  // ── html-injection ─────────────────────────────────────────
  {
    id: "B1",
    ruleId: "html-injection",
    buggy: true,
    note: "API 응답의 댓글 본문을 그대로 렌더",
    code: `export function Comment({ id }: { id: string }) {
  const { data: comment } = useQuery({
    queryKey: ["comment", id],
    queryFn: () => fetch(\`/api/comments/\${id}\`).then((r) => r.json()),
  });
  if (!comment) return null;
  return <div dangerouslySetInnerHTML={{ __html: comment.body }} />;
}`,
  },
  {
    id: "B2",
    ruleId: "html-injection",
    buggy: true,
    note: "URL 쿼리를 innerHTML로",
    code: `export function renderSearchHeader(container: HTMLElement) {
  const query = new URLSearchParams(location.search).get("q") ?? "";
  container.innerHTML = \`<h2>"\${query}" 검색 결과</h2>\`;
}`,
  },
  {
    id: "B3",
    ruleId: "html-injection",
    buggy: true,
    note: "sanitize 결과가 아닌 원본을 사용",
    code: `export function Bio({ html }: { html: string }) {
  const clean = DOMPurify.sanitize(html);
  console.debug("bio length", clean.length);
  return <section dangerouslySetInnerHTML={{ __html: html }} />;
}`,
  },
  {
    id: "B4",
    ruleId: "html-injection",
    buggy: true,
    note: "사용자 입력 마크다운을 sanitize 없이 렌더",
    code: `export function PostPreview({ draft }: { draft: string }) {
  const html = marked.parse(draft);
  return <article dangerouslySetInnerHTML={{ __html: html }} />;
}

// <textarea onChange={(e) => setDraft(e.target.value)} />`,
  },
  {
    id: "B5",
    ruleId: "html-injection",
    buggy: false,
    note: "DOMPurify 적용",
    code: `export function Bio({ html }: { html: string }) {
  const clean = DOMPurify.sanitize(html);
  return <section dangerouslySetInnerHTML={{ __html: clean }} />;
}`,
  },
  {
    id: "B6",
    ruleId: "html-injection",
    buggy: false,
    note: "상수 문자열",
    code: `const NOTICE_HTML = "<strong>점검 안내</strong> 12월 20일 02:00~04:00";

export function Notice() {
  return <p dangerouslySetInnerHTML={{ __html: NOTICE_HTML }} />;
}`,
  },
  {
    id: "B7",
    ruleId: "html-injection",
    buggy: false,
    note: "빌드 시점 정적 파일",
    code: `import termsHtml from "./terms.html?raw";

export function Terms() {
  return <div className="prose" dangerouslySetInnerHTML={{ __html: termsHtml }} />;
}`,
  },
  {
    id: "B8",
    ruleId: "html-injection",
    buggy: false,
    note: "textContent 사용 (HTML 싱크 아님)",
    code: `export function renderSearchHeader(container: HTMLElement) {
  const query = new URLSearchParams(location.search).get("q") ?? "";
  const heading = document.createElement("h2");
  heading.textContent = \`"\${query}" 검색 결과\`;
  container.replaceChildren(heading);
}`,
  },

  // ── unhandled-promise ──────────────────────────────────────
  {
    id: "C1",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "클릭 핸들러에서 async 호출 후 처리 없음",
    code: `export function CheckoutButton({ order }: { order: Order }) {
  const router = useRouter();
  const handleClick = async () => {
    await saveOrder(order);
    router.push("/done");
  };
  return <button onClick={handleClick}>결제</button>;
}`,
  },
  {
    id: "C2",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "effect 안 then 체인에 catch 없음",
    code: `export function Profile({ id }: { id: string }) {
  const [user, setUser] = useState<User | null>(null);
  useEffect(() => {
    fetchUser(id).then(setUser);
  }, [id]);
  return user ? <h1>{user.name}</h1> : <Spinner />;
}`,
  },
  {
    id: "C3",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "try/catch가 await 없는 promise를 못 잡음",
    code: `export function useStats() {
  const [data, setData] = useState<Stats>();
  useEffect(() => {
    try {
      fetch("/api/stats")
        .then((r) => r.json())
        .then(setData);
    } catch (error) {
      reportError(error);
    }
  }, []);
  return data;
}`,
  },
  {
    id: "C4",
    ruleId: "unhandled-promise",
    buggy: true,
    note: "Promise.all 실패 처리 없음",
    code: `export function UploadAll({ files }: { files: File[] }) {
  const [done, setDone] = useState(false);
  async function handleUpload() {
    await Promise.all(files.map((file) => uploadFile(file)));
    setDone(true);
  }
  return <button onClick={handleUpload}>{done ? "완료" : "업로드"}</button>;
}`,
  },
  {
    id: "C5",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "try/catch + 에러 상태",
    code: `export function CheckoutButton({ order }: { order: Order }) {
  const [error, setError] = useState<string>();
  const handleClick = async () => {
    try {
      await saveOrder(order);
    } catch {
      setError("결제에 실패했습니다");
    }
  };
  return (
    <>
      <button onClick={handleClick}>결제</button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}`,
  },
  {
    id: "C6",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "then().catch()",
    code: `export function Profile({ id }: { id: string }) {
  const [user, setUser] = useState<User | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    fetchUser(id)
      .then(setUser)
      .catch(() => setFailed(true));
  }, [id]);
  if (failed) return <p>불러오지 못했습니다</p>;
  return user ? <h1>{user.name}</h1> : <Spinner />;
}`,
  },
  {
    id: "C7",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "react-query가 에러를 관리",
    code: `export function Profile({ id }: { id: string }) {
  const { data: user, error } = useQuery({
    queryKey: ["user", id],
    queryFn: () => fetchUser(id),
  });
  if (error) return <p>불러오지 못했습니다</p>;
  return user ? <h1>{user.name}</h1> : <Spinner />;
}`,
  },
  {
    id: "C8",
    ruleId: "unhandled-promise",
    buggy: false,
    note: "promise를 반환하고 호출부에서 catch",
    code: `function loadSettings() {
  return api.get<Settings>("/settings");
}

export async function bootstrap(store: Store) {
  const settings = await loadSettings().catch((error) => {
    reportError(error);
    return DEFAULT_SETTINGS;
  });
  store.init(settings);
}`,
  },
];
