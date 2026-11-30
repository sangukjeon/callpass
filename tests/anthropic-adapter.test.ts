// 실제 네트워크 없이 Anthropic 어댑터의 요청 형식·응답 해석을 검증한다 (가짜 fetch 주입).
import { describe, expect, it } from "vitest";
import { AnthropicProvider, ANTHROPIC_DEFAULT_MODEL, LLMError } from "@/lib/llm";
import { TOOL_DEFINITIONS } from "@/lib/tools";

function fakeFetch(responseBody: unknown, status = 200) {
  const calls: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const fn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    calls.push({ url: req.url, headers: req.headers, body: JSON.parse(await req.text()) });
    return new Response(JSON.stringify(responseBody), {
      status,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  };
  return { fn: fn as typeof fetch, calls };
}

const okMessage = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: ANTHROPIC_DEFAULT_MODEL,
  stop_reason: "tool_use",
  stop_details: null,
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 },
  content: [
    { type: "thinking", thinking: "", signature: "sig" },
    { type: "text", text: "확인해 볼게요." },
    { type: "tool_use", id: "toolu_1", name: "identify_caller", input: { caller_type: "ai", service_name: "헬로비서" } },
  ],
};

const params = {
  system: "SYS",
  history: [{ role: "user" as const, text: "AI 비서입니다" }],
  tools: TOOL_DEFINITIONS,
  meta: { today: "2026-11-30", storeName: "소담식당" },
};

describe("AnthropicProvider (가짜 fetch)", () => {
  it("요청 형식: 모델·도구 9개·effort·대체 모델·베타 헤더", async () => {
    const { fn, calls } = fakeFetch(okMessage);
    const p = new AnthropicProvider(ANTHROPIC_DEFAULT_MODEL, "low", { apiKey: "test-key", fetch: fn });
    await p.chat(params);
    expect(calls).toHaveLength(1);
    const { url, headers, body } = calls[0];
    expect(url).toContain("/v1/messages");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.system).toBe("SYS");
    expect((body.tools as unknown[]).length).toBe(9);
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.fallbacks).toBe("default");
    expect(body.thinking).toEqual({ type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } });
    expect(body.tool_choice).toBeUndefined(); // 강제 도구 선택은 쓰지 않는다
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    // SDK 1.x(API 버전 2026-10-21)는 API 키를 Authorization: Bearer 로 보낸다
    const auth = headers.get("x-api-key") ?? headers.get("authorization");
    expect(auth).toMatch(/test-key$/);
  });

  it("응답 해석: 텍스트·도구 요청 추출, 원본 블록 보존", async () => {
    const { fn } = fakeFetch(okMessage);
    const p = new AnthropicProvider(ANTHROPIC_DEFAULT_MODEL, "low", { apiKey: "k", fetch: fn });
    const r = await p.chat(params);
    expect(r.text).toBe("확인해 볼게요.");
    expect(r.toolCalls).toEqual([
      { id: "toolu_1", name: "identify_caller", args: { caller_type: "ai", service_name: "헬로비서" } },
    ]);
    expect(r.raw?.provider).toBe("anthropic");
    expect(r.raw?.content).toEqual(okMessage.content);
  });

  it("거절(refusal)·API 오류는 LLMError → 통화 엔진이 직원 연결로 처리", async () => {
    const refusal = fakeFetch({ ...okMessage, stop_reason: "refusal", content: [] });
    await expect(
      new AnthropicProvider(ANTHROPIC_DEFAULT_MODEL, "low", { apiKey: "k", fetch: refusal.fn }).chat(params),
    ).rejects.toBeInstanceOf(LLMError);
    const err = fakeFetch({ type: "error", error: { type: "invalid_request_error", message: "bad" } }, 400);
    await expect(
      new AnthropicProvider(ANTHROPIC_DEFAULT_MODEL, "low", { apiKey: "k", fetch: err.fn }).chat(params),
    ).rejects.toBeInstanceOf(LLMError);
  });
});
