-- Hitos por cliente. Conviven con El Norte: esta migración es solo aditiva y no toca
-- onboarding_configs, onboarding_north_star_history ni sus triggers.
--
-- Estados:
--   pending   -> registrado, todavía no activo (en espera)
--   active    -> en curso; máximo 3 por cliente (garantizado por trigger)
--   completed -> cumplido (historial)
--   discarded -> dejó de ser relevante (historial)
-- La prioridad entre hitos se mide por target_date (luego created_at); el primer activo es el actual.

do $$
begin
  if not exists (select 1 from pg_type where typname = 'client_milestone_status') then
    create type public.client_milestone_status as enum ('pending', 'active', 'completed', 'discarded');
  end if;
end $$;

create table if not exists public.client_milestones (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text,
  target_date date,
  status public.client_milestone_status not null default 'pending',
  completion_note text,
  discard_reason text,
  completed_at timestamptz,
  completed_by_user_id uuid references auth.users(id) on delete set null,
  discarded_at timestamptz,
  discarded_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_by_client boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by_user_id uuid references auth.users(id) on delete set null,
  deleted_at timestamptz,
  constraint client_milestones_completed_consistency check (
    (status = 'completed') = (completed_at is not null)
  ),
  constraint client_milestones_discarded_consistency check (
    (status = 'discarded') = (discarded_at is not null)
  )
);

create index if not exists client_milestones_client_status_idx
  on public.client_milestones (client_id, status, target_date)
  where deleted_at is null;

drop trigger if exists set_client_milestones_updated_at on public.client_milestones;
create trigger set_client_milestones_updated_at
before update on public.client_milestones
for each row execute procedure public.set_current_timestamp_updated_at();

-- Máximo 3 hitos activos por cliente. El bloqueo consultivo por cliente evita que dos
-- escrituras simultáneas pasen el conteo a la vez.
create or replace function public.enforce_max_active_client_milestones()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'active' and new.deleted_at is null then
    perform pg_advisory_xact_lock(hashtextextended('client_milestones:' || new.client_id::text, 0));

    if (
      select count(*)
      from public.client_milestones m
      where m.client_id = new.client_id
        and m.status = 'active'
        and m.deleted_at is null
        and m.id <> new.id
    ) >= 3 then
      raise exception 'Un cliente no puede tener mas de 3 hitos activos. Cumple o descarta uno antes de activar otro.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists client_milestones_max_active on public.client_milestones;
create trigger client_milestones_max_active
before insert or update of status, deleted_at on public.client_milestones
for each row execute procedure public.enforce_max_active_client_milestones();

alter table public.client_milestones enable row level security;

drop policy if exists "client_milestones_select_accessible" on public.client_milestones;
create policy "client_milestones_select_accessible"
on public.client_milestones
for select
to authenticated
using (public.can_view_client(client_id));

drop policy if exists "client_milestones_manage_editors" on public.client_milestones;
create policy "client_milestones_manage_editors"
on public.client_milestones
for all
to authenticated
using (public.can_edit_client(client_id))
with check (public.can_edit_client(client_id));
