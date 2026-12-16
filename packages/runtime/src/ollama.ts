export interface JsonChatRequest {
  model: string;
  system: string;
  user: string;
  schema: object;
  temperature: number;
  contextTokens?: number;
  /** 출력 한도. 판정은 짧아 기본 512, 리뷰 의견처럼 긴 답은 늘린다 */
  maxTokens?: number;
}

export interface JsonChatResult<T> {
  data: T;
  elapsedMs: number;
}

/** 모델이 쓸 만한 답을 내지 못한 경우 (출력 폭주, 잘림, JSON 깨짐, 시간 초과) */
export class InvalidModelOutputError extends Error {}

/** 모델 서버에 닿지 않는다: 꺼져 있거나 주소가 틀렸다. 화면 문장은 CLI가 언어에 맞춰 만든다 */
export class ModelUnavailableError extends Error {
  readonly baseUrl: string;

  constructor(baseUrl: string) {
    super(`Cannot reach the model server at ${baseUrl}`);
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

/**
 * 모델 서버의 API 방식. 주소가 `/v1`로 끝나면 OpenAI 호환 서버(LM Studio, llama.cpp server, vLLM, Ollama의 /v1),
 * 아니면 Ollama.
 */
export type ServerApi = "ollama" | "openai";

export function serverApi(baseUrl: string): ServerApi {
  return /\/v1\/?$/.test(baseUrl) ? "openai" : "ollama";
}

/** 쓸 모델 서버: setModelServer → MANGBO_SERVER → OLLAMA_HOST → 이 머신의 Ollama */
let configuredServer: string | undefined;

export function setModelServer(url: string | undefined): void {
  configuredServer = url?.trim().replace(/\/$/, "") || undefined;
}

export function modelServer(): string {
  return configuredServer ?? (process.env.MANGBO_SERVER?.trim().replace(/\/$/, "") || ollamaBaseUrl());
}

/** OpenAI 호환 서버에 키가 필요하면 (vLLM --api-key 등) */
function authHeaders(): Record<string, string> {
  const key = process.env.MANGBO_API_KEY?.trim();
  return key ? { authorization: `Bearer ${key}` } : {};
}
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
export async function chatJson<T>(request: JsonChatRequest, baseUrl: string = modelServer()): Promise<JsonChatResult<T>> {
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

/** Ollama /api/chat 요청 본문 */
function ollamaBody(request: JsonChatRequest): object {
  return {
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
        num_predict: request.maxTokens ?? MAX_OUTPUT_TOKENS,
      },
  };
}

/**
 * 추론(thinking)을 끄는 필드: Ollama는 reasoning_effort, llama.cpp·vLLM은 chat_template_kwargs.
 * 켜 두면 추론이 출력 한도를 다 써 답이 잘린다.
 */
const NO_THINKING = { reasoning_effort: "none", chat_template_kwargs: { enable_thinking: false } };

/** OpenAI 호환 /chat/completions 요청 본문: JSON 스키마로 출력 형식을 강제한다 */
function openAiBody(request: JsonChatRequest, noThinking: boolean): object {
  return {
    ...(noThinking ? NO_THINKING : {}),
    model: request.model,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.user },
    ],
    temperature: request.temperature,
    max_tokens: request.maxTokens ?? MAX_OUTPUT_TOKENS,
    stream: false,
    response_format: { type: "json_schema", json_schema: { name: "mangbo", schema: request.schema } },
  };
}

async function requestOnce<T>(request: JsonChatRequest, baseUrl: string, noThinking = true): Promise<JsonChatResult<T>> {
  const startedAt = performance.now();
  const openAi = serverApi(baseUrl) === "openai";
  const response = await fetch(openAi ? `${baseUrl}/chat/completions` : `${baseUrl}/api/chat`, {
    method: "POST",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { "content-type": "application/json", ...(openAi ? authHeaders() : {}) },
    body: JSON.stringify(openAi ? openAiBody(request, noThinking) : ollamaBody(request)),
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new InvalidModelOutputError(`응답 시간 초과 (${REQUEST_TIMEOUT_MS / 1000}초)`);
    }
    throw new ModelUnavailableError(baseUrl);
  });

  // 추론 끄는 필드를 모르는 서버: 그 필드 없이 한 번 더 묻는다
  if (openAi && noThinking && response.status === 400) return requestOnce<T>(request, baseUrl, false);
  if (response.status >= 500) {
    throw new ModelServerError(`로컬 모델 서버 오류 (${response.status}): ${await response.text()}`);
  }
  if (!response.ok) {
    throw new Error(`로컬 모델 호출 실패 (${response.status}): ${await response.text()}`);
  }

  const { content, truncated } = openAi ? await openAiContent(response) : await ollamaContent(response);
  if (truncated) {
    throw new InvalidModelOutputError(`출력이 ${request.maxTokens ?? MAX_OUTPUT_TOKENS}토큰을 넘어 잘림`);
  }

  return {
    data: parseJson<T>(content),
    elapsedMs: performance.now() - startedAt,
  };
}

interface ModelContent {
  content: string;
  truncated: boolean;
}

async function ollamaContent(response: Response): Promise<ModelContent> {
  const body = (await response.json()) as { message: { content: string }; done_reason: string };
  return { content: body.message.content, truncated: body.done_reason === "length" };
}

async function openAiContent(response: Response): Promise<ModelContent> {
  const body = (await response.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
  const choice = body.choices?.[0];
  return { content: choice?.message?.content ?? "", truncated: choice?.finish_reason === "length" };
}

function parseJson<T>(content: string): T {
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new InvalidModelOutputError("JSON 파싱 실패");
  }
}

/**
 * 모델을 메모리에서 바로 내린다. 16GB 맥에서 리뷰가 끝난 뒤 다른 작업에 메모리를 돌려준다.
 * OpenAI 호환 서버에는 내리는 API가 없다: 서버 설정을 따른다.
 */
export async function unloadModel(model: string, baseUrl: string = modelServer()): Promise<void> {
  if (serverApi(baseUrl) === "openai") return;
  await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, keep_alive: 0 }),
    signal: AbortSignal.timeout(10_000),
  });
}

/** 서버에 있는 모델 이름 목록. 서버에 닿지 않으면 ModelUnavailableError */
export async function installedModels(baseUrl: string = modelServer()): Promise<string[]> {
  return [...(await installedModelSizes(baseUrl)).keys()];
}

/**
 * 서버에 있는 모델과 파일 크기(바이트). OpenAI 호환 서버는 크기를 알려 주지 않아 0.
 * 서버에 닿지 않으면 ModelUnavailableError
 */
export async function installedModelSizes(baseUrl: string = modelServer()): Promise<Map<string, number>> {
  const openAi = serverApi(baseUrl) === "openai";
  const response = await fetch(openAi ? `${baseUrl}/models` : `${baseUrl}/api/tags`, {
    headers: openAi ? authHeaders() : {},
    signal: AbortSignal.timeout(5_000),
  }).catch(() => {
    throw new ModelUnavailableError(baseUrl);
  });
  if (!response.ok) throw new ModelUnavailableError(baseUrl);
  if (openAi) {
    const body = (await response.json()) as { data?: { id: string }[] };
    return new Map((body.data ?? []).map((model) => [model.id, 0]));
  }
  const body = (await response.json()) as { models: { name: string; size?: number }[] };
  return new Map(body.models.map((model) => [model.name, model.size ?? 0]));
}

/**
 * 이 머신에서 돌리기엔 큰 모델인가. 모델 서버는 모델 파일 크기에 문맥(8K)·실행 버퍼로 1~2GB를 더 잡는다.
 * 16GB 맥에서 9.3GB 모델(qwen3:14b)은 서버가 11GB를 잡아 화면이 멈췄고, 7.6GB(qwen3.5:9b)는 괜찮았다.
 * 그래서 메모리의 절반을 넘는 모델이면 경고한다. 크기를 모르면(0) 경고하지 않는다
 */
export function tooBigForMemory(modelBytes: number, totalMemoryBytes: number): boolean {
  return modelBytes > 0 && modelBytes > totalMemoryBytes / 2;
}
