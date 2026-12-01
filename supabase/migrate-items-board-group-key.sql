-- 보드 묶음 키
-- 고객이 SMD / 후공정 품목코드를 나눠 줄 때, 같은 보드의 두 품목을 같은 키로 묶어
-- 생산에서 한 보드로 보이게 합니다. 발주·출하·명세는 품목(코드) 그대로 1:1 유지합니다.
-- Supabase SQL Editor에서 실행하세요.

alter table public.items
  add column if not exists board_group_key text not null default '';

comment on column public.items.board_group_key is
  '같은 보드의 SMD·후공정 품목 묶음 키 (고객사 내 동일 문자열). 비우면 묶지 않음';

do $$
begin
  if to_regclass('public.schema_migrations') is not null then
    insert into public.schema_migrations (filename)
    values ('migrate-items-board-group-key.sql')
    on conflict do nothing;
  end if;
end $$;
