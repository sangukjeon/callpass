// 저장소 인터페이스. Supabase 구현과 메모리 구현이 같은 계약을 따른다.
// LLM 은 이 계층에 접근하지 못한다 — 정책 판정을 통과한 실행기(lib/executor.ts)만 사용한다.
import type {
  ActionLog,
  ActionStatus,
  Call,
  Confirmation,
  ConfirmationStatus,
  Reservation,
  ReservationStatus,
  Store,
  StoreProfile,
} from "../types";

export type NewReservation = Omit<Reservation, "id" | "created_at" | "updated_at">;
export type NewCall = Omit<Call, "id" | "created_at" | "updated_at">;
export type NewActionLog = Omit<ActionLog, "id" | "created_at" | "resolved_at">;
export type NewConfirmation = Omit<Confirmation, "id" | "created_at" | "used_at">;

/** 시연 데이터 초기화에 쓰는 시드 (lib/db/seed.ts 의 buildSeed) */
export interface StoreSeed {
  store: Store;
  profile: StoreProfile;
  reservations: Reservation[];
}

/** 초기화로 지운 건수 */
export interface ResetCounts {
  calls: number;
  actions: number;
  confirmations: number;
  reservations: number;
}

export interface Repo {
  readonly kind: "memory" | "supabase";

  getStore(id: string): Promise<Store | null>;
  updateStore(id: string, patch: Partial<Omit<Store, "id" | "created_at">>): Promise<Store>;

  getProfile(storeId: string): Promise<StoreProfile | null>;
  upsertProfile(profile: StoreProfile): Promise<StoreProfile>;

  listReservations(
    storeId: string,
    opts?: { date?: string; statuses?: readonly ReservationStatus[] },
  ): Promise<Reservation[]>;
  getReservation(id: string): Promise<Reservation | null>;
  createReservation(r: NewReservation): Promise<Reservation>;
  updateReservation(id: string, patch: Partial<NewReservation>): Promise<Reservation>;

  createCall(c: NewCall): Promise<Call>;
  getCall(id: string): Promise<Call | null>;
  updateCall(id: string, patch: Partial<NewCall>): Promise<Call>;
  listCalls(storeId: string, opts?: { limit?: number }): Promise<Call[]>;

  logAction(a: NewActionLog): Promise<ActionLog>;
  getAction(id: string): Promise<ActionLog | null>;
  updateAction(
    id: string,
    patch: Partial<Pick<ActionLog, "status" | "result" | "resolved_at">>,
  ): Promise<ActionLog>;
  listActions(
    storeId: string,
    opts?: { callId?: string; status?: ActionStatus; limit?: number },
  ): Promise<ActionLog[]>;

  createConfirmation(c: NewConfirmation): Promise<Confirmation>;
  getConfirmationByToken(token: string): Promise<Confirmation | null>;
  updateConfirmation(
    id: string,
    patch: Partial<Pick<Confirmation, "status" | "used_at">>,
  ): Promise<Confirmation>;
  listConfirmations(
    storeId: string,
    opts?: { status?: ConfirmationStatus; reservationId?: string },
  ): Promise<Confirmation[]>;

  /** 시연 데이터 초기화: 이 매장의 통화(콜백 포함)·판정 기록·고객 확인·예약을 지우고,
   *  매장 규칙·매장 정보·예약을 시드로 되돌린다. 여러 번 실행해도 결과가 같다. */
  resetStore(seed: StoreSeed): Promise<ResetCounts>;
}
