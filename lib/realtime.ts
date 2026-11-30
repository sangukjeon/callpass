// 대시보드 실시간 갱신 (Supabase Realtime Broadcast).
// 서버는 "변경됨" 알림만 보내고, 데이터는 대시보드가 서버 API 로 다시 읽는다.
// → 테이블은 RLS 로 잠가 둔 채로 실시간 갱신이 가능하다 (anon 키로 테이블을 읽지 않음).
// Supabase 환경 변수가 없으면 아무것도 하지 않고, 화면은 주기적 조회(폴링)로 대신한다.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { channelName, REALTIME_EVENT } from "./realtime-shared";

export { channelName, REALTIME_EVENT };

/** 서버·브라우저 모두 Realtime 을 쓸 수 있는 설정인지 */
export function realtimeConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

let client: SupabaseClient | null = null;

function serverClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  if (!client) client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

/** 매장 화면들에 "변경됨" 알림. 실패해도 통화 처리는 계속한다 (화면은 폴링으로 따라잡음) */
export async function notifyChange(storeId: string, kind: string, sb: SupabaseClient | null = serverClient()): Promise<boolean> {
  if (!sb) return false;
  const channel = sb.channel(channelName(storeId));
  try {
    const res = await channel.httpSend(REALTIME_EVENT, { kind, at: new Date().toISOString() }, { timeout: 3000 });
    if (!res.success) console.warn(`[callpass] Realtime 알림 실패 (${res.status}): ${res.error}`);
    return res.success;
  } catch (err) {
    console.warn("[callpass] Realtime 알림 실패", (err as Error).message);
    return false;
  } finally {
    await sb.removeChannel(channel);
  }
}
