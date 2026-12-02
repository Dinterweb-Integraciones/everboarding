-- Hito actual elegido a mano. Sin ninguno marcado, el actual es el activo con fecha objetivo más
-- próxima. Solo puede haber un hito actual activo por cliente. Migración aditiva.

alter table public.client_milestones
  add column if not exists is_current boolean not null default false;

create unique index if not exists client_milestones_one_current_idx
  on public.client_milestones (client_id)
  where is_current and status = 'active' and deleted_at is null;
