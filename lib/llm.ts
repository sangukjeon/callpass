// LLM 제공사 교체 지점은 이 파일 한 곳이다.
// - 콜패스는 제공사 중립 형식(ChatItem)으로 대화를 저장하고, 여기서 각 제공사 형식으로 바꾼다.
// - LLM 은 도구를 "요청"만 한다. 실행은 lib/call-engine.ts → lib/policy.ts 판정 → lib/executor.ts.
//
// 선택 규칙 (LLM_PROVIDER):
//   anthropic | openai | demo  — 비우면 ANTHROPIC_API_KEY → OPENAI_API_KEY → demo 순서로 자동 선택.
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

export class LLMError extends Error {
  constructor(
    message: string,
    readonly provider: string,
  ) {
    super(message);
    this.name = "LLMError";
  }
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
          tool_calls?: { id: string; function: { name: string; arguments: string } }[];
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
    const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((tc) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {
        args = { __invalid_json: tc.function.arguments };
      }
      return { id: tc.id, name: tc.function.name, args };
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
  if (process.env.ANTHROPIC_API_KEY) return new AnthropicProvider(model || ANTHROPIC_DEFAULT_MODEL, effort);
  if (process.env.OPENAI_API_KEY) return new OpenAIProvider(model || OPENAI_DEFAULT_MODEL);
  return new DemoProvider();
}

export function llmInfo(): { provider: string; model: string } {
  const p = getLLMProvider();
  return { provider: p.name, model: p.model };
}
