import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSource } from "../src/ast.ts";
import { detectDiscardedDebounce, findDiscardedDebounceSites } from "../src/discardedDebounce.ts";

function alarms(code: string) {
  return detectDiscardedDebounce(parseSource(code, "components/a.tsx")).map(({ kind, line }) => ({ kind, line }));
}

describe("discarded-debounce: 감싼 함수를 만들기만 하고 부르지 않는가", () => {
  it("useCallback 안에서 debounce를 부르고 버리면 경보 (commerce 9b4408c13c 이전)", () => {
    const code = `import debounce from "lodash.debounce";
const Layout = () => {
  const handleScroll = useCallback(() => {
    debounce(() => {
      setHasScrolled(window.pageYOffset > 0);
    }, 1);
  }, []);
  useEffect(() => {
    document.addEventListener("scroll", handleScroll);
  }, [handleScroll]);
};`;
    assert.deepEqual(alarms(code), [{ kind: "alarm", line: 4 }]);
  });

  it("useCallback이 debounce 결과를 돌려주기만 해도 경보, _.throttle도", () => {
    const code = `const onSearch = useCallback(() => _.throttle(search, 300), []);
const onType = React.useCallback(() => debounce(save, 500), [save]);
import { debounce } from "lodash-es";`;
    assert.deepEqual(alarms(code), [
      { kind: "alarm", line: 1 },
      { kind: "alarm", line: 2 },
    ]);
  });

  it("돌려받은 함수를 보관하거나 부르면 조용하다", () => {
    const code = `const debounced = useMemo(() => debounce(search, 300), [search]);
const onSearch = useCallback(debounce(search, 300), []);
const ref = useRef(debounce(save, 500));
const handler = debounce(save, 500);
debounce(save, 500)();
function make() { return debounce(save, 500); }
useCallback(() => { debounced(); }, [debounced]);
useEffect(() => () => debounced.cancel(), [debounced]);`;
    assert.deepEqual(alarms(code), []);
  });

  it("같은 이름의 다른 API는 보지 않는다 (Angular 폼의 debounce(path, ms), 알 수 없는 출처에 함수가 아닌 인자)", () => {
    const code = `import { debounce, required } from "@angular/forms/signals";
form(model, (path) => {
  debounce(path.username, 300);
  required(path.username);
});
import { throttle } from "@/lib/rate";
throttle(queue, 5);`;
    assert.deepEqual(alarms(code), []);
  });

  it("출처를 몰라도 함수 리터럴을 감싸면 본다", () => {
    assert.deepEqual(alarms(`import { debounce } from "@/lib/utils";
useCallback(() => { debounce(() => save(), 300); }, []);`), [{ kind: "alarm", line: 2 }]);
  });

  it("debounce가 아닌 함수는 보지 않는다", () => {
    assert.deepEqual(alarms(`useCallback(() => { save(); debounceHint(); }, []);`), []);
  });

  it("경보마다 지점이 하나씩 있다 (보고·무시 주석이 지점에 붙는다)", () => {
    const sites = findDiscardedDebounceSites(parseSource(`useCallback(() => { debounce(() => f(), 1); }, []);`, "a.tsx"));
    assert.deepEqual(sites.map((site) => site.startLine), [1]);
  });
});
