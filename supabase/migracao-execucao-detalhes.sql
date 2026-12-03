-- Detalhes do registo de manutenção (vindos da planilha de lubrificação) e produto transportado.
-- Executar uma vez no Supabase: SQL Editor > New query > colar tudo > Run. Pode ser repetido sem problema.
-- Requer que já tenha corrido migracao-marca.sql (ou o bloco da marca) e migracao-responsavel.sql.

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
