/**
 * 공개 저장소의 버그 수정 커밋. 수정 직전 코드에서 망보가 고친 줄을 경보하는지 잰다.
 * 커밋 메시지로 후보를 찾고 diff를 읽어 망보 규칙 범위에 드는 것만 골랐다 (2026-12-14).
 * 코드는 복사하지 않고 측정할 때 저장소에서 받는다.
 */
export interface FixCase {
  id: string;
  /** GitHub owner/name */
  repo: string;
  /** 버그를 고친 커밋. 측정은 그 부모에서 한다 */
  commit: string;
  ruleId: string;
  note: string;
}

export const FIX_CASES: FixCase[] = [
  {
    id: "F1",
    repo: "TanStack/query",
    commit: "db79da70ede675b8f41c7b2227d0123cfdd14839",
    ruleId: "unhandled-promise",
    note: "persistQueryClientSubscribe calls persistQueryClientSave(props) without catching its rejection",
  },
  {
    id: "F2",
    repo: "TanStack/query",
    commit: "3c79861ab1bf00152ed1f8ae03934d90a131dcd1",
    ruleId: "unhandled-promise",
    note: "broadcast client: rejected postMessage promises are not handled",
  },
  {
    id: "F3",
    repo: "TanStack/query",
    commit: "4e1c4338a72f7384600bbda99e44bc1891695df4",
    ruleId: "unhandled-promise",
    note: "dehydration attaches then() to a pending query promise and leaves its rejection unhandled",
  },
  {
    id: "F4",
    repo: "dubinc/dub",
    commit: "73c6137bce3820070ed9bdf860cf9cfe13f35d9d",
    ruleId: "unhandled-promise",
    note: "invite teammates form stays in its loading state when the request fails",
  },
  {
    id: "F5",
    repo: "openstatusHQ/openstatus",
    commit: "43d9b2b9ef8ae1a98f9bdc8a9f86d6a3dfaa2dfb",
    ruleId: "open-redirect",
    note: "onboarding navigates to a callbackUrl from the URL without checking it (DOM-based XSS / open redirect)",
  },
  {
    id: "F6",
    repo: "formbricks/formbricks",
    commit: "6d088443900ced9c9be11760df57a62d0ed8c05c",
    ruleId: "effect-cleanup",
    note: "contact attribute effects schedule setTimeout without clearing it",
  },
  {
    id: "F7",
    repo: "mfts/papermark",
    commit: "e5f8742dca815af604ce598957a8830db6787fb4",
    ruleId: "effect-cleanup",
    note: "carousel effect subscribes to embla events without unsubscribing (memory leak)",
  },
];
