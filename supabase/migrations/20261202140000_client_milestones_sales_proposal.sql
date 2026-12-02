-- Hitos desde la propuesta de Dinterweb. Un hito pertenece a un cliente o a una propuesta; al
-- activarse la propuesta (se crea o asigna el cliente) se le llena client_id a sus hitos.
-- Una propuesta puede no tener hitos. El máximo de 3 activos aplica igual en la propuesta.

alter table public.client_milestones
  alter column client_id drop not null;

alter table public.client_milestones
  add column if not exists sales_proposal_id uuid references public.sales_proposals(id) on delete cascade;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'client_milestones_has_owner'
  ) then
    alter table public.client_milestones
      add constraint client_milestones_has_owner
      check (client_id is not null or sales_proposal_id is not null);
  end if;
end $$;

create index if not exists client_milestones_sales_proposal_idx
  on public.client_milestones (sales_proposal_id)
  where deleted_at is null;

-- Un solo hito actual por propuesta mientras aún no tiene cliente.
create unique index if not exists client_milestones_one_current_proposal_idx
  on public.client_milestones (sales_proposal_id)
  where is_current and status = 'active' and deleted_at is null and client_id is null;

-- Máximo 3 activos: por cliente si ya lo tiene; si no, por propuesta. También se revisa al
-- asignar el cliente (update de client_id).
create or replace function public.enforce_max_active_client_milestones()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  active_count integer;
begin
  if new.status = 'active' and new.deleted_at is null then
    if new.client_id is not null then
      perform pg_advisory_xact_lock(hashtextextended('client_milestones:' || new.client_id::text, 0));

      select count(*) into active_count
      from public.client_milestones m
      where m.client_id = new.client_id
        and m.status = 'active'
        and m.deleted_at is null
        and m.id <> new.id;
    else
      perform pg_advisory_xact_lock(
        hashtextextended('client_milestones:proposal:' || new.sales_proposal_id::text, 0)
      );

      select count(*) into active_count
      from public.client_milestones m
      where m.sales_proposal_id = new.sales_proposal_id
        and m.client_id is null
        and m.status = 'active'
        and m.deleted_at is null
        and m.id <> new.id;
    end if;

    if active_count >= 3 then
      raise exception 'Un cliente no puede tener mas de 3 hitos activos. Cumple o descarta uno antes de activar otro.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists client_milestones_max_active on public.client_milestones;
create trigger client_milestones_max_active
before insert or update of status, deleted_at, client_id on public.client_milestones
for each row execute procedure public.enforce_max_active_client_milestones();
