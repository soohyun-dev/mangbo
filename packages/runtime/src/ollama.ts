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

const DEFAULT_BASE_URL = "http://localhost:11434";
const DEFAULT_CONTEXT_TOKENS = 8192;

/** 출력 형식을 JSON 스키마로 강제해 로컬 모델을 호출한다. 추론(thinking) 출력은 끈다. */
export async function chatJson<T>(
  request: JsonChatRequest,
  baseUrl: string = DEFAULT_BASE_URL,
): Promise<JsonChatResult<T>> {
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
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
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`로컬 모델 호출 실패 (${response.status}): ${await response.text()}`);
  }

  const body = (await response.json()) as { message: { content: string } };
  return {
    data: JSON.parse(body.message.content) as T,
    elapsedMs: performance.now() - startedAt,
  };
}
