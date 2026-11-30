// 통화 대화 + 턴별 정책 판정 타임라인 (시뮬레이터·대시보드 공용)
import { Bot, Headset, PhoneCall, UserRound } from "lucide-react";
import type { CallerType, Decision, TranscriptEntry } from "@/lib/types";
import { callerSpeakerLabel, toolLabel } from "@/lib/labels";
import { DecisionChip, ReasonText } from "./Chips";

export interface TimelineAction {
  id: string;
  tool: string;
  decision: Decision;
  reason: string;
}

const WHO: Record<Exclude<TranscriptEntry["role"], "caller">, string> = {
  callpass: "콜패스",
  staff: "직원",
  system: "",
};

export default function Timeline({
  transcript,
  actions,
  callerLabel,
  callerType,
}: {
  transcript: TranscriptEntry[];
  actions: TimelineAction[];
  /** 발신자 말풍선 머리글을 직접 정할 때 (시뮬레이터의 "… (나)") */
  callerLabel?: string;
  /** 발신자 판별 결과: 머리글·아이콘을 맞춘다 (사람 → "손님 (사람)") */
  callerType?: CallerType | null;
}) {
  const CallerIcon = callerType === "human" ? UserRound : Bot;
  const byId = new Map(actions.map((a) => [a.id, a]));
  if (transcript.length === 0) return <p className="empty">아직 대화가 없어요</p>;
  return (
    <div className="chat" data-testid="timeline">
      {transcript.map((e, i) => {
        const verdicts = (e.action_ids ?? []).map((id) => byId.get(id)).filter((a): a is TimelineAction => !!a);
        return (
          <div key={`${e.at}-${i}`} style={{ display: "contents" }}>
            {verdicts.map((a) => (
              <div key={a.id} className="verdict" data-testid="verdict" data-tool={a.tool} data-decision={a.decision}>
                <DecisionChip decision={a.decision} />
                <span>
                  <span className="tool">{toolLabel(a.tool)}</span> · <ReasonText reason={a.reason} />
                </span>
              </div>
            ))}
            {e.role === "system" ? (
              <div className="sysline">{e.text}</div>
            ) : (
              <div className={`bubble ${e.role}`} data-role={e.role}>
                <span className="who">
                  {e.role === "caller" ? <CallerIcon size={13} aria-hidden="true" /> : e.role === "staff" ? <Headset size={13} aria-hidden="true" /> : <PhoneCall size={13} aria-hidden="true" />}
                  {e.role === "caller" ? (callerLabel ?? callerSpeakerLabel(callerType)) : WHO[e.role]}
                </span>
                {e.text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
