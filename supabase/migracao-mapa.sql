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
