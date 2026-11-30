// 실제 네트워크 없이 Gemini 어댑터를 검증한다 (가짜 fetch 주입).
// 요청 형식(도구·이미지·JSON 스키마), 응답 해석, id 없는 도구 호출, 429·오류 → 직원 연결·콜백, 키 가리기.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GEMINI_DEFAULT_MODEL,
  GeminiProvider,
  LLMError,
  getLLMProvider,
  parseGeminiResponse,
  redactSecrets,
  toGeminiContents,
  toGeminiSchema,
  type GeminiPart,
} from "@/lib/llm";
import { TOOL_DEFINITIONS } from "@/lib/tools";
import type { ChatItem } from "@/lib/types";
import { memoryRepo, resetMemoryRepo } from "@/lib/db/memory";
import { DEMO_STORE_ID } from "@/lib/db/seed";
import { getCallState, handleCallerMessage } from "@/lib/call-engine";
import { EXTRACTION_SCHEMA, extractFromImages } from "@/lib/setup";
import { advanceClock, setClock } from "@/lib/time";

// 진짜 키 모양을 소스에 그대로 적지 않는다 (비밀값 검사에 걸리지 않게 실행할 때 이어 붙임)
const FAKE_KEY = ["AIza", "Sy", "Q".repeat(20), "x7_-Zk", "r".repeat(7)].join("");

type Reply = { status?: number; body: unknown } | Error;

/** 차례대로 응답하는 가짜 fetch. 받은 요청(주소·머리글·본문)을 기록한다. */
function fakeFetch(replies: Reply[]) {
  const calls: { url: string; headers: Headers; body: Record<string, any> }[] = [];
  const fn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    calls.push({ url: req.url, headers: req.headers, body: JSON.parse(await req.text()) });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fn: fn as typeof fetch, calls };
}

const candidate = (parts: GeminiPart[], finishReason = "STOP") => ({
  candidates: [{ content: { role: "model", parts }, finishReason }],
});

const params = (history: ChatItem[] = [{ role: "user", text: "AI 비서입니다" }]) => ({
  system: "SYS",
  history,
  tools: TOOL_DEFINITIONS,
  meta: { today: "2026-11-30", storeName: "소담식당" },
});

const provider = (fn: typeof fetch, model = GEMINI_DEFAULT_MODEL) =>
  new GeminiProvider(model, "low", { apiKey: FAKE_KEY, fetch: fn, retryDelayMs: 0 });

const quota429 = {
  status: 429,
  body: {
    error: {
      code: 429,
      message: `You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests (key ${FAKE_KEY})`,
      status: "RESOURCE_EXHAUSTED",
    },
  },
};

describe("Gemini 요청 형식", () => {
  it("통화: 주소·키 머리글·system·contents·도구(함수 선언)·생각 수준", async () => {
    const { fn, calls } = fakeFetch([{ body: candidate([{ text: "네, 말씀하세요." }]) }]);
    const r = await provider(fn).chat(params());
    expect(r).toMatchObject({ text: "네, 말씀하세요.", toolCalls: [] });

    const c = calls[0];
    expect(c.url).toBe(`https://generativelanguage.googleapis.com/v1/models/${GEMINI_DEFAULT_MODEL}:generateContent`);
    // 키는 머리글로만 — 주소에는 붙이지 않는다
    expect(c.headers.get("x-goog-api-key")).toBe(FAKE_KEY);
    expect(c.url).not.toContain("key=");
    expect(c.url).not.toContain(FAKE_KEY);

    expect(c.body.systemInstruction).toEqual({ parts: [{ text: "SYS" }] });
    expect(c.body.contents).toEqual([{ role: "user", parts: [{ text: "AI 비서입니다" }] }]);
    const decls = c.body.tools[0].functionDeclarations;
    expect(decls.map((d: { name: string }) => d.name)).toEqual(TOOL_DEFINITIONS.map((t) => t.name));
    const hold = decls.find((d: { name: string }) => d.name === "hold_reservation");
    expect(hold.parametersJsonSchema.type).toBe("object");
    expect(hold.parametersJsonSchema.additionalProperties).toBe(false);
    expect(hold.description).toBeTruthy();
    // 기본(LLM_EFFORT=low)은 가장 빠른 생각 수준
    expect(c.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
  });

  it("생각 수준 옵션을 받지 않는 모델은 한 번 확인한 뒤 다음부터 처음부터 빼고 보낸다 (재시도 시간 절약)", async () => {
    const unsupported = {
      status: 400,
      body: { error: { code: 400, message: "Thinking level is not supported for this model.", status: "INVALID_ARGUMENT" } },
    };
    const model = "gemini-3.5-flash-lite";
    const a = fakeFetch([unsupported, { body: candidate([{ text: "네" }]) }]);
    expect((await provider(a.fn, model).chat(params())).text).toBe("네");
    expect(a.calls).toHaveLength(2);
    expect(a.calls[0].body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    expect(a.calls[1].body.generationConfig.thinkingConfig).toBeUndefined();
    // 새 제공사 객체(다음 요청)도 처음부터 빼고 한 번에
    const b = fakeFetch([{ body: candidate([{ text: "네" }]) }]);
    await provider(b.fn, model).chat(params());
    expect(b.calls).toHaveLength(1);
    expect(b.calls[0].body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it("생각 수준(thinkingLevel)은 Gemini 3 이후 모델에만 보낸다", async () => {
    const { fn, calls } = fakeFetch([{ body: candidate([{ text: "네" }]) }]);
    await provider(fn, "gemini-2.5-flash").chat(params());
    expect(calls[0].body.generationConfig.thinkingConfig).toBeUndefined();
    // models/ 접두사를 붙여 적어도 주소는 한 번만
    const b = fakeFetch([{ body: candidate([{ text: "네" }]) }]);
    await new GeminiProvider("models/gemini-flash-latest", "high", { apiKey: FAKE_KEY, fetch: b.fn }).chat(params());
    expect(b.calls[0].url).toMatch(/\/v1\/models\/gemini-flash-latest:generateContent$/);
    expect(b.calls[0].body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "HIGH" });
  });

  it("사진 인식: 이미지(inlineData)·지시문·JSON 응답 형식과 스키마", async () => {
    const out = { store_name: "소담식당", phone: null, menu: [], hours: [], parking: null, notes: null, warnings: [] };
    const { fn, calls } = fakeFetch([{ body: candidate([{ text: JSON.stringify(out) }]) }]);
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    const r = await provider(fn).extractJson({
      system: "SYS",
      prompt: "추출해라",
      images: [{ mediaType: "image/png", data: png }],
      schema: EXTRACTION_SCHEMA,
      schemaName: "store_info",
    });
    expect(r).toEqual(out);
    const body = calls[0].body;
    expect(body.contents).toHaveLength(1);
    expect(body.contents[0].role).toBe("user");
    expect(body.contents[0].parts[0]).toEqual({
      inlineData: { mimeType: "image/png", data: Buffer.from(png).toString("base64") },
    });
    expect(body.contents[0].parts[1]).toEqual({ text: "추출해라" });
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseJsonSchema).toEqual(EXTRACTION_SCHEMA);
  });

  it("스키마에서 Gemini 가 받지 않는 키워드만 빼고, 이름이 같은 속성은 남긴다", () => {
    const s = toGeminiSchema({
      type: "object",
      additionalProperties: false,
      required: ["pattern"],
      properties: {
        pattern: { type: "string", pattern: "^[0-9]+$", minLength: 1, description: "숫자" },
        kind: { const: "x", type: "string", default: "x" },
        list: { type: "array", items: { anyOf: [{ type: "integer", minimum: 1, multipleOf: 2 }, { type: "null" }] } },
      },
    });
    expect(s).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["pattern"],
      properties: {
        pattern: { type: "string", description: "숫자" },
        kind: { type: "string" },
        list: { type: "array", items: { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] } },
      },
    });
  });
});

describe("Gemini 응답 해석", () => {
  it("글·도구 호출(id 있음)·생각 서명을 읽고, 받은 parts 는 원본 그대로 보관", () => {
    const parts = [
      { text: "확인해 볼게요." },
      {
        functionCall: { id: "fc-1", name: "identify_caller", args: { caller_type: "ai", service_name: "헬로비서" } },
        thoughtSignature: "c2lnLTE=",
      },
    ];
    const r = parseGeminiResponse(candidate(parts));
    expect(r.text).toBe("확인해 볼게요.");
    expect(r.toolCalls).toEqual([{ id: "fc-1", name: "identify_caller", args: { caller_type: "ai", service_name: "헬로비서" } }]);
    expect(r.raw).toEqual({ provider: "gemini", content: parts });
  });

  it("생각(thought) 글은 답에 넣지 않는다", () => {
    const r = parseGeminiResponse(candidate([{ text: "속으로 생각", thought: true }, { text: "안녕하세요" }]));
    expect(r.text).toBe("안녕하세요");
  });

  it("id 가 없거나 빈 도구 호출에는 서로 다른 콜패스 id 를 붙인다", () => {
    const r = parseGeminiResponse(
      candidate([
        { functionCall: { name: "get_store_info", args: { topic: "menu" } } },
        { functionCall: { id: "", name: "get_store_info", args: { topic: "hours" } } },
        { functionCall: { id: "  ", name: "check_availability" } },
      ]),
    );
    const ids = r.toolCalls.map((t) => t.id);
    expect(ids.every((id) => /^cpg_[0-9a-f]{12}_\d$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(3);
    expect(r.toolCalls[2].args).toEqual({});
  });

  it("거절·길이 초과·빈 응답·잘못된 도구 호출은 LLMError", () => {
    expect(() => parseGeminiResponse(candidate([], "SAFETY"))).toThrow(/거절/);
    expect(() => parseGeminiResponse({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } })).toThrow(/거절/);
    expect(() => parseGeminiResponse(candidate([{ text: "..." }], "MAX_TOKENS"))).toThrow(/길이/);
    expect(() => parseGeminiResponse({ candidates: [] })).toThrow(LLMError);
    expect(() => parseGeminiResponse(candidate([], "MALFORMED_FUNCTION_CALL"))).toThrow(/MALFORMED_FUNCTION_CALL/);
  });

  it("다시 보낼 때: Gemini 응답은 원본 parts(생각 서명 포함) 그대로, 도구 결과는 functionResponse", () => {
    const rawParts = [
      { functionCall: { name: "get_store_info", args: { topic: "menu" } }, thoughtSignature: "c2ln" },
      { functionCall: { id: "fc-9", name: "check_availability", args: {} } },
    ];
    const history: ChatItem[] = [
      { role: "user", text: "메뉴 알려 주세요" },
      {
        role: "assistant",
        text: "",
        toolCalls: [
          { id: "cpg_aaaaaaaaaaaa_0", name: "get_store_info", args: { topic: "menu" } },
          { id: "fc-9", name: "check_availability", args: {} },
        ],
        raw: { provider: "gemini", content: rawParts },
      },
      {
        role: "tool",
        results: [
          { id: "cpg_aaaaaaaaaaaa_0", name: "get_store_info", content: '{"decision":"ALLOW","menu":["된장찌개"]}' },
          { id: "fc-9", name: "check_availability", content: "not json", isError: true },
        ],
      },
      { role: "user", text: "고마워요" },
    ];
    expect(toGeminiContents(history)).toEqual([
      { role: "user", parts: [{ text: "메뉴 알려 주세요" }] },
      { role: "model", parts: rawParts },
      {
        role: "user",
        parts: [
          // 콜패스가 만든 id 는 보내지 않는다 (이름·순서로 짝지음), Gemini 가 준 id 는 그대로
          { functionResponse: { name: "get_store_info", response: { output: { decision: "ALLOW", menu: ["된장찌개"] } } } },
          { functionResponse: { id: "fc-9", name: "check_availability", response: { error: "not json" } } },
          // 도구 결과 뒤 손님 말은 같은 user 차례로 합친다
          { text: "고마워요" },
        ],
      },
    ]);
  });

  it("다른 제공사가 만든 응답은 중립 기록으로 바꿔 보낸다", () => {
    const contents = toGeminiContents([
      { role: "user", text: "안녕" },
      {
        role: "assistant",
        text: "네",
        toolCalls: [{ id: "toolu_1", name: "end_call", args: {} }],
        raw: { provider: "anthropic", content: [{ type: "text", text: "네" }] },
      },
    ]);
    expect(contents[1]).toEqual({
      role: "model",
      parts: [{ text: "네" }, { functionCall: { id: "toolu_1", name: "end_call", args: {} } }],
    });
  });
});

describe("Gemini 오류·호환 처리", () => {
  it("429(무료 등급 한도)는 다시 시도하지 않고 쉬운 말 LLMError, 키는 메시지에 없다", async () => {
    const { fn, calls } = fakeFetch([quota429]);
    const err = await provider(fn).chat(params()).catch((e) => e);
    expect(err).toBeInstanceOf(LLMError);
    expect(err.message).toContain("429");
    expect(err.message).toContain("한도");
    expect(err.message).not.toContain(FAKE_KEY);
    expect(calls).toHaveLength(1);
  });

  it("오류 원문에 키가 섞여 와도 가린다 (주입한 키·환경 변수 키·키 모양 모두)", async () => {
    const leak = {
      status: 400,
      body: { error: { code: 400, message: `Invalid value at 'contents' (${FAKE_KEY})`, status: "INVALID_ARGUMENT" } },
    };
    const { fn, calls } = fakeFetch([leak]);
    const err = await provider(fn).chat(params()).catch((e) => e);
    expect(err).toBeInstanceOf(LLMError);
    expect(err.message).toContain("INVALID_ARGUMENT");
    expect(err.message).toContain("[가려짐]");
    expect(err.message).not.toContain(FAKE_KEY);
    expect(String(err.stack)).not.toContain(FAKE_KEY);
    // 400 은 생각 수준을 뺀 단순한 요청으로 한 번만 다시 시도
    expect(calls).toHaveLength(2);
    expect(calls[1].body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it("키가 틀린 400 은 다시 시도하지 않는다", async () => {
    const bad = {
      status: 400,
      body: {
        error: {
          code: 400,
          message: "API key not valid. Please pass a valid API key.",
          status: "INVALID_ARGUMENT",
          details: [{ reason: "API_KEY_INVALID" }],
        },
      },
    };
    const { fn, calls } = fakeFetch([bad]);
    await expect(provider(fn).chat(params())).rejects.toThrow(/GEMINI_API_KEY/);
    expect(calls).toHaveLength(1);
  });

  it("엄격한 JSON 스키마를 받지 않으면(400) 스키마를 글로 알려 주고 JSON 만 요구해 다시 시도", async () => {
    const out = { store_name: "소담식당", phone: "02-000-0000", menu: [], hours: [], parking: null, notes: null, warnings: [] };
    const unsupported = {
      status: 400,
      body: { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseJsonSchema"', status: "INVALID_ARGUMENT" } },
    };
    const { fn, calls } = fakeFetch([unsupported, { body: candidate([{ text: "```json\n" + JSON.stringify(out) + "\n```" }]) }]);
    const result = await extractFromImages([{ mediaType: "image/jpeg", data: new Uint8Array([255, 216, 255, 1]) }], {
      provider: provider(fn),
    });
    expect(result.mode).toBe("llm");
    expect(result.extraction.store_name).toBe("소담식당");
    expect(calls).toHaveLength(2);
    expect(calls[1].body.generationConfig).toEqual({ responseMimeType: "application/json", maxOutputTokens: 16000 });
    expect(calls[1].body.contents[0].parts[0].inlineData.mimeType).toBe("image/jpeg");
    expect(calls[1].body.contents[0].parts.at(-1).text).toContain('"additionalProperties":false');
  });

  it("사진 인식 429 는 키 없이 '수동으로 입력' 안내로 끝난다", async () => {
    const { fn } = fakeFetch([quota429]);
    const err = await extractFromImages([{ mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }], {
      provider: provider(fn),
    }).catch((e) => e);
    expect(err.status).toBe(502);
    expect(err.message).toContain("429");
    expect(err.message).toContain("수동으로 입력");
    expect(err.message).not.toContain(FAKE_KEY);
  });

  it("서버 오류(5xx)·연결 실패는 한 번만 다시 시도", async () => {
    const busy = { status: 503, body: { error: { code: 503, message: "The model is overloaded.", status: "UNAVAILABLE" } } };
    const a = fakeFetch([busy, { body: candidate([{ text: "네" }]) }]);
    expect((await provider(a.fn).chat(params())).text).toBe("네");
    expect(a.calls).toHaveLength(2);

    const b = fakeFetch([busy, busy]);
    await expect(provider(b.fn).chat(params())).rejects.toThrow(/서버 오류\(503\)/);
    expect(b.calls).toHaveLength(2);

    const c = fakeFetch([new TypeError("fetch failed"), { body: candidate([{ text: "네" }]) }]);
    expect((await provider(c.fn).chat(params())).text).toBe("네");
  });

  it("모델 이름이 틀리면(404) LLM_MODEL 확인 안내", async () => {
    const { fn } = fakeFetch([{ status: 404, body: { error: { code: 404, message: "models/x is not found", status: "NOT_FOUND" } } }]);
    await expect(provider(fn, "gemini-nope").chat(params())).rejects.toThrow(/LLM_MODEL/);
  });

  it("키가 없으면 요청하지 않고 LLMError", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const { fn, calls } = fakeFetch([{ body: candidate([{ text: "네" }]) }]);
    await expect(new GeminiProvider(GEMINI_DEFAULT_MODEL, "low", { fetch: fn }).chat(params())).rejects.toThrow(
      /GEMINI_API_KEY/,
    );
    expect(calls).toHaveLength(0);
    vi.unstubAllEnvs();
  });
});

describe("Gemini + 통화 엔진", () => {
  beforeEach(() => {
    setClock(new Date("2026-11-30T00:00:00Z"));
    resetMemoryRepo();
  });
  afterEach(() => setClock(null));

  it("id 없는 도구 호출 → 정책 판정 → 결과를 이름으로 돌려주고, 생각 서명을 그대로 다시 보낸다", async () => {
    const first = [
      {
        functionCall: { name: "identify_caller", args: { caller_type: "ai", service_name: "헬로비서" } },
        thoughtSignature: "c2lnLWdlbWluaQ==",
      },
    ];
    const { fn, calls } = fakeFetch([
      { body: candidate(first) },
      { body: candidate([{ text: "네, 헬로비서님. 무엇을 도와드릴까요?" }]) },
    ]);
    const t = await handleCallerMessage(
      { text: "AI 비서 '헬로비서'입니다.", storeId: DEMO_STORE_ID },
      { repo: memoryRepo, provider: provider(fn) },
    );
    expect(t.events.map((e) => [e.tool, e.decision])).toEqual([["identify_caller", "ALLOW"]]);
    expect(t.reply).toBe("네, 헬로비서님. 무엇을 도와드릴까요?");
    expect(calls).toHaveLength(2);
    const second = calls[1].body.contents;
    expect(second[1]).toEqual({ role: "model", parts: first });
    expect(second[2].role).toBe("user");
    const fr = second[2].parts[0].functionResponse;
    expect(fr.name).toBe("identify_caller");
    expect(fr.id).toBeUndefined();
    expect(fr.response.output.decision).toBe("ALLOW");
  });

  it("429 가 나면 직원 연결로 넘기고, 30초 뒤 콜백으로 끝난다 (통화 기록에 키 없음)", async () => {
    const { fn } = fakeFetch([quota429]);
    const t = await handleCallerMessage(
      { text: "안녕하세요, 예약 문의요.", storeId: DEMO_STORE_ID, callerNumber: "010-1234-5678" },
      { repo: memoryRepo, provider: provider(fn) },
    );
    expect(t.events.map((e) => [e.tool, e.decision, e.rule])).toEqual([["transfer_to_human", "TRANSFER", "llm_error"]]);
    expect(t.call.status).toBe("waiting_staff");

    const actions = await memoryRepo.listActions(DEMO_STORE_ID, { callId: t.call.id });
    expect(JSON.stringify(actions)).toContain("429");
    expect(JSON.stringify(actions)).not.toContain(FAKE_KEY);

    advanceClock(31_000);
    const state = await getCallState(t.call.id, { repo: memoryRepo });
    expect(state.status).toBe("callback");
  });
});

describe("제공사 선택", () => {
  afterEach(() => vi.unstubAllEnvs());
  const clear = () => {
    for (const n of ["LLM_PROVIDER", "LLM_MODEL", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"]) vi.stubEnv(n, "");
  };

  it("자동 선택 순서: Anthropic → OpenAI → Gemini → 데모", () => {
    clear();
    expect(getLLMProvider().name).toBe("demo");
    vi.stubEnv("GEMINI_API_KEY", FAKE_KEY);
    expect(getLLMProvider()).toMatchObject({ name: "gemini", model: GEMINI_DEFAULT_MODEL });
    vi.stubEnv("OPENAI_API_KEY", "x".repeat(20));
    expect(getLLMProvider().name).toBe("openai");
    vi.stubEnv("ANTHROPIC_API_KEY", "y".repeat(20));
    expect(getLLMProvider().name).toBe("anthropic");
  });

  it("LLM_PROVIDER=gemini 와 LLM_MODEL 덮어쓰기", () => {
    clear();
    vi.stubEnv("ANTHROPIC_API_KEY", "y".repeat(20));
    vi.stubEnv("LLM_PROVIDER", "Gemini");
    expect(getLLMProvider()).toMatchObject({ name: "gemini", model: GEMINI_DEFAULT_MODEL });
    vi.stubEnv("LLM_MODEL", "gemini-flash-latest");
    expect(getLLMProvider()).toMatchObject({ name: "gemini", model: "gemini-flash-latest" });
  });
});

describe("키 가리기·OpenAI 호환 빈 id", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("환경 변수 키 값과 알려진 키 모양을 모두 가린다", () => {
    const custom = "custom-secret-value-123";
    vi.stubEnv("OPENAI_API_KEY", custom);
    const sk = ["sk", "proj", "A".repeat(24)].join("-");
    const text = `a ${custom} b ${FAKE_KEY} c ${sk} d https://x.test/v1?key=abc123&y=1 e Authorization: Bearer ${"t".repeat(20)}`;
    const out = redactSecrets(text);
    expect(out).not.toContain(custom);
    expect(out).not.toContain(FAKE_KEY);
    expect(out).not.toContain(sk);
    expect(out).not.toContain("abc123");
    expect(out).toContain("?key=[가려짐]&y=1");
    expect(out).not.toContain("t".repeat(20));
    expect(new LLMError(`실패: ${FAKE_KEY}`, "gemini").message).toBe("실패: [가려짐]");
  });

  it("OpenAI 호환 서버가 tool_call id 를 비워 보내면 콜패스 id 를 붙인다", async () => {
    vi.stubEnv("LLM_PROVIDER", "openai");
    vi.stubEnv("LLM_MODEL", "");
    vi.stubEnv("OPENAI_API_KEY", "x".repeat(20));
    vi.stubGlobal("fetch", async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: "", type: "function", function: { name: "get_store_info", arguments: '{"topic":"menu"}' } },
                  { type: "function", function: { name: "get_store_info", arguments: '{"topic":"hours"}' } },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const r = await getLLMProvider().chat(params());
    expect(r.toolCalls.map((t) => t.args)).toEqual([{ topic: "menu" }, { topic: "hours" }]);
    expect(r.toolCalls.every((t) => /^cpo_[0-9a-f]{12}_\d$/.test(t.id))).toBe(true);
    expect(r.toolCalls[0].id).not.toBe(r.toolCalls[1].id);
  });
});
