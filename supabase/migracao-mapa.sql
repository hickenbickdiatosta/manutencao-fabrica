-- Mapa das linhas de produção (aba "Mapa").
-- Executar uma vez no Supabase: SQL Editor > New query > colar tudo > Run. Pode ser repetido sem problema.
-- Cada linha da tabela é um mapa (ex.: P1S). Os ramais e as máquinas ficam em JSON na coluna "ramais".
-- Quem tem conta aprovada vê e edita os mapas; só o administrador apaga um mapa inteiro.

create table if not exists public.mapas (
  id             uuid primary key default gen_random_uuid(),
  nome           text not null check (char_length(nome) between 1 and 80),
  ordem          integer not null default 0,
  ramais         jsonb not null default '[]'::jsonb check (jsonb_typeof(ramais) = 'array' and pg_column_size(ramais) < 500000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  atualizado_por text not null default '' check (char_length(atualizado_por) <= 120)
);

-- Local da linha (o mesmo "Setor" atribuído às máquinas em Equipamentos, ex.: P1S).
alter table public.mapas add column if not exists local text not null default '' check (char_length(local) <= 80);

alter table public.mapas enable row level security;

drop policy if exists mapas_select on public.mapas;
create policy mapas_select on public.mapas for select to authenticated using (public.is_approved());
drop policy if exists mapas_insert on public.mapas;
create policy mapas_insert on public.mapas for insert to authenticated with check (public.is_approved());
drop policy if exists mapas_update on public.mapas;
create policy mapas_update on public.mapas for update to authenticated using (public.is_approved()) with check (public.is_approved());
drop policy if exists mapas_delete on public.mapas;
create policy mapas_delete on public.mapas for delete to authenticated using (public.is_admin());

-- Mapas criados por uma versão anterior deste ficheiro: preencher o local e separar o nome da linha.
update public.mapas set local = 'P1S', nome = 'Linha P1S' where local = '' and nome = 'P1S · Polo 1 Superior';
update public.mapas set local = 'PG2' where local = '' and nome = 'PG2';

-- Mapas iniciais (só são criados se ainda não houver nenhum mapa).
insert into public.mapas (nome, local, ordem, ramais)
select v.nome, v.local, v.ordem, v.ramais::jsonb
from (values
  ('Linha P1S', 'P1S', 1, '[{"id":"r1","nome":"Principal","origem":null,"destino":null,"continua":"PG2","maquinas":[{"id":"m1","numero":"188","nome":"Transp. tela","notas":""},{"id":"m2","numero":"190","nome":"Cortadora","notas":""},{"id":"m3","numero":"292","nome":"Transp. c/ ajuste de altura","notas":""},{"id":"m4","numero":"293","nome":"Separadora/depositadora","notas":""},{"id":"m5","numero":"295","nome":"Transp. tela","notas":""},{"id":"m6","numero":"194","nome":"Forno","notas":""},{"id":"m7","numero":"195","nome":"Transp. tela","notas":""},{"id":"m8","numero":"196","nome":"Transp. derivação","notas":""},{"id":"m9","numero":"197","nome":"Máq. alinhar testos","notas":""},{"id":"m10","numero":"208","nome":"Transp. tela ord.","notas":""},{"id":"m11","numero":"209","nome":"Transp. tela ord.","notas":""},{"id":"m12","numero":"211","nome":"Levanta os testos","notas":""},{"id":"m13","numero":"212","nome":"Transp. ordenada TP tela","notas":""},{"id":"m14","numero":"213","nome":"Transp. ordenada TP tela","notas":""},{"id":"m15","numero":"214","nome":"Transp. ordenada TP tela","notas":""},{"id":"m16","numero":"215","nome":"Transp. testos em linha","notas":""},{"id":"m17","numero":"","nome":"Emb. horizontal Simonna","notas":""}]},{"id":"r2","nome":"Derivação","origem":"m8","destino":"m10","continua":"","maquinas":[{"id":"m18","numero":"286","nome":"Transp. chão","notas":""},{"id":"m19","numero":"287","nome":"Transp. vertical (sobe)","notas":""},{"id":"m20","numero":"288","nome":"Transp. aéreo","notas":""},{"id":"m21","numero":"289","nome":"Transp. aéreo","notas":""},{"id":"m22","numero":"290","nome":"Transp. vertical (desce)","notas":""},{"id":"m23","numero":"236","nome":"Transp. malha TP","notas":""}]}]'),
  ('PG2', 'PG2', 2, '[{"id":"r1","nome":"Principal","origem":null,"destino":null,"continua":"","maquinas":[]}]')
) as v(nome, local, ordem, ramais)
where not exists (select 1 from public.mapas);

-- Confirmação: deve mostrar os mapas criados.
select nome, local, jsonb_array_length(ramais) as ramais from public.mapas order by ordem;

-- =====================================================================
-- Lista própria de locais e de linhas
--   * locais: lista gerida pelo administrador (aba "Locais e linhas").
--     O campo "Setor (local)" dos equipamentos e o local das linhas escolhem desta lista.
--   * linhas: são os próprios mapas (tabela mapas). Cada linha tem nome, local e o seu mapa.
--   * equipamentos.linha_id: linha a que a máquina pertence.
-- Só o administrador cria, muda o nome e apaga locais e linhas. Qualquer conta aprovada
-- continua a poder editar as máquinas dentro de um mapa.
-- =====================================================================

create table if not exists public.locais (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null check (char_length(btrim(nome)) between 1 and 80),
  criado_em timestamptz not null default now()
);
create unique index if not exists locais_nome_uniq on public.locais (lower(btrim(nome)));

alter table public.locais enable row level security;
drop policy if exists locais_select on public.locais;
create policy locais_select on public.locais for select to authenticated using (public.is_approved());
drop policy if exists locais_insert on public.locais;
create policy locais_insert on public.locais for insert to authenticated with check (public.is_admin());
drop policy if exists locais_update on public.locais;
create policy locais_update on public.locais for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists locais_delete on public.locais;
create policy locais_delete on public.locais for delete to authenticated using (public.is_admin());

-- Preencher a lista com os setores que as máquinas já têm e com os locais dos mapas.
insert into public.locais (nome)
select distinct on (lower(btrim(v))) btrim(v)
from (select setor as v from public.equipamentos union all select local from public.mapas) s
where btrim(coalesce(v, '')) <> ''
on conflict (lower(btrim(nome))) do nothing;

-- Um setor ou local escrito noutro sítio (ex.: Importar lista) entra sozinho na lista.
create or replace function public.garantir_local() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  v := btrim(coalesce(to_jsonb(new) ->> tg_argv[0], ''));
  if v <> '' then
    insert into public.locais (nome) values (v) on conflict (lower(btrim(nome))) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists equipamentos_garantir_local on public.equipamentos;
create trigger equipamentos_garantir_local after insert or update of setor on public.equipamentos
  for each row execute function public.garantir_local('setor');
drop trigger if exists mapas_garantir_local on public.mapas;
create trigger mapas_garantir_local after insert or update of local on public.mapas
  for each row execute function public.garantir_local('local');

-- Linha a que cada máquina pertence.
alter table public.equipamentos add column if not exists linha_id uuid references public.mapas(id) on delete set null;
create index if not exists equipamentos_linha_idx on public.equipamentos (linha_id);

-- Linhas: só o administrador cria, apaga, muda o nome ou o local.
-- As outras contas aprovadas só podem gravar as máquinas do mapa (coluna ramais).
drop policy if exists mapas_insert on public.mapas;
create policy mapas_insert on public.mapas for insert to authenticated with check (public.is_admin());
revoke update on public.mapas from authenticated;
grant update (ramais, atualizado_em, atualizado_por) on public.mapas to authenticated;

create or replace function public.editar_linha(p_id uuid, p_nome text, p_local text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Só o administrador pode alterar linhas' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_nome, ''))) not between 1 and 80 then raise exception 'Nome da linha inválido' using errcode = '22023'; end if;
  update public.mapas set nome = btrim(p_nome), local = btrim(coalesce(p_local, '')), atualizado_em = now() where id = p_id;
end $$;

create or replace function public.renomear_local(p_id uuid, p_nome text) returns void
language plpgsql security definer set search_path = '' as $$
declare antigo text;
begin
  if not public.is_admin() then raise exception 'Só o administrador pode alterar locais' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_nome, ''))) not between 1 and 80 then raise exception 'Nome do local inválido' using errcode = '22023'; end if;
  select nome into antigo from public.locais where id = p_id;
  if antigo is null then raise exception 'Local não encontrado' using errcode = 'P0002'; end if;
  update public.locais set nome = btrim(p_nome) where id = p_id;
  update public.equipamentos set setor = btrim(p_nome) where lower(btrim(setor)) = lower(btrim(antigo));
  update public.mapas set local = btrim(p_nome) where lower(btrim(local)) = lower(btrim(antigo));
end $$;

-- Apaga um local. As máquinas e linhas que o usavam passam para p_destino (ou ficam sem local).
create or replace function public.apagar_local(p_id uuid, p_destino uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare antigo text; novo text := '';
begin
  if not public.is_admin() then raise exception 'Só o administrador pode apagar locais' using errcode = '42501'; end if;
  select nome into antigo from public.locais where id = p_id;
  if antigo is null then return; end if;
  if p_destino is not null and p_destino <> p_id then select nome into novo from public.locais where id = p_destino; novo := coalesce(novo, ''); end if;
  update public.equipamentos set setor = novo where lower(btrim(setor)) = lower(btrim(antigo));
  update public.mapas set local = novo where lower(btrim(local)) = lower(btrim(antigo));
  delete from public.locais where id = p_id;
end $$;

revoke all on function public.editar_linha(uuid, text, text) from public, anon;
revoke all on function public.renomear_local(uuid, text) from public, anon;
revoke all on function public.apagar_local(uuid, uuid) from public, anon;
grant execute on function public.editar_linha(uuid, text, text) to authenticated;
grant execute on function public.renomear_local(uuid, text) to authenticated;
grant execute on function public.apagar_local(uuid, uuid) to authenticated;

-- Confirmação: deve mostrar os locais da lista.
select nome from public.locais order by nome;
