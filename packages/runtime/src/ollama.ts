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

/** 로컬 모델 서버(Ollama)에 닿지 않는다: 꺼져 있거나 주소가 틀렸다 */
/** Ollama에 연결하지 못함. 화면 문장은 CLI가 언어에 맞춰 만든다 */
export class ModelUnavailableError extends Error {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    super(`Cannot reach Ollama at ${baseUrl}`);
    this.baseUrl = baseUrl;
  }
}

/**
 * Ollama 주소. Ollama와 같은 OLLAMA_HOST 환경변수를 따른다 ("127.0.0.1:11434", "http://gpu-box:11434", "0.0.0.0").
 * 없으면 이 머신의 기본 포트.
 */
export function ollamaBaseUrl(host = process.env.OLLAMA_HOST): string {
  const value = host?.trim();
  if (!value) return "http://localhost:11434";
  const withScheme = /^https?:\/\//.test(value) ? value : `http://${value}`;
  const url = new URL(withScheme);
  // 서버가 듣는 주소(0.0.0.0)는 접속할 주소가 아니다
  if (url.hostname === "0.0.0.0") url.hostname = "localhost";
  if (!url.port && !/^https?:\/\/[^/]+:\d+/.test(withScheme)) url.port = url.protocol === "https:" ? "" : "11434";
  return url.toString().replace(/\/$/, "");
}

const DEFAULT_BASE_URL = ollamaBaseUrl();
const DEFAULT_CONTEXT_TOKENS = 8192;
/** 판정 하나에 필요한 출력은 100토큰 안팎이다. 이를 넘으면 폭주로 본다. */
const MAX_OUTPUT_TOKENS = 512;
const REQUEST_TIMEOUT_MS = 90_000;
/** 모델 실행기가 죽으면(GPU 오류 등) Ollama가 다시 띄운다. 한 번 기다렸다 다시 묻는다. */
const SERVER_ERROR_RETRIES = 1;
const SERVER_ERROR_RETRY_DELAY_MS = 3_000;

/** 모델 서버 내부 오류 (5xx). 실행기 재시작으로 풀리는 일이 많아 다시 시도할 수 있다. */
class ModelServerError extends Error {}

/**
 * 출력 형식을 JSON 스키마로 강제해 로컬 모델을 호출한다. 추론(thinking) 출력은 끈다.
 * 서버 내부 오류는 한 번 다시 시도하고, 그래도 실패하면 무효 출력으로 본다 (경보하지 않는 쪽).
 * 서버에 닿지 않거나 모델이 없는 오류는 설정 문제이므로 그대로 던진다.
 */
export async function chatJson<T>(
  request: JsonChatRequest,
  baseUrl: string = DEFAULT_BASE_URL,
): Promise<JsonChatResult<T>> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestOnce<T>(request, baseUrl);
    } catch (error) {
      if (!(error instanceof ModelServerError)) throw error;
      if (attempt >= SERVER_ERROR_RETRIES) throw new InvalidModelOutputError(error.message);
      await new Promise((resolve) => setTimeout(resolve, SERVER_ERROR_RETRY_DELAY_MS));
    }
  }
}

async function requestOnce<T>(request: JsonChatRequest, baseUrl: string): Promise<JsonChatResult<T>> {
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
    throw new ModelUnavailableError(baseUrl);
  });

  if (response.status >= 500) {
    throw new ModelServerError(`로컬 모델 서버 오류 (${response.status}): ${await response.text()}`);
  }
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

/** 받아 둔 모델 이름 목록. 서버에 닿지 않으면 ModelUnavailableError */
export async function installedModels(baseUrl: string = DEFAULT_BASE_URL): Promise<string[]> {
  const response = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(5_000) }).catch(() => {
    throw new ModelUnavailableError(baseUrl);
  });
  const body = (await response.json()) as { models: { name: string }[] };
  return body.models.map((model) => model.name);
}
