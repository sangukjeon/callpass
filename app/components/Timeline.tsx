// 통화 대화 + 턴별 정책 판정 타임라인 (시뮬레이터·대시보드 공용)
import { Bot, Headset, PhoneCall } from "lucide-react";
import type { Decision, TranscriptEntry } from "@/lib/types";
import { toolLabel } from "@/lib/labels";
import { DecisionChip, ReasonText } from "./Chips";

export interface TimelineAction {
  id: string;
  tool: string;
  decision: Decision;
  reason: string;
}

const WHO: Record<TranscriptEntry["role"], string> = {
  caller: "발신자 (AI 비서)",
  callpass: "콜패스",
  staff: "직원",
  system: "",
};

export default function Timeline({
  transcript,
  actions,
  callerLabel,
}: {
  transcript: TranscriptEntry[];
  actions: TimelineAction[];
  callerLabel?: string;
}) {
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
                  {e.role === "caller" ? <Bot size={13} aria-hidden="true" /> : e.role === "staff" ? <Headset size={13} aria-hidden="true" /> : <PhoneCall size={13} aria-hidden="true" />}
                  {e.role === "caller" && callerLabel ? callerLabel : WHO[e.role]}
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
