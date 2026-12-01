-- Atribuir tarefas de manutenção a membros da equipa.
-- Executar uma vez no Supabase: SQL Editor > New query > colar tudo > Run. Pode ser repetido sem problema.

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
