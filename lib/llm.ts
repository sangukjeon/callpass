// LLM 제공사 교체 지점은 이 파일 한 곳이다.
// - 콜패스는 제공사 중립 형식(ChatItem)으로 대화를 저장하고, 여기서 각 제공사 형식으로 바꾼다.
// - LLM 은 도구를 "요청"만 한다. 실행은 lib/call-engine.ts → lib/policy.ts 판정 → lib/executor.ts.
//
// 선택 규칙 (LLM_PROVIDER):
//   anthropic | openai | gemini | demo
//   — 비우면 ANTHROPIC_API_KEY → OPENAI_API_KEY → GEMINI_API_KEY → demo 순서로 자동 선택.
//
// 비밀값: 모든 LLMError 메시지는 redactSecrets() 를 거친다 (키가 오류 메시지·로그·통화 기록에 남지 않게).
import Anthropic from "@anthropic-ai/sdk";
import type { ChatItem, ToolCall } from "./types";
import type { ToolDefinition } from "./tools";
import { DemoProvider } from "./demo-agent";

export interface ChatParams {
  system: string;
  history: ChatItem[];
  tools: readonly ToolDefinition[];
  /** 데모 제공사가 쓰는 보조 정보 (실제 LLM 은 system 프롬프트로 전달받음) */
  meta: { today: string; storeName: string };
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  raw?: { provider: string; content: unknown };
}

/** 사진 인식용 이미지 (매장 세팅 /setup) */
export interface VisionImage {
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: Uint8Array;
}

export interface ExtractJsonParams {
  system: string;
  prompt: string;
  images: VisionImage[];
  /** 구조화 출력 JSON 스키마 (모든 객체 additionalProperties:false) */
  schema: Record<string, unknown>;
  schemaName: string;
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  chat(params: ChatParams): Promise<ChatResponse>;
  /** 이미지 → JSON 추출. 지원하지 않는 제공사(데모)는 정의하지 않는다 */
  extractJson?(params: ExtractJsonParams): Promise<unknown>;
}

const toBase64 = (data: Uint8Array) => Buffer.from(data).toString("base64");

// ---------------------------------------------------------------------------
// 비밀값 가리기 — 제공사가 돌려준 오류 문구에 키가 섞여 와도 밖으로 내보내지 않는다
// ---------------------------------------------------------------------------
const SECRET_ENV_NAMES = ["GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"] as const;
const MASK = "[가려짐]";
const SECRET_PATTERNS: [RegExp, string][] = [
  [/AIza[0-9A-Za-z_-]{30,}/g, MASK], // Google API 키
  [/sk-[A-Za-z0-9_-]{16,}/g, MASK], // OpenAI·Anthropic 형식 키 (sk-ant- 포함)
  [/([?&](?:key|api_key|apikey)=)[^&\s"']+/gi, `$1${MASK}`], // 주소에 붙은 키
  [/(bearer\s+)[A-Za-z0-9._~+\/=-]{12,}/gi, `$1${MASK}`],
  [/(x-(?:goog-)?api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, `$1${MASK}`],
];

/** 오류 문구에서 키를 지운다. 환경 변수에 든 실제 값 + 알려진 키 모양 둘 다 본다. */
export function redactSecrets(text: string, extra: readonly (string | undefined)[] = []): string {
  let out = String(text);
  const values = [...SECRET_ENV_NAMES.map((n) => process.env[n]), ...extra]
    .map((v) => v?.trim())
    .filter((v): v is string => !!v && v.length >= 8);
  for (const v of values) out = out.split(v).join(MASK);
  for (const [re, rep] of SECRET_PATTERNS) out = out.replace(re, rep);
  return out;
}

export class LLMError extends Error {
  constructor(
    message: string,
    readonly provider: string,
  ) {
    super(redactSecrets(message));
    this.name = "LLMError";
  }
}

/** 제공사가 도구 호출 id 를 주지 않거나 빈 문자열일 때 콜패스가 붙이는 id */
function localToolCallId(prefix: string, index: number): string {
  return `${prefix}${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}_${index}`;
}

// ---------------------------------------------------------------------------
// Anthropic (Claude)
// ---------------------------------------------------------------------------
export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

type Effort = "low" | "medium" | "high";

/** 중립 기록 → Anthropic messages. 같은 제공사가 만든 assistant 응답은 원본 블록을 그대로 재전송한다
 *  (사고 블록 보존 규칙: 이전 턴을 고치지 않고 그대로 이어 붙여야 함). */
export function toAnthropicMessages(history: ChatItem[]): Anthropic.Beta.BetaMessageParam[] {
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const item of history) {
    if (item.role === "user") {
      out.push({ role: "user", content: item.text });
    } else if (item.role === "assistant") {
      if (item.raw?.provider === "anthropic" && Array.isArray(item.raw.content)) {
        out.push({ role: "assistant", content: item.raw.content as Anthropic.Beta.BetaContentBlockParam[] });
        continue;
      }
      const content: Anthropic.Beta.BetaContentBlockParam[] = [];
      if (item.text) content.push({ type: "text", text: item.text });
      for (const tc of item.toolCalls) {
        content.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.args });
      }
      if (content.length === 0) content.push({ type: "text", text: "..." });
      out.push({ role: "assistant", content });
    } else {
      out.push({
        role: "user",
        content: item.results.map((r) => ({
          type: "tool_result" as const,
          tool_use_id: r.id,
          content: r.content,
          ...(r.isError ? { is_error: true } : {}),
        })),
      });
    }
  }
  return out;
}

export function toAnthropicTools(tools: readonly ToolDefinition[]): Anthropic.Beta.BetaTool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Beta.BetaTool.InputSchema,
  }));
}

export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(
    readonly model: string,
    private effort: Effort,
    /** 테스트용 주입 (예: 가짜 fetch). 운영에서는 비워 두면 ANTHROPIC_API_KEY 환경 변수를 쓴다 */
    clientOptions: ConstructorParameters<typeof Anthropic>[0] = {},
  ) {
    this.client = new Anthropic({ timeout: 60_000, maxRetries: 1, ...clientOptions });
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const supportsBinding = /claude-(opus-5|sonnet-5|haiku-5|fable|mythos)/.test(this.model);
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 8000,
        system: params.system,
        tools: toAnthropicTools(params.tools),
        messages: toAnthropicMessages(params.history),
        output_config: { effort: this.effort },
        thinking: supportsBinding
          ? { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } }
          : { type: "adaptive" },
        // 정책상 거절 시 서버가 기본 대체 모델로 재시도 (지원하지 않는 모델이면 무시됨)
        fallbacks: "default",
        betas: supportsBinding
          ? ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"]
          : ["server-side-fallback-2026-07-01"],
      });
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        throw new LLMError(`Anthropic API 오류 ${err.status ?? ""}: ${err.message}`, this.name);
      }
      throw new LLMError(`Anthropic 호출 실패: ${(err as Error).message}`, this.name);
    }
    if (res.stop_reason === "refusal") throw new LLMError("모델이 응답을 거절했습니다", this.name);
    if (res.stop_reason === "max_tokens") throw new LLMError("응답 길이 한도 초과", this.name);

    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    const toolCalls: ToolCall[] = res.content
      .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
      .map((b) => ({ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> }));
    return { text, toolCalls, raw: { provider: this.name, content: res.content } };
  }

  async extractJson(params: ExtractJsonParams): Promise<unknown> {
    let res: Anthropic.Beta.BetaMessage;
    try {
      res = await this.client.beta.messages.create(
        {
          model: this.model,
          max_tokens: 16000,
          system: params.system,
          messages: [
            {
              role: "user",
              content: [
                ...params.images.map((img) => ({
                  type: "image" as const,
                  source: { type: "base64" as const, media_type: img.mediaType, data: toBase64(img.data) },
                })),
                { type: "text" as const, text: params.prompt },
              ],
            },
          ],
          // 사진 인식은 정확도가 중요해 통화보다 한 단계 높은 effort
          output_config: { effort: "medium", format: { type: "json_schema", schema: params.schema } },
          fallbacks: "default",
          betas: ["server-side-fallback-2026-07-01"],
        },
        { timeout: 90_000 },
      );
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        throw new LLMError(`Anthropic API 오류 ${err.status ?? ""}: ${err.message}`, this.name);
      }
      throw new LLMError(`Anthropic 호출 실패: ${(err as Error).message}`, this.name);
    }
    if (res.stop_reason === "refusal") throw new LLMError("모델이 응답을 거절했습니다", this.name);
    if (res.stop_reason === "max_tokens") throw new LLMError("응답 길이 한도 초과", this.name);
    const text = res.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    try {
      return JSON.parse(text);
    } catch {
      throw new LLMError("인식 결과(JSON)를 해석하지 못했습니다", this.name);
    }
  }
}

// ---------------------------------------------------------------------------
// OpenAI 호환 Chat Completions (선택). 다른 함수 호출 지원 LLM 으로 바꿀 때의 예시 어댑터.
// ---------------------------------------------------------------------------
export const OPENAI_DEFAULT_MODEL = "gpt-4.1-mini";

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export function toOpenAIMessages(system: string, history: ChatItem[]): OpenAIMessage[] {
  const out: OpenAIMessage[] = [{ role: "system", content: system }];
  for (const item of history) {
    if (item.role === "user") out.push({ role: "user", content: item.text });
    else if (item.role === "assistant") {
      out.push({
        role: "assistant",
        content: item.text || null,
        ...(item.toolCalls.length
          ? {
              tool_calls: item.toolCalls.map((tc) => ({
                id: tc.id,
                type: "function" as const,
                function: { name: tc.name, arguments: JSON.stringify(tc.args) },
              })),
            }
          : {}),
      });
    } else {
      for (const r of item.results) out.push({ role: "tool", tool_call_id: r.id, content: r.content });
    }
  }
  return out;
}

class OpenAIProvider implements LLMProvider {
  readonly name = "openai";
  constructor(readonly model: string) {}

  async chat(params: ChatParams): Promise<ChatResponse> {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new LLMError("OPENAI_API_KEY 가 없습니다", this.name);
    const base = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
    let data: {
      choices?: {
        message?: {
          content?: string | null;
          tool_calls?: { id?: string; function: { name: string; arguments: string } }[];
        };
      }[];
      error?: { message?: string };
    };
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: this.model,
          messages: toOpenAIMessages(params.system, params.history),
          tools: params.tools.map((t) => ({
            type: "function",
            function: { name: t.name, description: t.description, parameters: t.parameters },
          })),
        }),
        signal: AbortSignal.timeout(60_000),
      });
      data = await res.json();
      if (!res.ok) throw new Error(data.error?.message ?? `HTTP ${res.status}`);
    } catch (err) {
      throw new LLMError(`OpenAI 호출 실패: ${(err as Error).message}`, this.name);
    }
    const msg = data.choices?.[0]?.message ?? {};
    const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc, i) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        args = { __invalid_json: tc.function.arguments };
      }
      // 일부 OpenAI 호환 서버는 id 를 비워 보낸다 → 결과를 짝지을 수 있게 콜패스가 id 를 만든다
      return { id: tc.id?.trim() || localToolCallId("cpo_", i), name: tc.function.name, args };
    });
    return { text: (msg.content ?? "").trim(), toolCalls };
  }

  async extractJson(params: ExtractJsonParams): Promise<unknown> {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new LLMError("OPENAI_API_KEY 가 없습니다", this.name);
    const base = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: "system", content: params.system },
            {
              role: "user",
              content: [
                { type: "text", text: params.prompt },
                ...params.images.map((img) => ({
                  type: "image_url",
                  image_url: { url: `data:${img.mediaType};base64,${toBase64(img.data)}` },
                })),
              ],
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: { name: params.schemaName, schema: params.schema, strict: true },
          },
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message ?? `HTTP ${res.status}`);
      return JSON.parse(data.choices?.[0]?.message?.content ?? "");
    } catch (err) {
      throw new LLMError(`OpenAI 사진 인식 실패: ${(err as Error).message}`, this.name);
    }
  }
}

// ---------------------------------------------------------------------------
// Google Gemini (네이티브 generateContent API, 무료 등급 Google AI Studio 키로 사용 가능)
// - 요청 형식은 공식 SDK @google/genai 3.6.1 의 타입·기본값으로 확인했다
//   (주소 v1, 키는 x-goog-api-key 머리글 — 주소(?key=)에 붙이지 않는다).
// - 모델이 함께 돌려준 thoughtSignature 를 잃으면 다음 요청이 거절되므로,
//   assistant 응답은 받은 parts 를 그대로 raw 에 저장했다가 그대로 다시 보낸다.
// ---------------------------------------------------------------------------
export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1";
/** Gemini 가 도구 호출 id 를 주지 않았을 때 콜패스가 만든 id 의 접두사 (다시 보낼 때는 id 를 빼고 이름·순서로 짝짓는다) */
const GEMINI_LOCAL_ID = "cpg_";

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
}
export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}
interface GeminiResponse {
  candidates?: { content?: { role?: string; parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string; details?: { reason?: string }[] };
}

const isGeminiId = (id: string) => !!id && !id.startsWith(GEMINI_LOCAL_ID);

/** 도구 결과(JSON 문자열) → functionResponse.response (객체여야 함) */
function toGeminiFunctionResponse(content: string, isError?: boolean): Record<string, unknown> {
  let value: unknown = content;
  try {
    value = JSON.parse(content);
  } catch {
    /* 글자 그대로 보낸다 */
  }
  return isError ? { error: value } : { output: value };
}

/** 중립 기록 → Gemini contents. 같은 역할이 이어지면 한 덩어리로 합친다 (도구 결과 뒤 손님 말 등). */
export function toGeminiContents(history: ChatItem[]): GeminiContent[] {
  const out: GeminiContent[] = [];
  const push = (role: GeminiContent["role"], parts: GeminiPart[]) => {
    if (parts.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts: [...parts] });
  };
  for (const item of history) {
    if (item.role === "user") {
      push("user", [{ text: item.text }]);
    } else if (item.role === "assistant") {
      // Gemini 가 만든 응답은 thoughtSignature 를 포함해 받은 그대로 다시 보낸다
      if (item.raw?.provider === "gemini" && Array.isArray(item.raw.content) && item.raw.content.length > 0) {
        push("model", item.raw.content as GeminiPart[]);
        continue;
      }
      const parts: GeminiPart[] = [];
      if (item.text) parts.push({ text: item.text });
      for (const tc of item.toolCalls) {
        parts.push({ functionCall: { ...(isGeminiId(tc.id) ? { id: tc.id } : {}), name: tc.name, args: tc.args } });
      }
      push("model", parts.length > 0 ? parts : [{ text: "..." }]);
    } else {
      push(
        "user",
        item.results.map((r) => ({
          functionResponse: {
            ...(isGeminiId(r.id) ? { id: r.id } : {}),
            name: r.name,
            response: toGeminiFunctionResponse(r.content, r.isError),
          },
        })),
      );
    }
  }
  return out;
}

/** Gemini 가 받는 JSON Schema 키워드 (SDK 문서의 responseJsonSchema 지원 목록). 그 밖의 키워드는 뺀다. */
const GEMINI_SCHEMA_KEYS = new Set([
  "$id", "$defs", "$ref", "$anchor", "type", "format", "title", "description", "enum", "items",
  "prefixItems", "minItems", "maxItems", "minimum", "maximum", "anyOf", "oneOf", "properties",
  "additionalProperties", "required", "propertyOrdering",
]);
const SCHEMA_MAP_KEYS = new Set(["properties", "$defs"]);
const SCHEMA_SUB_KEYS = new Set(["items", "prefixItems", "anyOf", "oneOf", "additionalProperties"]);

export function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (!GEMINI_SCHEMA_KEYS.has(k)) continue;
    if (SCHEMA_MAP_KEYS.has(k) && v && typeof v === "object") {
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([n, sub]) => [n, toGeminiSchema(sub)]));
    } else if (SCHEMA_SUB_KEYS.has(k)) {
      out[k] = toGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function toGeminiTools(tools: readonly ToolDefinition[]) {
  return [
    {
      functionDeclarations: tools.map((t) => ({
        name: t.name,
        description: t.description,
        parametersJsonSchema: toGeminiSchema(t.parameters),
      })),
    },
  ];
}

const GEMINI_REFUSAL = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY"]);

/** 응답 → (parts, 글). 정상 종료(STOP)가 아니면 LLMError. */
function readGeminiCandidate(data: GeminiResponse, provider: string): { parts: GeminiPart[]; text: string } {
  const cand = data.candidates?.[0];
  if (!cand) {
    if (data.promptFeedback?.blockReason) {
      throw new LLMError(`모델이 요청을 거절했습니다 (${data.promptFeedback.blockReason})`, provider);
    }
    throw new LLMError("Gemini 응답이 비어 있습니다", provider);
  }
  const reason = cand.finishReason ?? "STOP";
  if (reason === "MAX_TOKENS") throw new LLMError("응답 길이 한도 초과", provider);
  if (GEMINI_REFUSAL.has(reason)) throw new LLMError(`모델이 응답을 거절했습니다 (${reason})`, provider);
  if (reason !== "STOP" && reason !== "FINISH_REASON_UNSPECIFIED") {
    throw new LLMError(`Gemini 응답이 정상적으로 끝나지 않았습니다 (${reason})`, provider);
  }
  const parts = Array.isArray(cand.content?.parts) ? cand.content.parts : [];
  const text = parts
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("")
    .trim();
  return { parts, text };
}

/** generateContent 응답 → 중립 ChatResponse. id 가 없거나 빈 도구 호출에는 콜패스 id 를 붙인다. */
export function parseGeminiResponse(data: GeminiResponse, provider = "gemini"): ChatResponse {
  const { parts, text } = readGeminiCandidate(data, provider);
  const toolCalls: ToolCall[] = [];
  for (const p of parts) {
    const fc = p.functionCall;
    if (!fc?.name) continue;
    const args = fc.args && typeof fc.args === "object" && !Array.isArray(fc.args) ? fc.args : {};
    toolCalls.push({ id: fc.id?.trim() || localToolCallId(GEMINI_LOCAL_ID, toolCalls.length), name: fc.name, args });
  }
  return { text, toolCalls, raw: { provider, content: parts } };
}

/** HTTP 오류를 쉬운 말로. 원문은 200자까지만, 키는 LLMError 가 가린다. */
export function geminiErrorMessage(status: number, body: GeminiResponse | null, model: string): string {
  const apiStatus = body?.error?.status ?? "";
  const detail = (body?.error?.message ?? "").replace(/\s+/g, " ").slice(0, 200);
  const keyProblem =
    /API[_ ]?KEY/i.test(detail) || (body?.error?.details ?? []).some((d) => /API_KEY/i.test(d?.reason ?? ""));
  if (status === 429 || apiStatus === "RESOURCE_EXHAUSTED") {
    return "Gemini 사용량 한도 초과(429) — 무료 등급의 분당·하루 요청 한도에 걸렸습니다. 잠시 후 다시 시도하세요";
  }
  if (keyProblem || status === 401) return `Gemini 키가 올바르지 않습니다(${status}). GEMINI_API_KEY 를 확인하세요`;
  if (status === 403) return `Gemini 사용 권한이 없습니다(403${apiStatus ? ` ${apiStatus}` : ""})`;
  if (status === 404) return `Gemini 모델 '${model}' 을(를) 찾지 못했습니다(404). LLM_MODEL 을 확인하세요`;
  if (status >= 500) return `Gemini 서버 오류(${status}) — 잠시 후 다시 시도하세요`;
  return `Gemini API 오류 ${status}${apiStatus ? ` ${apiStatus}` : ""}${detail ? `: ${detail}` : ""}`;
}

class GeminiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: GeminiResponse | null,
  ) {
    super(`HTTP ${status}`);
  }
  /** 형식·옵션 문제로 보이는 400 (키 문제는 제외) → 더 단순한 요청으로 한 번 더 시도할 만하다 */
  get compatProblem(): boolean {
    const msg = this.body?.error?.message ?? "";
    const reasons = (this.body?.error?.details ?? []).map((d) => d?.reason ?? "").join(" ");
    return this.status === 400 && !/API[_ ]?KEY/i.test(`${msg} ${reasons}`);
  }
}

export interface GeminiOptions {
  /** 비우면 GEMINI_API_KEY 환경 변수 */
  apiKey?: string;
  /** 테스트용 가짜 fetch */
  fetch?: typeof fetch;
  baseUrl?: string;
  /** 서버 오류(5xx)·연결 실패 때 한 번 다시 시도하기 전 기다리는 시간 */
  retryDelayMs?: number;
}

/** LLM_EFFORT → Gemini 생각 수준. 전화 응대는 빠른 응답이 중요해 기본(low)은 가장 빠른 MINIMAL 이다. */
const THINKING_LEVEL: Record<Effort, string> = { low: "MINIMAL", medium: "MEDIUM", high: "HIGH" };
/** 통화 한 번(LLM 호출 하나)의 응답 시간 한도. 넘기면 직원 연결로 넘긴다 */
export const GEMINI_CHAT_TIMEOUT_MS = 25_000;
/** 생각 수준 옵션을 받지 않는다고 확인된 모델 — 다음부터는 처음부터 빼고 보낸다 (재시도로 시간을 쓰지 않게) */
const noThinkingConfig = new Set<string>();

export class GeminiProvider implements LLMProvider {
  readonly name = "gemini";
  readonly model: string;

  constructor(
    model: string,
    private effort: Effort = "low",
    private opts: GeminiOptions = {},
  ) {
    this.model = model.replace(/^models\//, "");
  }

  /** thinkingLevel 은 Gemini 3 이후 모델만 받는다 (그 외 모델·받지 않는다고 확인된 모델에는 보내지 않음) */
  private get thinkingLevel(): string | null {
    if (noThinkingConfig.has(this.model)) return null;
    const m = /^gemini-(\d+)/.exec(this.model);
    if ((m && Number(m[1]) >= 3) || /^gemini-[a-z-]+-latest$/.test(this.model)) return THINKING_LEVEL[this.effort];
    return null;
  }

  private async post(body: unknown, timeoutMs: number): Promise<GeminiResponse> {
    const key = (this.opts.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
    if (!key) throw new LLMError("GEMINI_API_KEY 가 없습니다", this.name);
    const doFetch = this.opts.fetch ?? fetch;
    const base = (this.opts.baseUrl ?? GEMINI_API_BASE).replace(/\/+$/, "");
    const url = `${base}/models/${encodeURIComponent(this.model)}:generateContent`;
    const init = (): RequestInit => ({
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, init());
      } catch (err) {
        const e = err as Error;
        if (e?.name === "TimeoutError" || e?.name === "AbortError") {
          throw new LLMError("Gemini 응답 시간이 초과됐습니다", this.name);
        }
        if (attempt === 0) {
          await sleep(this.opts.retryDelayMs ?? 1000);
          continue;
        }
        throw new LLMError(`Gemini 연결 실패: ${e?.message ?? "알 수 없는 오류"}`, this.name);
      }
      let data: GeminiResponse | null = null;
      try {
        data = (await res.json()) as GeminiResponse;
      } catch {
        data = null;
      }
      if (res.ok && data) return data;
      if (res.ok) throw new LLMError("Gemini 응답을 해석하지 못했습니다", this.name);
      // 429(한도)는 다시 시도하지 않는다 — 바로 직원 연결·콜백으로 넘긴다
      if (res.status >= 500 && attempt === 0) {
        await sleep(this.opts.retryDelayMs ?? 1000);
        continue;
      }
      throw new GeminiHttpError(res.status, data);
    }
  }

  /** 400(지원하지 않는 옵션·스키마)이면 simpler 요청으로 한 번 더. 그 밖의 오류는 쉬운 말 LLMError 로.
   *  simpler 로 성공하면 onSimplerOk 를 불러, 다음 요청부터 처음부터 단순하게 보낼 수 있게 한다. */
  private async generate(
    body: unknown,
    timeoutMs: number,
    simpler?: unknown,
    onSimplerOk?: () => void,
  ): Promise<GeminiResponse> {
    try {
      return await this.post(body, timeoutMs);
    } catch (err) {
      if (err instanceof GeminiHttpError) {
        if (simpler !== undefined && err.compatProblem) {
          const data = await this.generate(simpler, timeoutMs);
          onSimplerOk?.();
          return data;
        }
        throw new LLMError(redactSecrets(geminiErrorMessage(err.status, err.body, this.model), [this.opts.apiKey]), this.name);
      }
      if (err instanceof LLMError) throw err;
      throw new LLMError(`Gemini 호출 실패: ${(err as Error).message}`, this.name);
    }
  }

  async chat(params: ChatParams): Promise<ChatResponse> {
    const base = {
      systemInstruction: { parts: [{ text: params.system }] },
      contents: toGeminiContents(params.history),
      tools: toGeminiTools(params.tools),
    };
    const level = this.thinkingLevel;
    const body = {
      ...base,
      generationConfig: { maxOutputTokens: 8000, ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}) },
    };
    // thinkingConfig 를 받지 않는 모델이면 빼고 한 번 더 (성공하면 이 모델은 다음부터 처음부터 뺀다)
    const simpler = level ? { ...base, generationConfig: { maxOutputTokens: 8000 } } : undefined;
    const data = await this.generate(body, GEMINI_CHAT_TIMEOUT_MS, simpler, () => noThinkingConfig.add(this.model));
    return parseGeminiResponse(data, this.name);
  }

  async extractJson(params: ExtractJsonParams): Promise<unknown> {
    const imageParts: GeminiPart[] = params.images.map((img) => ({
      inlineData: { mimeType: img.mediaType, data: toBase64(img.data) },
    }));
    const systemInstruction = { parts: [{ text: params.system }] };
    const body = {
      systemInstruction,
      contents: [{ role: "user", parts: [...imageParts, { text: params.prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseJsonSchema: toGeminiSchema(params.schema),
        maxOutputTokens: 16000,
      },
    };
    // 스키마 지정(responseJsonSchema)을 받지 않으면: JSON 출력만 요구하고 스키마는 글로 알려 준다.
    // 어느 쪽이든 결과는 lib/setup.ts 의 normalizeExtraction 이 다시 검사한다.
    const simpler = {
      systemInstruction,
      contents: [
        {
          role: "user",
          parts: [
            ...imageParts,
            {
              text:
                `${params.prompt}\n\n출력은 아래 JSON 스키마(${params.schemaName})를 따르는 JSON 객체 하나만:\n` +
                JSON.stringify(params.schema),
            },
          ],
        },
      ],
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 16000 },
    };
    const data = await this.generate(body, 90_000, simpler);
    const { text } = readGeminiCandidate(data, this.name);
    const json = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
      return JSON.parse(json);
    } catch {
      throw new LLMError("인식 결과(JSON)를 해석하지 못했습니다", this.name);
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 선택
// ---------------------------------------------------------------------------
export function getLLMProvider(): LLMProvider {
  const pref = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();
  const model = process.env.LLM_MODEL?.trim();
  const effortEnv = (process.env.LLM_EFFORT ?? "").trim().toLowerCase();
  const effort: Effort = effortEnv === "medium" || effortEnv === "high" ? effortEnv : "low";

  if (pref === "demo") return new DemoProvider();
  if (pref === "anthropic") return new AnthropicProvider(model || ANTHROPIC_DEFAULT_MODEL, effort);
  if (pref === "openai") return new OpenAIProvider(model || OPENAI_DEFAULT_MODEL);
  if (pref === "gemini") return new GeminiProvider(model || GEMINI_DEFAULT_MODEL, effort);
  if (process.env.ANTHROPIC_API_KEY) return new AnthropicProvider(model || ANTHROPIC_DEFAULT_MODEL, effort);
  if (process.env.OPENAI_API_KEY) return new OpenAIProvider(model || OPENAI_DEFAULT_MODEL);
  if (process.env.GEMINI_API_KEY?.trim()) return new GeminiProvider(model || GEMINI_DEFAULT_MODEL, effort);
  return new DemoProvider();
}

export function llmInfo(): { provider: string; model: string } {
  const p = getLLMProvider();
  return { provider: p.name, model: p.model };
}
