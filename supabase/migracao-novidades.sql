-- =====================================================================
-- Novidades ao entrar: guarda, por conta, o dia em que o utilizador viu a mensagem.
-- Cole no SQL Editor do Supabase e clique em Run. É seguro executar mais do que uma vez.
-- Sem isto a app continua a funcionar: guarda o dia só neste navegador.
-- =====================================================================

alter table public.profiles add column if not exists novidades_visto_em date;

create or replace function public.marcar_novidades_vistas() returns void
language sql security definer set search_path = '' as $$
  update public.profiles set novidades_visto_em = current_date where id = auth.uid();
$$;

revoke all on function public.marcar_novidades_vistas() from public, anon;
grant execute on function public.marcar_novidades_vistas() to authenticated;
