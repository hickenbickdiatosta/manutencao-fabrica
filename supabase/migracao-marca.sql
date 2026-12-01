-- Marca do equipamento (opcional).
-- Executar uma vez no Supabase: SQL Editor > New query > colar tudo > Run. Pode ser repetido sem problema.

alter table public.equipamentos
  add column if not exists marca text not null default '' check (char_length(marca) <= 80);
