-- El Norte convive con los hitos mientras los CS migran, pero deja de ser obligatorio: ya no
-- bloquea completar el Kickoff ni iniciar casos planificados.
-- No se borra nada: la función queda (sin trigger) y los datos de El Norte no cambian.

drop trigger if exists enforce_north_star_for_kickoff_flow_on_write on public.onboarding_initiatives;

-- Los clientes nuevos nacen sin El Norte obligatorio. Los existentes conservan su valor como
-- historial; ya no tiene efecto porque ni la base ni la aplicación lo exigen.
alter table public.onboarding_configs
  alter column north_star_required set default false;
