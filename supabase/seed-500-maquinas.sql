-- =====================================================================
-- Cria 500 equipamentos de arranque: números 001 a 500.
--   número = 001, 002, ... 500
--   nome   = igual ao número (para editar depois na aplicação)
--   setor  = Desconhecido
-- Cole no SQL Editor do Supabase e clique em Run.
-- É seguro executar mais do que uma vez: números que já existem são ignorados.
-- Execute só depois de ter corrido o supabase/schema.sql.
-- =====================================================================

insert into public.equipamentos (numero, nome, setor)
select lpad(n::text, 3, '0'), lpad(n::text, 3, '0'), 'Desconhecido'
from generate_series(1, 500) as n
on conflict (numero) do nothing;

-- Confirmação: deve mostrar 500 (ou mais, se já tinha outros equipamentos).
select count(*) as total_equipamentos from public.equipamentos;
