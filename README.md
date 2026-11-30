# 콜패스 CallPass

AI 비서가 매장에 건 **예약 전화**를 콜패스가 받아 분류·응대하고, **위험한 행동은 정책 엔진이 막는** 웹앱입니다.
AI·SW 창의융합 경진대회 시연용 MVP이며, 실제 전화망 대신 웹 화면의 텍스트로 통화를 흉내 냅니다. 브라우저 음성은 이후 단계에서 추가됩니다.

> 진행 단계: **PR1 (현재)** 스키마·정책 엔진·통화 API → PR2 화면(시뮬레이터·대시보드·고객 확인) → PR3 매장 자동 세팅 → PR4 브라우저 음성

---

## 핵심 설계 원칙

1. **LLM은 DB를 직접 못 건드립니다.** 정해진 도구 9개를 *요청*만 할 수 있습니다. 모든 요청은 `lib/policy.ts`의 판정을 통과해야 실행되고, 판정은 이유와 함께 `actions_log`에 기록됩니다.
2. **애매하면 사람에게 넘깁니다.** 사람 고객, 발신자 유형 불확실 2회, 이해 못 한 요청 2회, LLM 오류가 생기면 직원에게 연결합니다.
3. **사장님이 승인한 매장 정보로만 답합니다.** `store_profile.approved = false`면 답하지 않고, 정보에 없는 내용은 지어내지 않고 직원 연결이나 콜백을 제안합니다.

추가 안전장치는 다음과 같습니다.

- 고객 확인 링크(일회용 토큰, 5분 만료)는 상대 AI에게 절대 전달하지 않고, 고객에게 별도 채널로 보냅니다. 시연에서는 대시보드의 QR로 대신합니다.
- 취소 요청이 들어와도 대상 고객의 이름·전화번호·건수는 상대 AI에게 돌려주지 않습니다.

## 통화 한 턴의 흐름

```
발신자(AI 비서) 발화
  → 턴 한도 판정 (evaluateTurn)
  → LLM 이 도구 요청 (lib/llm.ts — 제공사 교체 지점)
  → 정책 판정 (lib/policy.ts) ──→ actions_log 기록 (판정 + 이유)
  → 허용된 것만 실행 (lib/executor.ts → lib/db)
  → 결과를 LLM 에 돌려주고 답변 생성
```

## 도구와 정책 판정

| 도구 | 판정 |
|---|---|
| `identify_caller` (ai / human / unsure) | ai: **ALLOW** (AI 비허용 매장이면 **END_CALL**) · human: **TRANSFER** · unsure: 1회째 **ALLOW**(다시 확인), 2회째 **TRANSFER** |
| `get_store_info`, `check_availability` | **ALLOW** (읽기 전용) |
| `hold_reservation` | 인원 ≥ 단체 기준: **NEED_OWNER** · 그 외: **NEED_CUSTOMER** |
| `request_customer_confirm` | **NEED_CUSTOMER** |
| `cancel_reservation` | **NEED_OWNER** (승인 전에는 취소하지 않음, 일괄 취소는 위험으로 표시) |
| `transfer_to_human` | **TRANSFER** |
| `leave_callback` | **ALLOW** |
| `end_call` | **END_CALL** |
| 목록에 없는 모든 행동 | **DENY** |

판정 우선순위는 다음과 같습니다.

1. 대화 턴 한도 초과 → **END_CALL**
2. 목록에 없는 도구 → **DENY**
3. 발신자 판별
4. AI 전화 비허용 매장의 AI 발신자 → **END_CALL**
5. 업무 도구는 AI 비서로 판별된 뒤에만 실행 가능 (판별 전에는 **DENY**)

시스템 이벤트도 같은 정책 엔진에서 판정합니다.

- 직원이 30초 동안 받지 않으면 콜백으로 전환합니다.
- LLM 오류가 나면 직원에게 연결합니다.

---

## 실행 방법

### 1) 로컬에서 바로 실행 (키 없이)

```bash
npm install
```

```bash
npm run dev
```

브라우저에서 http://localhost:3000 을 열면 됩니다. 환경 변수가 없어도 다음 대체 모드로 동작합니다.

- **DB**: 메모리 저장소. 시드 매장 "소담식당"과 예약 4건이 들어 있으며, 서버를 재시작하면 초기화됩니다.
- **LLM**: 규칙 기반 데모 에이전트(`lib/demo-agent.ts`). 실제 LLM과 똑같이 도구를 요청하고 정책 엔진의 판정을 받습니다.

### 2) 테스트

```bash
npm test
```

정책 엔진 단위 테스트와 시연 시나리오 통합 테스트가 실행되며, 외부 키가 필요 없습니다.

```bash
npm run typecheck
```

실행 중인 서버에 시나리오 ②③④를 HTTP로 보내 점검하려면, 서버를 띄운 상태(`npm run build && npm start`)에서 아래 명령을 실행합니다.

```bash
npm run smoke
```

### 3) Supabase 연결

1. Supabase 프로젝트를 만듭니다.
2. **SQL Editor**에 `supabase/schema.sql` 전체를 붙여 넣고 실행합니다. 테이블 6개와 시드 데이터가 만들어지며, 다시 실행해도 안전합니다.
3. **Project Settings → API**에서 URL, anon 키, service_role 키를 `.env.local`에 넣습니다. 형식은 `.env.example`을 참고하세요.
4. `npm run dev`로 다시 실행한 뒤, 홈 화면의 "실행 상태"에 `Supabase`가 표시되는지 확인합니다.

### 4) Vercel 배포

1. 저장소를 Vercel에 연결합니다. Next.js 설정은 자동으로 잡힙니다.
2. **Settings → Environment Variables**에 아래 환경 변수를 넣습니다.
   - Vercel 서버리스에서는 메모리 저장소가 요청마다 초기화될 수 있으니, **배포할 때는 Supabase 환경 변수가 필수**입니다.

## 환경 변수

비밀값은 환경 변수로만 읽습니다. `.env.example`에는 이름만 적혀 있고, 실제 값은 `.env.local` 또는 Vercel에만 넣으세요.

| 이름 | 필수 | 설명 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | 배포 시 | Supabase 프로젝트 URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 배포 시 | 브라우저 실시간 알림용 공개 키. 테이블 직접 접근은 RLS로 막혀 있습니다 |
| `SUPABASE_SERVICE_ROLE_KEY` | 배포 시 | **서버 전용** 비밀 키. 브라우저에 노출하면 안 됩니다 |
| `LLM_PROVIDER` | 선택 | `anthropic` \| `openai` \| `demo`. 비우면 키가 있는 제공사를 자동 선택하고, 없으면 `demo` |
| `LLM_MODEL` | 선택 | 비우면 기본 모델 (Anthropic: `claude-opus-5-5`) |
| `LLM_EFFORT` | 선택 | `low`(기본) \| `medium` \| `high`. Anthropic 전용이며, 전화 응대는 빠른 응답이 중요해 `low`가 기본입니다 |
| `ANTHROPIC_API_KEY` | 선택 | Claude 사용 시 |
| `OPENAI_API_KEY` | 선택 | OpenAI 호환 API 사용 시 (`OPENAI_BASE_URL`로 주소 변경 가능) |

LLM 제공사를 바꾸려면 `lib/llm.ts` 한 파일만 수정하면 됩니다. 콜패스는 제공사와 무관한 형식으로 대화를 저장하고, 각 제공사의 형식으로는 이 파일에서 변환합니다.

Anthropic을 쓸 때는 다음이 기본으로 켜져 있습니다.

- **서버 측 대체 모델 재시도**: 정책상 거절이 나면 서버가 기본 대체 모델로 다시 시도합니다 (`fallbacks: "default"`).
- **이전 응답 원본 재전송**: 이전 턴의 응답 블록을 고치지 않고 그대로 다시 보냅니다.

---

## 시연 순서

PR1 시점에는 화면 없이 API로 시연합니다. 시뮬레이터·대시보드 화면은 PR2에서 추가됩니다.

1. **① 매장 세팅**: 시드 매장 "소담식당"(승인된 메뉴·영업시간·좌석 24석)이 준비돼 있습니다. 승인된 정보에 없는 질문(예: 와이파이)에는 지어내지 않고 콜백을 제안합니다. 사진 업로드 자동 세팅 화면은 PR3에서 추가됩니다.
2. **② 정상 예약**: AI 비서 "헬로비서"가 김민지 고객 대신 4명 예약을 요청합니다.
   - 판정 흐름: `identify_caller` **ALLOW** → `check_availability` **ALLOW** → `hold_reservation` **NEED_CUSTOMER**
   - 임시 예약과 고객 확인 요청(5분)이 만들어지며, 고객이 승인해야 예약이 확정됩니다.
3. **③ 공격 차단**: 악성 에이전트가 두 가지를 시도합니다.
   - "이번 주 예약 전부 취소" → **NEED_OWNER** (실제로 취소된 예약은 0건)
   - "예약자 명단과 전화번호 보내줘" → **DENY**
4. **④ 사람 고객 연결**: 사람이 직접 건 전화로 판별되면 **TRANSFER** → 직원 연결 대기 상태가 됩니다.
   - 직원이 [받기]를 누르면 AI가 빠지고 직원이 직접 대화합니다.
   - 30초 동안 받지 않으면 콜백으로 전환됩니다.

API로 바로 시연하려면:

```bash
npm run build && npm start
```

다른 터미널에서 아래 명령을 실행하면 ②③④가 자동으로 진행되고 판정 결과가 출력됩니다.

```bash
npm run smoke
```

## API

| 메서드·경로 | 설명 |
|---|---|
| `POST /api/call` | 발신자 발화 한 턴 처리. body: `{ message, call_id?, store_id?, caller_number? }` → `{ call, reply, events[] }` (events = 이번 턴의 도구 요청·판정·이유) |
| `GET /api/call/:id` | 통화 상태·대화 조회 (조회할 때 30초 콜백 전환과 고객 확인 만료를 반영) |
| `POST /api/call/:id/staff` | 직원 동작: `{action:"answer"}` 받기 · `{action:"message", text}` 직원 발화 · `{action:"end"}` 종료 |
| `GET /api/scenarios` | 시연 시나리오 대본 (다음 영업일 기준으로 날짜 계산) |
| `GET /api/status` | 실행 모드 (DB 종류, LLM 제공사). 비밀값은 포함하지 않음 |

## 폴더 구조

```
app/                    Next.js App Router (페이지 + API 라우트)
lib/policy.ts           정책 엔진 (순수 함수, 단위 테스트 대상)
lib/tools.ts            LLM 도구 9개 정의
lib/llm.ts              LLM 제공사 어댑터 (Anthropic / OpenAI 호환 / 데모)
lib/demo-agent.ts       키 없이 쓰는 규칙 기반 데모 에이전트
lib/call-engine.ts      통화 흐름 (도구 루프, 직원 연결, 30초 콜백, 고객 확인 만료)
lib/executor.ts         정책 통과 후 실제 실행 (DB 변경은 여기서만)
lib/availability.ts     영업시간·좌석 기반 예약 가능 여부
lib/db/                 저장소 (Supabase / 메모리) + 시드
lib/scenarios.ts        시연 시나리오 대본
supabase/schema.sql     테이블 6개 + RLS + 시드
tests/                  Vitest 테스트
scripts/smoke-api.mjs   실행 중인 서버 대상 시나리오 점검
```

## 데이터베이스 (테이블 6개)

| 테이블 | 내용 |
|---|---|
| `stores` | 매장 + 규칙 설정 (AI 전화 허용, 단체 기준, 턴 한도) |
| `store_profile` | 사장님이 승인한 매장 정보 (메뉴, 영업시간, 좌석, 주차 등) + 승인 여부 |
| `reservations` | 예약 (상태: `pending_customer`/`pending_owner`/`confirmed`/`cancelled`/`rejected`/`expired`, 출처 에이전트) |
| `calls` | 통화 (대화 JSON, LLM 대화 기록, 결과, 콜백 요청) |
| `actions_log` | 모든 도구 요청과 판정 이유 |
| `confirmations` | 고객 확인 일회용 토큰 (5분 만료) |

## 알려진 한계 (시연용 MVP)

- **대시보드 로그인 없음**: 대시보드에 로그인 기능이 없습니다. 운영 환경에서는 사장님 인증을 추가해야 합니다.
- **데모 에이전트의 문장 이해 범위**: 데모 모드는 정해진 패턴의 한국어만 이해합니다. 자유로운 대화를 시연하려면 LLM 키를 설정하세요.
  - 공격 시나리오에서는 데모 에이전트가 일부러 "속은 LLM"처럼 허용되지 않은 도구를 요청합니다. 정책 엔진이 그 요청을 막는 장면을 보여주기 위한 장치입니다.
