export interface JsonChatRequest {
  model: string;
  system: string;
  user: string;
  schema: object;
  temperature: number;
  contextTokens?: number;
}

export interface JsonChatResult<T> {
  data: T;
  elapsedMs: number;
}

/** 모델이 쓸 만한 답을 내지 못한 경우 (출력 폭주, 잘림, JSON 깨짐, 시간 초과) */
export class InvalidModelOutputError extends Error {}

const DEFAULT_BASE_URL = "http://localhost:11434";
const DEFAULT_CONTEXT_TOKENS = 8192;
/** 판정 하나에 필요한 출력은 100토큰 안팎이다. 이를 넘으면 폭주로 본다. */
const MAX_OUTPUT_TOKENS = 512;
const REQUEST_TIMEOUT_MS = 90_000;

/** 출력 형식을 JSON 스키마로 강제해 로컬 모델을 호출한다. 추론(thinking) 출력은 끈다. */
export async function chatJson<T>(
  request: JsonChatRequest,
  baseUrl: string = DEFAULT_BASE_URL,
): Promise<JsonChatResult<T>> {
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: request.model,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      format: request.schema,
      stream: false,
      think: false,
      options: {
        temperature: request.temperature,
        num_ctx: request.contextTokens ?? DEFAULT_CONTEXT_TOKENS,
        num_predict: MAX_OUTPUT_TOKENS,
      },
    }),
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new InvalidModelOutputError(`응답 시간 초과 (${REQUEST_TIMEOUT_MS / 1000}초)`);
    }
    throw error;
  });

  if (!response.ok) {
    throw new Error(`로컬 모델 호출 실패 (${response.status}): ${await response.text()}`);
  }

  const body = (await response.json()) as { message: { content: string }; done_reason: string };
  if (body.done_reason === "length") {
    throw new InvalidModelOutputError(`출력이 ${MAX_OUTPUT_TOKENS}토큰을 넘어 잘림`);
  }

  return {
    data: parseJson<T>(body.message.content),
    elapsedMs: performance.now() - startedAt,
  };
}

function parseJson<T>(content: string): T {
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new InvalidModelOutputError("JSON 파싱 실패");
  }
}

/** 모델을 메모리에서 바로 내린다. 16GB 맥에서 리뷰가 끝난 뒤 다른 작업에 메모리를 돌려준다. */
export async function unloadModel(model: string, baseUrl: string = DEFAULT_BASE_URL): Promise<void> {
  await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, keep_alive: 0 }),
  });
}
