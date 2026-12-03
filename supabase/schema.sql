-- =====================================================================
-- Diacontrol: esquema do Supabase
-- Cole este ficheiro inteiro no SQL Editor do Supabase e clique em Run.
-- É seguro executar mais do que uma vez.
-- =====================================================================

-- ---------- Perfis (uma linha por conta, com o estado de aprovação) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  nome        text not null default '',
  status      text not null default 'pendente' check (status in ('pendente','aprovado','recusado')),
  is_admin    boolean not null default false,
  criado_em   timestamptz not null default now(),
  decidido_em timestamptz
);

-- Novidades ao entrar: dia em que a conta viu a mensagem pela última vez.
alter table public.profiles add column if not exists novidades_visto_em date;

create or replace function public.marcar_novidades_vistas() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set novidades_visto_em = current_date where id = auth.uid();
$$;
revoke all on function public.marcar_novidades_vistas() from public, anon;
grant execute on function public.marcar_novidades_vistas() to authenticated;

-- ---------- Funções auxiliares (usadas pelas regras de acesso) ----------
create or replace function public.is_approved() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'aprovado');
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and status = 'aprovado' and is_admin);
$$;

-- ---------- Criação automática do perfil quando alguém se regista ----------
-- O admin geral é a conta com este email. Só é aprovada como admin depois de
-- o email estar confirmado, por isso ninguém consegue "roubar" o lugar.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := lower(new.email) = lower('hickenbick.diatosta@gmail.com')
                     and new.email_confirmed_at is not null;
begin
  insert into public.profiles (id, email, nome, status, is_admin, decidido_em)
  values (
    new.id,
    new.email,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'nome'), ''), split_part(new.email, '@', 1)), 80),
    case when v_admin then 'aprovado' else 'pendente' end,
    v_admin,
    case when v_admin then now() end
  )
  on conflict (id) do nothing;
  return new;
end $$;

create or replace function public.handle_user_confirmed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null
     and lower(new.email) = lower('hickenbick.diatosta@gmail.com') then
    update public.profiles
       set status = 'aprovado', is_admin = true, decidido_em = now()
     where id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row execute function public.handle_user_confirmed();

-- Caso o admin já tenha uma conta criada antes de este ficheiro ser executado:
insert into public.profiles (id, email, nome, status, is_admin, decidido_em)
select u.id, u.email, left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'nome'), ''), split_part(u.email, '@', 1)), 80),
       case when lower(u.email) = lower('hickenbick.diatosta@gmail.com') and u.email_confirmed_at is not null then 'aprovado' else 'pendente' end,
       lower(u.email) = lower('hickenbick.diatosta@gmail.com') and u.email_confirmed_at is not null,
       case when lower(u.email) = lower('hickenbick.diatosta@gmail.com') and u.email_confirmed_at is not null then now() end
from auth.users u
on conflict (id) do nothing;

-- ---------- Tabelas de dados ----------
create table if not exists public.equipamentos (
  id        uuid primary key default gen_random_uuid(),
  numero    text not null unique check (char_length(numero) between 1 and 60),
  nome      text not null check (char_length(nome) between 1 and 200),
  setor     text not null default '' check (char_length(setor) <= 80),
  criado_em timestamptz not null default now()
);
alter table public.equipamentos add column if not exists marca text not null default '' check (char_length(marca) <= 80);

create table if not exists public.planos (
  id             uuid primary key default gen_random_uuid(),
  equipamento_id uuid not null references public.equipamentos(id) on delete cascade,
  tarefa         text not null check (char_length(tarefa) between 1 and 200),
  dias           integer not null check (dias between 1 and 3650),
  ultima         date,
  inicio         date not null default current_date,
  criado_em      timestamptz not null default now()
);
create index if not exists planos_equipamento_idx on public.planos (equipamento_id);

create table if not exists public.execucoes (
  id             uuid primary key default gen_random_uuid(),
  equipamento_id uuid not null references public.equipamentos(id) on delete cascade,
  plano_id       uuid references public.planos(id) on delete set null,
  data           date not null,
  tarefa         text not null,
  por            text not null,
  obs            text not null default '' check (char_length(obs) <= 600),
  user_id        uuid default auth.uid(),
  criado_em      timestamptz not null default now()
);
create index if not exists execucoes_equipamento_idx on public.execucoes (equipamento_id, data desc);
create index if not exists execucoes_data_idx on public.execucoes (data desc);

-- ---------- Detalhes da execução e registo de uma manutenção (feito no servidor) ----------
-- O nome de quem executou vem do perfil da conta, por isso não pode ser falsificado.
alter table public.equipamentos
  add column if not exists transporta text not null default '' check (char_length(transporta) <= 80);

alter table public.execucoes
  add column if not exists timing smallint check (timing in (1, 2, 3)),   -- 1 Prematura, 2 Oportuna, 3 Tardia
  add column if not exists chum_identificadas integer check (chum_identificadas >= 0),
  add column if not exists chum_lubrificadas  integer check (chum_lubrificadas >= 0),
  add column if not exists outras_manut text not null default '' check (char_length(outras_manut) <= 300),
  add column if not exists material     text not null default '' check (char_length(material) <= 200);

-- Nova versão do registo (substitui a anterior, que só tinha 3 parâmetros).
drop function if exists public.registar_execucao(uuid, date, text);
create or replace function public.registar_execucao(
  p_plano uuid, p_data date, p_obs text default '',
  p_timing smallint default null, p_chum_ident integer default null, p_chum_lub integer default null,
  p_outras text default '', p_material text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_plano public.planos;
  v_por   text;
begin
  if not public.is_approved() then
    raise exception 'Sem permissão' using errcode = '42501';
  end if;
  if p_data is null or p_data > current_date + 1 then
    raise exception 'Data inválida' using errcode = '22023';
  end if;
  select * into v_plano from public.planos where id = p_plano;
  if not found then
    raise exception 'Plano não encontrado' using errcode = 'P0002';
  end if;
  select coalesce(nullif(nome, ''), email) into v_por from public.profiles where id = auth.uid();

  insert into public.execucoes (equipamento_id, plano_id, data, tarefa, por, obs, timing, chum_identificadas, chum_lubrificadas, outras_manut, material)
  values (v_plano.equipamento_id, v_plano.id, p_data, v_plano.tarefa, v_por, left(coalesce(p_obs, ''), 600),
          p_timing, p_chum_ident, p_chum_lub, left(coalesce(p_outras, ''), 300), left(coalesce(p_material, ''), 200));

  update public.planos
     set ultima = greatest(coalesce(ultima, p_data), p_data)
   where id = p_plano;
end $$;

revoke all on function public.registar_execucao(uuid, date, text, smallint, integer, integer, text, text) from public, anon;
grant execute on function public.registar_execucao(uuid, date, text, smallint, integer, integer, text, text) to authenticated;

-- ---------- Responsável por tarefa ----------
alter table public.planos
  add column if not exists responsavel_id uuid references public.profiles(id) on delete set null;
create index if not exists planos_responsavel_idx on public.planos (responsavel_id);

-- Lista dos membros aprovados (id e nome) para qualquer conta aprovada escolher o responsável.
-- Só devolve nome, nunca o email.
create or replace function public.listar_equipa() returns table (id uuid, nome text)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(p.nome, ''), p.email) as nome
    from public.profiles p
   where public.is_approved() and p.status = 'aprovado'
   order by 2;
$$;
revoke all on function public.listar_equipa() from public, anon;
grant execute on function public.listar_equipa() to authenticated;

-- ---------- Regras de acesso (RLS) ----------
alter table public.profiles     enable row level security;
alter table public.equipamentos enable row level security;
alter table public.planos       enable row level security;
alter table public.execucoes    enable row level security;

-- Perfis: cada pessoa vê o seu; o admin vê e altera todos.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Equipamentos: contas aprovadas leem, criam e editam; só o admin apaga.
drop policy if exists equip_select on public.equipamentos;
create policy equip_select on public.equipamentos for select to authenticated using (public.is_approved());
drop policy if exists equip_insert on public.equipamentos;
create policy equip_insert on public.equipamentos for insert to authenticated with check (public.is_approved());
drop policy if exists equip_update on public.equipamentos;
create policy equip_update on public.equipamentos for update to authenticated using (public.is_approved()) with check (public.is_approved());
drop policy if exists equip_delete on public.equipamentos;
create policy equip_delete on public.equipamentos for delete to authenticated using (public.is_admin());

-- Planos: contas aprovadas fazem tudo.
drop policy if exists planos_all on public.planos;
create policy planos_all on public.planos for all to authenticated
  using (public.is_approved()) with check (public.is_approved());

-- Execuções: contas aprovadas leem; o registo passa pela função acima; só o admin apaga.
drop policy if exists exec_select on public.execucoes;
create policy exec_select on public.execucoes for select to authenticated using (public.is_approved());
drop policy if exists exec_delete on public.execucoes;
create policy exec_delete on public.execucoes for delete to authenticated using (public.is_admin());

-- Quem não tem sessão (anon) não acede a nada.
revoke all on public.profiles, public.equipamentos, public.planos, public.execucoes from anon;
