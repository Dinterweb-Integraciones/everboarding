-- Tipo de hito (opcional): hábito instalado, indicador predictivo o dato visible.
-- Migración aditiva; los hitos existentes quedan sin tipo.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'client_milestone_kind') then
    create type public.client_milestone_kind as enum ('habit', 'leading_indicator', 'visible_data');
  end if;
end $$;

alter table public.client_milestones
  add column if not exists kind public.client_milestone_kind;
