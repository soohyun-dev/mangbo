/**
 * 리뷰 의견 재현율: 공개 저장소의 작은 버그 수정 커밋을 거꾸로 보여 주면(버그가 "+" 줄로) 리뷰가 그 줄을 짚는가.
 * 커밋 메시지로 후보를 찾고 diff를 읽어, 바뀐 코드만 봐도 버그가 드러나는 것만 골랐다 (2026-12-17).
 * 코드는 복사하지 않고 측정할 때 저장소에서 받는다.
 */
export interface ReviewCase {
  id: string;
  /** GitHub owner/name */
  repo: string;
  /** 버그를 고친 커밋 */
  commit: string;
  note: string;
}

export const REVIEW_CASES: ReviewCase[] = [
  { id: "R1", repo: "vercel/ai-chatbot", commit: "62de89520ae66932516e34c73f9f9b0b66ea8b69", note: "an empty check that lets a whitespace-only message be sent" },
  { id: "R2", repo: "vercel/ai-chatbot", commit: "f326b47f6ee68532ac3c74672de7e6a4bb27d86e", note: "Enter submits while an IME composition is still in progress" },
  { id: "R3", repo: "vercel/ai-chatbot", commit: "95a2af2535bd152227aab9994b5add1f8937c46e", note: "a model id that does not exist in the provider ('artifacts-model')" },
  { id: "R4", repo: "vercel/commerce", commit: "8d4cc9a9a77c0cdd7ae478c190e7905d059a6637", note: "a webhook answers 200 for a missing or wrong secret" },
  { id: "R5", repo: "vercel/commerce", commit: "a5de9173e83037a9376a5463e3ac17880330cb5f", note: "a clsx object uses a quoted literal key instead of the variable's value" },
  { id: "R6", repo: "vercel/commerce", commit: "7c69341c45a1e80f5f4f5502b3fde8d838b81668", note: "a misspelled search link ('accesories')" },
  { id: "R7", repo: "vercel/commerce", commit: "7d62e7ce18337743f5e834c32cf6878e8fb4b617", note: "a color option check that misses other spellings and casing" },
  { id: "R8", repo: "vercel/commerce", commit: "0cfbe42d86ceb057c3f72b52b8edc408b2fe32a0", note: "ChevronRight.tsx defines a component named ChevronUp" },
  { id: "R9", repo: "vercel/ai-chatbot", commit: "19726fe7de08da78614d1d7fc2190871e67c2c45", note: "an at-bottom check with === where scrolling can overshoot" },
  { id: "R10", repo: "vercel/commerce", commit: "9b4408c13c4ed0aa6e99b5342e05d57f1fccb0ee", note: "useCallback wraps debounce in a function that returns nothing" },
  { id: "R11", repo: "react-hook-form/react-hook-form", commit: "29cdd0870119d5c5dd163906f539e0713e1f325f", note: "NaN is not treated as empty when valueAsNumber is set" },
  { id: "R12", repo: "react-hook-form/react-hook-form", commit: "9e185567c05d55f192a6184381a4be51fab6c189", note: "a truthiness check skips default values 0 and false" },
  { id: "R13", repo: "umami-software/umami", commit: "ce8c108fac67e39c5ca875390bdf1306071da292", note: "the team boards route calls getTeamPixels" },
  { id: "R14", repo: "umami-software/umami", commit: "af958b64625848513c7e7eb674e2264fa8afda55", note: "an inverted invalid-date check" },
  { id: "R15", repo: "umami-software/umami", commit: "5b97fb908aa867e0320a506923b334f47bdb6608", note: "spread filters override the event key in a query key" },
  { id: "R16", repo: "umami-software/umami", commit: "b58172c591640cbf7ea77ca3368c6218a2e9dc97", note: "objects with a null value are not filtered out" },
];
