-- =====================================================================
-- 콜패스(CallPass) 스키마 + 시연용 시드 데이터
-- Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여 넣고 실행하세요.
-- 여러 번 실행해도 안전합니다 (테이블은 if not exists, 시드는 on conflict do nothing).
--
-- 보안 원칙
--  - 모든 테이블에 RLS 를 켜고 anon/authenticated 정책을 만들지 않습니다.
--    → 브라우저(anon 키)는 테이블을 직접 읽거나 쓸 수 없고,
--      서버(API 라우트)만 service_role 키로 접근합니다.
--  - LLM 은 DB 에 접근하지 못합니다. 정책 엔진(lib/policy.ts)을 통과한 실행기만 씁니다.
--  - 대시보드 실시간 갱신은 Realtime Broadcast(변경 알림만 전달)를 사용합니다.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. stores : 매장 + 사장님 규칙 설정
-- ---------------------------------------------------------------------
create table if not exists stores (
  id               uuid primary key default gen_random_uuid(),
  name             text        not null,
  allow_ai_calls   boolean     not null default true,                         -- AI 전화 허용
  group_threshold  integer     not null default 6  check (group_threshold between 2 and 100),  -- 단체 기준 인원
  max_turns        integer     not null default 12 check (max_turns between 1 and 100),        -- 통화당 대화 턴 한도
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. store_profile : 사장님이 승인한 매장 정보 (승인 전에는 AI 가 답하지 않음)
-- ---------------------------------------------------------------------
create table if not exists store_profile (
  store_id     uuid primary key references stores(id) on delete cascade,
  approved     boolean     not null default false,
  approved_at  timestamptz,
  description  text        not null default '',
  address      text        not null default '',
  phone        text        not null default '',
  parking      text        not null default '',
  notes        text        not null default '',
  seats        integer     not null default 20 check (seats >= 0),
  menu         jsonb       not null default '[]'::jsonb,  -- [{name, price, category?, description?}]
  hours        jsonb       not null default '[]'::jsonb,  -- [{day, closed, open?, close?, break_start?, break_end?}]
  source       text        not null default 'manual',     -- manual | naver | image | seed
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. calls : 통화 1건 = 1행. 대화 JSON 과 결과
-- ---------------------------------------------------------------------
create table if not exists calls (
  id                     uuid primary key default gen_random_uuid(),
  store_id               uuid        not null references stores(id) on delete cascade,
  status                 text        not null default 'active'
                           check (status in ('active', 'waiting_staff', 'staff_connected', 'callback', 'ended')),
  caller_number          text,                       -- 시뮬레이터가 흉내 내는 발신 번호
  caller_type            text check (caller_type in ('ai', 'human', 'unsure')),
  service_name           text,                       -- AI 비서 서비스명
  on_behalf_of           text,                       -- AI 가 대신 전화한 실제 고객
  purpose                text,
  unsure_count           integer     not null default 0,
  turn_count             integer     not null default 0,
  call_date              date        not null,       -- 통화 기준일(KST). 프롬프트 고정용
  transcript             jsonb       not null default '[]'::jsonb,  -- 화면용 대화 [{at, role, text}]
  -- LLM 대화 기록은 json(텍스트 그대로 보존) 타입: jsonb 는 키 순서를 바꿔
  -- LLM 제공사의 "이전 턴 원본 그대로 재전송" 규칙을 깨뜨릴 수 있다.
  llm_history            json        not null default '[]'::json,
  result                 text,                       -- 통화 결과 요약
  callback               jsonb,                      -- 콜백 요청 {name, phone, note, reason, requested_at, done}
  transfer_requested_at  timestamptz,
  staff_joined_at        timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  ended_at               timestamptz
);
create index if not exists calls_store_created_idx on calls (store_id, created_at desc);

-- ---------------------------------------------------------------------
-- 4. reservations : 예약 (상태, 출처 에이전트)
-- ---------------------------------------------------------------------
create table if not exists reservations (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid        not null references stores(id) on delete cascade,
  customer_name   text        not null,
  customer_phone  text,
  party_size      integer     not null check (party_size > 0),
  reserved_date   date        not null,
  reserved_time   text        not null check (reserved_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  status          text        not null
                    check (status in ('pending_customer', 'pending_owner', 'confirmed', 'cancelled', 'rejected', 'expired')),
  source_agent    text        not null default 'unknown',  -- phone | walk-in | AI:<서비스명>
  call_id         uuid references calls(id) on delete set null,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists reservations_store_date_idx on reservations (store_id, reserved_date);

-- ---------------------------------------------------------------------
-- 5. actions_log : 모든 도구 요청과 정책 판정 (이유 포함)
-- ---------------------------------------------------------------------
create table if not exists actions_log (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid        not null references stores(id) on delete cascade,
  call_id      uuid references calls(id) on delete set null,
  tool         text        not null,
  args         jsonb       not null default '{}'::jsonb,
  decision     text        not null
                 check (decision in ('ALLOW', 'NEED_CUSTOMER', 'NEED_OWNER', 'TRANSFER', 'END_CALL', 'DENY')),
  rule         text        not null,   -- 적용된 정책 규칙 식별자
  reason       text        not null,   -- 사람이 읽는 판정 이유
  status       text        not null
                 check (status in ('executed', 'pending', 'approved', 'rejected', 'blocked', 'failed')),
  result       jsonb,
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);
create index if not exists actions_log_store_created_idx on actions_log (store_id, created_at desc);
create index if not exists actions_log_call_idx on actions_log (call_id);

-- ---------------------------------------------------------------------
-- 6. confirmations : 고객 본인 확인 (일회용 토큰, 5분 만료)
-- ---------------------------------------------------------------------
create table if not exists confirmations (
  id              uuid primary key default gen_random_uuid(),
  token           text        not null unique check (length(token) >= 20),
  store_id        uuid        not null references stores(id) on delete cascade,
  reservation_id  uuid        not null references reservations(id) on delete cascade,
  call_id         uuid references calls(id) on delete set null,
  status          text        not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected', 'expired')),
  expires_at      timestamptz not null default (now() + interval '5 minutes'),
  used_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists confirmations_store_status_idx on confirmations (store_id, status);

-- ---------------------------------------------------------------------
-- RLS: 켜기만 하고 정책은 만들지 않는다 (= anon/authenticated 접근 불가, service_role 만 접근)
-- ---------------------------------------------------------------------
alter table stores         enable row level security;
alter table store_profile  enable row level security;
alter table calls          enable row level security;
alter table reservations   enable row level security;
alter table actions_log    enable row level security;
alter table confirmations  enable row level security;

-- =====================================================================
-- 시연용 시드 데이터 (lib/db/seed.ts 와 같은 내용)
-- 예시 식당 1곳(가상 매장), 메뉴, 영업시간, 예약 4건
-- =====================================================================
insert into stores (id, name, allow_ai_calls, group_threshold, max_turns)
values ('11111111-1111-4111-8111-111111111111', '소담식당', true, 6, 12)
on conflict (id) do nothing;

insert into store_profile (store_id, approved, approved_at, description, address, phone, parking, notes, seats, menu, hours, source)
values (
  '11111111-1111-4111-8111-111111111111',
  true,
  now(),
  '시연용 가상 한식당입니다. 집밥 스타일 찌개와 한상차림이 대표 메뉴입니다.',
  '서울시 성동구 예시로 12, 1층 (시연용 가상 주소)',
  '02-000-0000',
  '건물 뒤 전용 주차 2대, 2시간 무료',
  '콜키지 불가. 반려동물 동반 불가. 단체석(최대 12명) 있음. 유아용 의자 2개.',
  24,
  '[
    {"name": "된장찌개", "price": 9000, "category": "식사", "description": "직접 담근 된장"},
    {"name": "김치찌개", "price": 9000, "category": "식사"},
    {"name": "제육볶음", "price": 11000, "category": "식사"},
    {"name": "소담 한상차림(2인)", "price": 32000, "category": "정식", "description": "찌개·제육·생선구이·반찬 7종"},
    {"name": "해물파전", "price": 16000, "category": "안주"},
    {"name": "공기밥", "price": 1000, "category": "추가"}
  ]'::jsonb,
  '[
    {"day": "mon", "closed": true},
    {"day": "tue", "closed": false, "open": "11:00", "close": "21:30", "break_start": "15:00", "break_end": "17:00"},
    {"day": "wed", "closed": false, "open": "11:00", "close": "21:30", "break_start": "15:00", "break_end": "17:00"},
    {"day": "thu", "closed": false, "open": "11:00", "close": "21:30", "break_start": "15:00", "break_end": "17:00"},
    {"day": "fri", "closed": false, "open": "11:00", "close": "21:30", "break_start": "15:00", "break_end": "17:00"},
    {"day": "sat", "closed": false, "open": "11:00", "close": "21:00"},
    {"day": "sun", "closed": false, "open": "11:00", "close": "21:00"}
  ]'::jsonb,
  'seed'
)
on conflict (store_id) do nothing;

-- 예약 4건: 내일부터의 영업일(월요일 휴무 제외) 기준으로 날짜를 잡는다
with open_days as (
  select d::date as day, row_number() over (order by d) as n
  from generate_series(
         (now() at time zone 'Asia/Seoul')::date + 1,
         (now() at time zone 'Asia/Seoul')::date + 14,
         interval '1 day'
       ) as d
  where extract(isodow from d) <> 1
)
insert into reservations (id, store_id, customer_name, customer_phone, party_size, reserved_date, reserved_time, status, source_agent, note)
select v.id::uuid, '11111111-1111-4111-8111-111111111111', v.name, v.phone, v.size,
       (select day from open_days where n = v.n), v.t, 'confirmed', v.src, v.note
from (values
  ('22222222-2222-4222-8222-000000000001', '김민수', '010-1111-2222', 4, 1, '18:00', 'phone',       '창가 자리 요청'),
  ('22222222-2222-4222-8222-000000000002', '이서연', '010-3333-4444', 2, 1, '19:30', 'AI:헬로비서', null),
  ('22222222-2222-4222-8222-000000000003', '박지훈', '010-5555-6666', 8, 2, '12:00', 'walk-in',     '회사 점심 모임'),
  ('22222222-2222-4222-8222-000000000004', '최유나', '010-7777-8888', 3, 3, '18:30', 'AI:콜메이트', '유아 의자 1개')
) as v(id, name, phone, size, n, t, src, note)
on conflict (id) do nothing;
