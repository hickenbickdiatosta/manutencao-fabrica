# Diacontrol

Aplicação web para controlo de manutenções preventivas de equipamentos de uma fábrica.

- **Site:** GitHub Pages (ficheiros estáticos: `index.html`, `style.css`, `app.js`, `config.js`)
- **Contas, senhas, emails e dados:** Supabase (`supabase/schema.sql`)
- **Atualizações:** cada commit na branch `main` republica o site em 1 a 2 minutos

## Como funciona o acesso

1. A pessoa cria conta (nome, email, senha) e confirma o email.
2. A conta fica **pendente**. Não vê nenhum dado da fábrica.
3. O administrador aprova (ou recusa) em **Utilizadores**. Só então a pessoa entra.
4. A recuperação de senha é feita por email, na página de entrada ("Esqueci a senha").

O administrador geral é a conta com o email `hickenbick.diatosta@gmail.com`. Fica aprovada e com permissão de admin automaticamente, **depois de confirmar o email**. O admin pode aprovar, recusar, revogar e promover outros administradores. Só o admin pode apagar equipamentos.

As regras de acesso estão no servidor (RLS do Supabase), por isso não dependem do que a página mostra.

## Configuração (uma só vez)

### 1. Criar o projeto no Supabase
1. Em [supabase.com](https://supabase.com), **New project**. Escolha um nome, uma região na Europa e guarde a senha da base de dados.
2. Abra **SQL Editor → New query**, cole o conteúdo de `supabase/schema.sql` e clique em **Run**.

### 2. Definir o envio de emails
O envio de emails que vem de origem no Supabase **só entrega a membros da equipa do projeto e tem um limite de 2 por hora**. Serve para testar, não para os utilizadores da fábrica.
Configure um SMTP próprio em **Authentication → Emails → SMTP Settings** (ou **Project Settings → Authentication**, conforme a versão do painel). Opções simples:
- **Brevo** (plano gratuito, guia: <https://developers.brevo.com/docs/supabase-smtp-integration>);
- **Gmail** com uma "palavra-passe de aplicação" (exige verificação em dois passos na conta Google): `smtp.gmail.com`, porta `465`.

### 3. Regras de autenticação
Em **Authentication**:
- **Sign In / Providers → Email:** deixe ligado **Confirm email** e ponha o comprimento mínimo da senha em **8**.
- **URL Configuration:** em **Site URL** ponha o endereço do site, `https://hickenbickdiatosta.github.io/manutencao-fabrica/`, e adicione o mesmo endereço em **Redirect URLs**. Sem isto, os links dos emails não funcionam.

### 4. Ligar o site ao projeto
Em **Project Settings → API** copie o **Project URL** e a chave **anon public** para `config.js`. Estes dois valores são públicos por desenho. **Nunca** use a chave `service_role`.

### 4b. Ativar o mapa das linhas (aba Mapa)
No Supabase, **SQL Editor → New query**, cole o conteúdo de `supabase/migracao-mapa.sql` e clique em **Run**. Cria a tabela dos mapas, a lista de locais e de linhas (aba **Locais e linhas**, só para o administrador), a linha de cada equipamento, as regras de acesso e o mapa inicial da linha P1S. Pode ser repetido sem problema.

### 5. Publicar no GitHub Pages
No repositório: **Settings → Pages → Source: Deploy from a branch → Branch: main, pasta / (root) → Save**.

### 6. Primeiro acesso
Abra o site, **Criar conta** com o email do admin, confirme o email e entre. Depois use **Importar lista** na aba Equipamentos.

## Notas
- Os dados ficam no Supabase, não no repositório. O repositório só tem o código.
- A autenticação usa o fluxo por link (hash na URL); a página tem de ser servida a partir do endereço configurado no passo 3.
- Para mudar o email do admin geral, altere-o nas duas funções de `supabase/schema.sql` e execute de novo.
