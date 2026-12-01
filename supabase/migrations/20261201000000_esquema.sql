-- Esquema del motor de prospección (Postgres en Supabase). Versión de portafolio: un solo negocio; en producción
-- cada tabla llevaba tenant_id con RLS.
-- Garantías que viven en la base, no solo en el código:
--   1. Idempotencia de entrada: un id de proveedor repetido no se inserta dos veces (índice único).
--   2. Lista blanca de transiciones: un trigger rechaza cualquier cambio de etapa que flow.ts no pueda producir.
--   3. Todo mensaje saliente se registra en `outbox` antes de enviarse.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.prospects (
  id bigint generated always as identity primary key,
  name text not null,
  category text,
  phone text not null unique,
  website text,
  redes boolean not null default false,
  stage text not null default 'nuevo',
  stage_at timestamptz not null default now(),
  arm text,
  bot_paused_until timestamptz,
  created_at timestamptz not null default now()
);

create table public.messages (
  id bigint generated always as identity primary key,
  prospect_id bigint not null references public.prospects (id),
  direction text not null check (direction in ('in', 'out', 'human')),
  body text not null,
  provider_id text,
  status text not null,
  kind text,
  intent text,
  at timestamptz not null default now()
);
create unique index messages_inbound_once on public.messages (provider_id) where direction = 'in' and provider_id is not null;
create index on public.messages (prospect_id, at);
create index on public.messages (provider_id);

create table public.outbox (
  id bigint generated always as identity primary key,
  prospect_id bigint not null references public.prospects (id),
  kind text not null,
  items jsonb not null,
  send_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  result text,
  created_at timestamptz not null default now()
);
create index on public.outbox (status, send_at);

create table public.alerts (
  id bigint generated always as identity primary key,
  prospect_id bigint references public.prospects (id),
  reason text not null,
  at timestamptz not null default now(),
  resolved_at timestamptz
);

-- Traza de cada respuesta del agente: intentos con su veredicto, herramientas, pase, tokens y latencia.
create table public.ai_turns (
  id bigint generated always as identity primary key,
  prospect_id bigint not null references public.prospects (id),
  at timestamptz not null default now(),
  model text not null,
  attempts jsonb not null,
  text text,
  blocked text,
  warnings text[] not null default '{}',
  tools jsonb not null default '[]',
  handoff text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  ms int not null default 0
);
create index on public.ai_turns (at);

create table public.citas (
  id bigint generated always as identity primary key,
  prospect_id bigint not null references public.prospects (id),
  fecha date not null,
  franja text not null check (franja in ('mañana', 'tarde')),
  at timestamptz not null default now()
);

create table public.prospect_events (
  id bigint generated always as identity primary key,
  prospect_id bigint not null references public.prospects (id),
  from_stage text,
  to_stage text,
  event text not null,
  at timestamptz not null default now()
);
create index on public.prospect_events (prospect_id, at);

-- Información oficial del negocio, con búsqueda de texto completo en español.
create table public.knowledge (
  id bigint generated always as identity primary key,
  title text not null,
  content text not null,
  fts tsvector generated always as (to_tsvector('spanish', title || ' ' || content)) stored
);
create index on public.knowledge using gin (fts);

create table public.stage_transitions (
  from_stage text not null,
  to_stage text not null,
  primary key (from_stage, to_stage)
);

-- Generado desde src/core/flow.ts con `deno task gen-sql`; tests/sync_test.ts falla si se desincroniza.
-- @transiciones inicio
insert into public.stage_transitions (from_stage, to_stage) values
  ('apertura_enviada', 'cerrado'),
  ('apertura_enviada', 'conversacion'),
  ('apertura_enviada', 'ganado'),
  ('apertura_enviada', 'humano'),
  ('apertura_enviada', 'interesado'),
  ('apertura_enviada', 'numero_ajeno'),
  ('apertura_enviada', 'opt_out'),
  ('apertura_enviada', 'reconfirmacion_enviada'),
  ('apertura_enviada', 'seguimiento_enviado'),
  ('cerrado', 'conversacion'),
  ('cerrado', 'ganado'),
  ('cerrado', 'humano'),
  ('cerrado', 'interesado'),
  ('cerrado', 'numero_ajeno'),
  ('cerrado', 'opt_out'),
  ('cierre_enviado', 'cerrado'),
  ('cierre_enviado', 'conversacion'),
  ('cierre_enviado', 'ganado'),
  ('cierre_enviado', 'humano'),
  ('cierre_enviado', 'interesado'),
  ('cierre_enviado', 'numero_ajeno'),
  ('cierre_enviado', 'opt_out'),
  ('cierre_enviado', 'reconfirmacion_enviada'),
  ('cita_agendada', 'cerrado'),
  ('cita_agendada', 'ganado'),
  ('cita_agendada', 'humano'),
  ('cita_agendada', 'numero_ajeno'),
  ('cita_agendada', 'opt_out'),
  ('conversacion', 'cerrado'),
  ('conversacion', 'cita_agendada'),
  ('conversacion', 'ganado'),
  ('conversacion', 'humano'),
  ('conversacion', 'interesado'),
  ('conversacion', 'numero_ajeno'),
  ('conversacion', 'opt_out'),
  ('humano', 'cerrado'),
  ('humano', 'conversacion'),
  ('humano', 'ganado'),
  ('humano', 'numero_ajeno'),
  ('humano', 'opt_out'),
  ('interesado', 'conversacion'),
  ('interesado', 'ganado'),
  ('interesado', 'humano'),
  ('interesado', 'numero_ajeno'),
  ('interesado', 'opt_out'),
  ('interesado', 'paquete_enviado'),
  ('nuevo', 'apertura_enviada'),
  ('nuevo', 'humano'),
  ('nuevo', 'numero_ajeno'),
  ('nuevo', 'opt_out'),
  ('numero_ajeno', 'humano'),
  ('paquete_enviado', 'cerrado'),
  ('paquete_enviado', 'cierre_enviado'),
  ('paquete_enviado', 'conversacion'),
  ('paquete_enviado', 'ganado'),
  ('paquete_enviado', 'humano'),
  ('paquete_enviado', 'numero_ajeno'),
  ('paquete_enviado', 'opt_out'),
  ('reconfirmacion_enviada', 'cerrado'),
  ('reconfirmacion_enviada', 'conversacion'),
  ('reconfirmacion_enviada', 'ganado'),
  ('reconfirmacion_enviada', 'humano'),
  ('reconfirmacion_enviada', 'interesado'),
  ('reconfirmacion_enviada', 'numero_ajeno'),
  ('reconfirmacion_enviada', 'opt_out'),
  ('reconfirmacion_enviada', 'seguimiento_enviado'),
  ('seguimiento_enviado', 'cerrado'),
  ('seguimiento_enviado', 'cierre_enviado'),
  ('seguimiento_enviado', 'conversacion'),
  ('seguimiento_enviado', 'ganado'),
  ('seguimiento_enviado', 'humano'),
  ('seguimiento_enviado', 'interesado'),
  ('seguimiento_enviado', 'numero_ajeno'),
  ('seguimiento_enviado', 'opt_out'),
  ('seguimiento_enviado', 'reconfirmacion_enviada');
-- @transiciones fin

create or replace function public.guard_stage() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.stage is distinct from old.stage then
    if not exists (select 1 from public.stage_transitions t where t.from_stage = old.stage and t.to_stage = new.stage) then
      raise exception 'transición no permitida: % -> % (prospecto %)', old.stage, new.stage, old.id using errcode = 'P0001';
    end if;
    new.stage_at := now();
  end if;
  return new;
end $$;
create trigger prospects_guard_stage before update of stage on public.prospects
  for each row execute function public.guard_stage();

create or replace function public.search_knowledge(p_query text, p_limit int default 3)
returns table (title text, content text) language sql stable set search_path = public as $$
  select k.title, k.content from public.knowledge k
  where k.fts @@ websearch_to_tsquery('spanish', p_query)
  order by ts_rank(k.fts, websearch_to_tsquery('spanish', p_query)) desc
  limit p_limit
$$;

-- Nada es público: solo las Edge Functions (service_role) leen y escriben.
alter table public.prospects enable row level security;
alter table public.messages enable row level security;
alter table public.outbox enable row level security;
alter table public.alerts enable row level security;
alter table public.ai_turns enable row level security;
alter table public.citas enable row level security;
alter table public.prospect_events enable row level security;
alter table public.knowledge enable row level security;
alter table public.stage_transitions enable row level security;
revoke all on function public.search_knowledge(text, int) from public, anon, authenticated;

-- El worker corre cada minuto. La URL y el secreto viven en Vault (se cargan a mano, nunca en una migración):
--   select vault.create_secret('https://<proyecto>.supabase.co/functions/v1/worker', 'worker_url');
--   select vault.create_secret('<WORKER_SECRET>', 'worker_secret');
select cron.schedule(
  'worker-cada-minuto',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'worker_url'),
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'worker_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
  $$
);
