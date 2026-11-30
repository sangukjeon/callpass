// 서버·브라우저 공용 Realtime 채널 이름 (의존성 없음)
export const REALTIME_EVENT = "change";

export function channelName(storeId: string): string {
  return `callpass-store-${storeId}`;
}
