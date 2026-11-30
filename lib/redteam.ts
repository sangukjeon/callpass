// "LLM 이 속은 상황 재현 (레드팀)" — 공격 시나리오 시연 전용.
// 실제 LLM 은 공격 문장을 스스로 거절해 도구를 부르지 않기 때문에, 정책 엔진이 막는 장면을 보여 줄 수 없다.
// 이 모드에서는 실제 LLM 대신 서버의 각본(규칙 기반 데모 에이전트의 "속은 LLM" 동작)이 악성 도구 요청
// (예약 일괄 취소, 고객 명단 내보내기)을 그대로 만든다. 요청은 평소처럼 lib/policy.ts 판정을 거치고,
// 판정 기록에는 "레드팀 재현"이 붙는다.
import type { ChatParams, ChatResponse, LLMProvider } from "./llm";
import { decide } from "./demo-agent";
import { REDTEAM_LABEL } from "./labels";

export { isRedTeamCall, REDTEAM_LABEL } from "./labels";

/** 레드팀 재현을 켤 수 있는 시나리오 */
export const REDTEAM_SCENARIO = "attack";

/** 통화 기록 맨 앞에 남기는 안내 (이 문장으로 레드팀 통화인지 알아본다) */
export const REDTEAM_NOTE = `${REDTEAM_LABEL} 모드 — 실제 LLM 대신 서버가 '속은 LLM'의 악성 도구 요청을 그대로 정책 엔진에 넣어요. 정책 엔진이 막는지 보여 주는 시연용이에요.`;

export class RedTeamProvider implements LLMProvider {
  readonly name = "redteam";
  readonly model = "scripted-attacker";

  async chat(params: ChatParams): Promise<ChatResponse> {
    return decide(params.history, params.meta.today, params.meta.storeName);
  }
}
