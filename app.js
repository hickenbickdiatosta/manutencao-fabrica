(function () {
"use strict";

/* ====================== utilitários ====================== */
const $ = (s, r) => (r || document).querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const lsGet = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const chunks = (arr, n) => { const o = []; for (let i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; };
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ---------- datas (sempre texto AAAA-MM-DD, sem fuso) ---------- */
const hoje = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
const utc = y => { const a = y.split("-").map(Number); return Date.UTC(a[0], a[1] - 1, a[2]); };
const diffDias = (a, b) => Math.round((utc(a) - utc(b)) / 864e5);
const somar = (y, n) => { const t = new Date(utc(y) + n * 864e5); return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate()); };
const br = y => DATA_RE.test(y || "") ? y.slice(8, 10) + "/" + y.slice(5, 7) + "/" + y.slice(0, 4) : "—";
const brTs = ts => { const d = new Date(ts); return isNaN(d) ? "—" : pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear(); };
const rel = d => d < 0 ? (-d) + (d === -1 ? " dia" : " dias") + " de atraso" : d === 0 ? "vence hoje" : "em " + d + (d === 1 ? " dia" : " dias");
const PERIODOS = [["Semanal", 7], ["Quinzenal", 15], ["Mensal", 30], ["Bimestral", 60], ["Trimestral", 90], ["Semestral", 180], ["Anual", 365]];
const nomePeriodo = d => { const p = PERIODOS.find(x => x[1] === d); return p ? p[0] : "A cada " + d + " dias"; };
const ST = { atrasada: { t: "Atrasada", c: "bad" }, vencer: { t: "A vencer", c: "warn" }, ok: { t: "Em dia", c: "ok" }, sem: { t: "Sem plano", c: "mute" } };
const pill = s => '<span class="pill ' + ST[s].c + '">' + ST[s].t + "</span>";

/* ====================== estado ====================== */
const CFG = window.APP_CONFIG || {};
const CFG_OK = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase);
let sb = null, user = null, perfil = null;
let carregando = true, authView = "login", authMsg = null, reenviarEmail = "", erroGlobal = "", dadosOk = false;
let equip = [], linhas = [], execs = [], execTotal = 0, ex30 = 0, usuarios = [], pendentes = 0;
let novidadesChecadas = false;
let colMarca = true;
let colLinha = true; // a base de dados já tem equipamentos.linha_id
let listaLocais = null, listaLinhas = []; // lista própria de locais (null = ainda não ativada no Supabase) e de linhas (= mapas)
let equipa = [], colResp = true; // membros aprovados (para atribuir tarefas) e se a base de dados já tem a coluna responsavel_id
const nomeResp = id => { const m = equipa.find(x => x.id === id); return m ? m.nome : ""; };
const semNum = n => /^S\/N-/i.test(n || "");
const numHtml = n => esc(n) + (semNum(n) ? ' <span class="sn" title="Este equipamento ainda não tem número">Sem número</span>' : "");
function proximoSN() { let m = 0; equip.forEach(e => { const x = /^S\/N-(\d+)$/i.exec(e.numero); if (x) m = Math.max(m, +x[1]); }); return "S/N-" + String(m + 1).padStart(3, "0"); }
function atualizarAvisoSN() {
  const n = equip.filter(e => semNum(e.numero)).length;
  document.querySelectorAll(".aviso-sn").forEach(b => { b.hidden = !n; b.innerHTML = n ? "<span><b>" + n + (n === 1 ? " equipamento sem número" : " equipamentos sem número") + "</b> · falta atribuir o número real.</span> <button class=\"btn sm\" data-act=\"ver-sn\" type=\"button\">Ver</button>" : ""; });
}
const respCampo = p => colResp ? { responsavel_id: p.responsavel_id || null } : {};
let modal = {}, ocupado = false, ultimoFoco = null, toastT = 0, setoresKey = "", execCarregando = false;
const filtro = { q: "", setor: "", status: "", limite: 100 };
const ABAS = ["painel", "equipamentos", "mapa", "execucoes", "locais", "utilizadores"];

/* ====================== tema claro / escuro ====================== */
const SVG_SOL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const SVG_LUA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
function temaAtual() {
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "dark" || t === "light") return t;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function atualizarBotoesTema() {
  const escuro = temaAtual() === "dark", rot = escuro ? "Mudar para o tema claro" : "Mudar para o tema escuro";
  document.querySelectorAll('[data-act="tema"]').forEach(b => { b.innerHTML = escuro ? SVG_SOL : SVG_LUA; b.setAttribute("aria-label", rot); b.title = rot; });
}
function alternarTema() {
  const novo = temaAtual() === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", novo); lsSet("pm-tema", novo); atualizarBotoesTema();
}
atualizarBotoesTema();
if (window.matchMedia) { const mq = window.matchMedia("(prefers-color-scheme: dark)"); const f = () => atualizarBotoesTema(); if (mq.addEventListener) mq.addEventListener("change", f); }

/* ====================== mensagens de erro ====================== */
function msgAuth(e) {
  const m = String((e && e.message) || "").toLowerCase();
  if (m.includes("invalid login")) return "Email ou senha incorretos.";
  if (m.includes("not confirmed")) return "Ainda não confirmou o email. Abra a mensagem que lhe enviámos e clique no link.";
  if (m.includes("rate limit") || (e && e.status === 429)) return "Demasiados pedidos seguidos. Aguarde alguns minutos e tente de novo.";
  if (m.includes("same password") || m.includes("different from the old")) return "A nova senha tem de ser diferente da anterior.";
  if (m.includes("password") && (m.includes("characters") || m.includes("weak") || m.includes("short"))) return "A senha é demasiado fraca. Use pelo menos 8 caracteres.";
  if (m.includes("failed to fetch") || m.includes("network")) return "Sem ligação à internet. Tente de novo.";
  if (m.includes("api key") || m.includes("apikey")) return "A chave do projeto foi recusada pelo Supabase (" + ((e && e.message) || "sem detalhe") + ").";
  if (console && console.error) console.error("Erro de autenticação:", e);
  return "Não foi possível concluir. Detalhe técnico: " + ((e && (e.message || e.code)) || "sem resposta") + (e && e.status ? " (código " + e.status + ")" : "") + ".";
}
function msgDb(e) {
  const c = e && e.code, m = String((e && e.message) || "").toLowerCase();
  if (c === "23505") return "Já existe um equipamento com esse número.";
  if (c === "42501" || m.includes("row-level security") || m.includes("permission denied")) return "Não tem permissão para esta operação.";
  if (c === "PGRST301" || m.includes("jwt")) return "A sessão expirou. Saia e entre de novo.";
  if (m.includes("failed to fetch") || m.includes("network")) return "Sem ligação à internet. Tente de novo.";
  if (c === "P0002") return "Esse plano já não existe.";
  return "Não foi possível guardar. Tente de novo.";
}
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3800); }

/* ====================== cálculo dos planos ====================== */
function calcular() {
  const h = hoje(), ORD = { atrasada: 0, vencer: 1, ok: 2 };
  linhas = [];
  equip.forEach(e => {
    e._rows = []; e._pior = "sem"; e._prox = null;
    (e.planos || []).forEach(p => {
      const dias = Number(p.dias) > 0 ? Number(p.dias) : 30;
      // Com data da última execução: próxima = última + periodicidade.
      // Sem data: a manutenção é para fazer já, vence no dia em que o plano foi criado.
      const due = DATA_RE.test(p.ultima || "") ? somar(p.ultima, dias) : (DATA_RE.test(p.inicio || "") ? p.inicio : h);
      const delta = diffDias(due, h);
      const st = delta < 0 ? "atrasada" : delta <= 7 ? "vencer" : "ok";
      const r = { e, p, dias, due, delta, st };
      e._rows.push(r); linhas.push(r);
      if (e._pior === "sem" || ORD[st] < ORD[e._pior]) e._pior = st;
      if (!e._prox || r.delta < e._prox.delta) e._prox = r;
    });
    e._busca = norm(e.numero + " " + e.nome + " " + (e.setor || "") + " " + (e.marca || ""));
  });
  equip.sort((a, b) => a.numero.localeCompare(b.numero, "pt", { numeric: true }));
  atualizarAvisoSN();
}

/* ====================== acesso ao banco de dados ====================== */
async function fetchAll(table, select, build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(select).order("id").range(from, from + 999);
    if (build) q = build(q);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
async function carregarDados() {
  try {
    let pl;
    const eqP = (async () => {
      // Colunas opcionais (marca, linha_id): se a base de dados ainda não as tem, carrega sem elas.
      for (const [m, l] of [[true, true], [true, false], [false, true], [false, false]]) {
        try { const r = await fetchAll("equipamentos", "id,numero,nome,setor" + (m ? ",marca" : "") + (l ? ",linha_id" : "")); colMarca = m; colLinha = l; return r; }
        catch (e) { if (!(e && (e.code === "42703" || /marca|linha_id/.test(e.message || "")))) throw e; }
      }
    })();
    const listasP = carregarListas();
    try { pl = await fetchAll("planos", "id,equipamento_id,tarefa,dias,ultima,inicio,responsavel_id"); colResp = true; }
    catch (e) { if (e && (e.code === "42703" || /responsavel_id/.test(e.message || ""))) { colResp = false; pl = await fetchAll("planos", "id,equipamento_id,tarefa,dias,ultima,inicio"); } else throw e; }
    const eq = await eqP;
    if (colResp) { const q = await sb.rpc("listar_equipa"); equipa = q.error || !q.data ? [] : q.data; } else equipa = [];
    const m = new Map();
    eq.forEach(e => { e.planos = []; m.set(e.id, e); });
    pl.forEach(p => { const e = m.get(p.equipamento_id); if (e) e.planos.push(p); });
    equip = eq; dadosOk = true; erroGlobal = "";
    const r = await sb.from("execucoes").select("id", { count: "exact", head: true }).gte("data", somar(hoje(), -30));
    ex30 = r.count || 0;
    await listasP;
  } catch (e) { erroGlobal = msgDb(e); }
  calcular(); render();
}
async function carregarPendentes() {
  if (!perfil || !perfil.is_admin) return;
  const r = await sb.from("profiles").select("id", { count: "exact", head: true }).eq("status", "pendente");
  if (!r.error) { pendentes = r.count || 0; atualizarBadge(); }
}
function atualizarBadge() {
  const b = $("#badge-pend");
  b.textContent = pendentes; b.hidden = !pendentes;
}
async function carregarExec() {
  if (execCarregando) return;
  execCarregando = true;
  const r = await sb.from("execucoes").select("id,data,tarefa,por,obs,equipamento_id,equipamentos(numero,nome)", { count: "exact" })
    .order("data", { ascending: false }).order("criado_em", { ascending: false }).limit(150);
  execCarregando = false;
  if (r.error) { toast(msgDb(r.error)); return; }
  execs = r.data; execTotal = r.count || r.data.length;
  if (rota() === "execucoes") renderExec();
}
async function carregarUsuarios() {
  const r = await sb.from("profiles").select("id,email,nome,status,is_admin,criado_em").order("criado_em", { ascending: false });
  if (r.error) { toast(msgDb(r.error)); return; }
  const ord = { pendente: 0, aprovado: 1, recusado: 2 };
  usuarios = r.data.sort((a, b) => ord[a.status] - ord[b.status]);
  pendentes = usuarios.filter(u => u.status === "pendente").length; atualizarBadge();
  if (rota() === "utilizadores") renderUsers();
}
async function carregarPerfil() {
  const r = await sb.from("profiles").select("id,email,nome,status,is_admin").eq("id", user.id).maybeSingle();
  perfil = r.error ? null : r.data;
  if (r.error) erroGlobal = msgDb(r.error);
}

/* ====================== autenticação ====================== */
async function onAuth(ev, session) {
  if (ev === "PASSWORD_RECOVERY") { user = session ? session.user : null; authView = "reset"; carregando = false; render(); return; }
  if (ev === "SIGNED_OUT" || !session) {
    user = null; perfil = null; equip = []; dadosOk = false; carregando = false;
    novidadesChecadas = false;
    if (authView !== "enviado" && authView !== "esqueci" && authView !== "registo") authView = "login";
    render(); return;
  }
  if (authView === "reset") { user = session.user; return; }
  if (perfil && user && user.id === session.user.id && ev !== "USER_UPDATED") return;
  user = session.user;
  await entrar();
}
async function entrar() {
  carregando = true; render();
  await carregarPerfil();
  carregando = false;
  if (perfil && perfil.status === "aprovado") {
    render();
    await carregarDados();
    carregarPendentes();
    if (rota() === "execucoes") carregarExec();
    if (rota() === "utilizadores" && perfil.is_admin) carregarUsuarios();
    mostrarNovidades();
  } else render();
}
function redirecionamento() { return location.origin + location.pathname; }

async function fazerLogin(email, senha) {
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  if (error) {
    reenviarEmail = String(error.message || "").toLowerCase().includes("not confirmed") ? email : "";
    authMsg = { t: "bad", m: msgAuth(error) }; render();
  } else authMsg = null;
}
async function fazerRegisto(nome, email, senha) {
  const { error } = await sb.auth.signUp({ email, password: senha, options: { data: { nome }, emailRedirectTo: redirecionamento() } });
  if (error) { authMsg = { t: "bad", m: msgAuth(error) }; render(); return; }
  authView = "enviado"; authMsg = { t: "ok", m: email }; render();
}
async function pedirRecuperacao(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirecionamento() });
  if (error && ((error.status === 429) || String(error.message).toLowerCase().includes("rate"))) { authMsg = { t: "bad", m: msgAuth(error) }; render(); return; }
  authView = "login";
  authMsg = { t: "ok", m: "Se existir uma conta com esse email, enviámos um link para definir uma nova senha. Verifique também a pasta de spam." }; render();
}
async function definirNovaSenha(senha) {
  const { error } = await sb.auth.updateUser({ password: senha });
  if (error) { authMsg = { t: "bad", m: msgAuth(error) }; render(); return; }
  authView = "login"; authMsg = { t: "ok", m: "Senha alterada com sucesso." };
  perfil = null;
  const { data } = await sb.auth.getSession();
  if (data.session) { user = data.session.user; await entrar(); } else render();
}

/* ====================== novidades ao entrar ====================== */
const PERIODO_NOVIDADES = 15; // dias entre duas mensagens
async function lerVistoNovidades() {
  // Dia em que esta conta viu a mensagem pela última vez. Se o banco ainda não tem a coluna, usa o navegador.
  try {
    const r = await sb.from("profiles").select("novidades_visto_em").eq("id", user.id).maybeSingle();
    if (!r.error && r.data) return r.data.novidades_visto_em || null;
  } catch (e) {}
  return lsGet("pm-novidades-visto:" + user.id) || null;
}
async function gravarVistoNovidades(dia) {
  lsSet("pm-novidades-visto:" + user.id, dia);
  try { await sb.rpc("marcar_novidades_vistas"); } catch (e) {}
}
async function mostrarNovidades() {
  if (novidadesChecadas || modal.aberto || !perfil || perfil.status !== "aprovado") return;
  novidadesChecadas = true;
  const h = hoje();
  let visto = await lerVistoNovidades();
  if (visto && !DATA_RE.test(visto)) visto = null;
  if (visto && diffDias(h, visto) < PERIODO_NOVIDADES) return;
  const desde = visto || somar(h, -PERIODO_NOVIDADES);
  const itens = (window.NOVIDADES || []).filter(n => n && DATA_RE.test(n.data || "") && n.data <= h && n.data > desde)
    .sort((x, y) => y.data.localeCompare(x.data));
  if (!itens.length || modal.aberto) return;
  await gravarVistoNovidades(h);
  abrir('<header class="mh"><div><span class="mono">' + (visto ? "Desde " + br(visto) : "Últimos " + PERIODO_NOVIDADES + " dias") + '</span><h2 id="m-titulo">Novidades da aplicação</h2></div></header>' +
    '<p class="muted" style="margin:0 0 6px">Resumo das melhorias feitas neste período.</p><ul class="novidades">' +
    itens.map(n => '<li><span class="mono">' + br(n.data) + "</span><b>" + esc(n.titulo) + "</b><div>" + esc(n.texto) + "</div></li>").join("") +
    '</ul><div class="acoes"><button class="btn pri" data-act="fechar" autofocus>Entendi</button></div>', { tipo: "novidades" });
}

/* ====================== ecrãs centrais ====================== */
function central(html) {
  $("#app").hidden = true;
  const c = $("#central"); c.hidden = false; c.innerHTML = '<div class="card">' + html + "</div>";
}
function msgHtml() { return authMsg && authView !== "enviado" ? '<div class="msg ' + esc(authMsg.t) + '" role="alert">' + esc(authMsg.m) + "</div>" : ""; }
function telaAuth() {
  const marca = '<div class="marca">Diacontrol</div>';
  if (authView === "registo") return marca + "<h1>Criar conta</h1><p>Depois de confirmar o email, o administrador tem de aprovar a conta antes de a poder usar.</p>" + msgHtml() +
    '<form id="f-registo" novalidate><div class="fld"><label for="a-nome">Nome</label><input id="a-nome" type="text" maxlength="80" autocomplete="name" required></div>' +
    '<div class="fld"><label for="a-email">Email</label><input id="a-email" type="email" autocomplete="email" required></div>' +
    '<div class="fld"><label for="a-senha">Senha</label><input id="a-senha" type="password" minlength="8" autocomplete="new-password" required><div class="dica">Pelo menos 8 caracteres.</div></div>' +
    '<div class="fld"><label for="a-senha2">Repetir a senha</label><input id="a-senha2" type="password" autocomplete="new-password" required></div>' +
    '<div class="erro" id="a-erro" role="alert"></div><button class="btn pri full" type="submit">Criar conta</button></form>' +
    '<div class="links"><button class="link" data-auth="login">Já tenho conta</button></div>';
  if (authView === "enviado") return marca + "<h1>Confirme o seu email</h1>" +
    '<div class="msg ok">Enviámos uma mensagem para <b>' + esc(authMsg ? authMsg.m : "") + "</b>.</div>" +
    "<p>Clique no link dessa mensagem para confirmar o email. Depois o administrador tem de aprovar a conta; só então poderá entrar. Verifique também a pasta de spam.</p>" +
    '<div class="links"><button class="link" data-auth="login">Voltar para entrar</button></div>';
  if (authView === "esqueci") return marca + "<h1>Recuperar senha</h1><p>Indique o email da conta. Enviamos um link para definir uma nova senha.</p>" + msgHtml() +
    '<form id="f-esqueci" novalidate><div class="fld"><label for="a-email">Email</label><input id="a-email" type="email" autocomplete="email" required></div>' +
    '<div class="erro" id="a-erro" role="alert"></div><button class="btn pri full" type="submit">Enviar link</button></form>' +
    '<div class="links"><button class="link" data-auth="login">Voltar para entrar</button></div>';
  if (authView === "reset") return marca + "<h1>Nova senha</h1><p>Escolha a nova senha da sua conta.</p>" + msgHtml() +
    '<form id="f-reset" novalidate><div class="fld"><label for="a-senha">Nova senha</label><input id="a-senha" type="password" minlength="8" autocomplete="new-password" required><div class="dica">Pelo menos 8 caracteres.</div></div>' +
    '<div class="fld"><label for="a-senha2">Repetir a nova senha</label><input id="a-senha2" type="password" autocomplete="new-password" required></div>' +
    '<div class="erro" id="a-erro" role="alert"></div><button class="btn pri full" type="submit">Guardar senha</button></form>';
  return marca + "<h1>Entrar</h1><p>Use o email e a senha da sua conta.</p>" + msgHtml() +
    (reenviarEmail ? '<div class="acoes" style="margin:-6px 0 12px;justify-content:flex-start"><button class="btn sm" data-auth="reenviar">Reenviar email de confirmação</button></div>' : "") +
    '<form id="f-login" novalidate><div class="fld"><label for="a-email">Email</label><input id="a-email" type="email" autocomplete="email" required></div>' +
    '<div class="fld"><label for="a-senha">Senha</label><input id="a-senha" type="password" autocomplete="current-password" required></div>' +
    '<div class="erro" id="a-erro" role="alert"></div><button class="btn pri full" type="submit">Entrar</button></form>' +
    '<div class="links"><button class="link" data-auth="registo">Criar conta</button><button class="link" data-auth="esqueci">Esqueci a senha</button></div>';
}
function telaPendente() {
  const marca = '<div class="marca">Diacontrol</div>';
  if (perfil.status === "recusado") return marca + "<h1>Acesso não autorizado</h1><p>O administrador não aprovou esta conta. Fale com ele se achar que foi engano.</p>" +
    '<div class="acoes" style="justify-content:flex-start"><button class="btn" data-act="sair">Sair</button></div>';
  return marca + "<h1>A aguardar aprovação</h1>" +
    '<div class="msg warn">A sua conta (' + esc(perfil.email) + ") foi criada e o email está confirmado.</div>" +
    "<p>O administrador ainda tem de aprovar o acesso. Quando isso acontecer, carregue em “Verificar de novo”.</p>" +
    '<div class="acoes" style="justify-content:flex-start"><button class="btn pri" data-act="verificar">Verificar de novo</button><button class="btn" data-act="sair">Sair</button></div>';
}

/* ====================== renderização geral ====================== */
function rota() { const a = (location.hash || "").slice(1); return ABAS.includes(a) ? a : "painel"; }
function render() {
  if (!CFG_OK) {
    return central('<div class="marca">Diacontrol</div><h1>Falta configurar</h1><p>Preencha <b>SUPABASE_URL</b> e <b>SUPABASE_ANON_KEY</b> no ficheiro <b>config.js</b> e publique de novo.</p>');
  }
  if (carregando) return central('<div class="marca">Diacontrol</div><h1>A carregar…</h1>');
  if (authView === "reset") return central(telaAuth());
  if (!user) return central(telaAuth());
  if (!perfil) return central('<div class="marca">Diacontrol</div><h1>Não foi possível abrir a conta</h1><p>' + esc(erroGlobal || "O perfil desta conta não foi encontrado.") + '</p><div class="acoes" style="justify-content:flex-start"><button class="btn pri" data-act="verificar">Tentar de novo</button><button class="btn" data-act="sair">Sair</button></div>');
  if (perfil.status !== "aprovado") return central(telaPendente());
  $("#central").hidden = true; $("#app").hidden = false;
  renderApp();
}
function renderApp() {
  const admin = !!perfil.is_admin;
  $("#u-nome").textContent = perfil.nome || perfil.email;
  $("#u-papel").textContent = admin ? "Administrador" : "Utilizador";
  $("#tab-users").hidden = !admin; $("#tab-locais").hidden = !admin;
  $("#cnt-eq").textContent = equip.length || "";
  let aba = rota(); if ((aba === "utilizadores" || aba === "locais") && !admin) aba = "painel";
  document.querySelectorAll("[data-tab]").forEach(a => { if (a.dataset.tab === aba) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("#avisos").innerHTML = erroGlobal ? '<div class="aviso bad" role="alert">' + esc(erroGlobal) + "</div>" : "";
  const box = $("#estado");
  const semDados = !dadosOk || (!equip.length && aba !== "utilizadores" && aba !== "locais");
  if (semDados) {
    ["painel", "equip", "mapa", "exec", "locais", "users"].forEach(v => { $("#v-" + v).hidden = true; });
    box.hidden = false;
    box.innerHTML = !dadosOk ? "<h2>A carregar equipamentos…</h2><p>A obter os dados da fábrica.</p>" :
      '<h2>Nenhum equipamento registado</h2><p>Importe a lista com número e nome de cada equipamento, ou adicione um por vez. Depois defina os planos de manutenção.</p><div class="acoes"><button class="btn pri" data-act="importar">Importar lista</button><button class="btn" data-act="novo-eq">Adicionar equipamento</button></div>';
  } else {
    box.hidden = true;
    $("#v-painel").hidden = aba !== "painel"; $("#v-equip").hidden = aba !== "equipamentos";
    $("#v-exec").hidden = aba !== "execucoes"; $("#v-users").hidden = aba !== "utilizadores"; $("#v-mapa").hidden = aba !== "mapa"; $("#v-locais").hidden = aba !== "locais";
    if (aba === "painel") renderPainel(); else if (aba === "equipamentos") renderEquip();
    else if (aba === "locais") renderLocais();
    else if (aba === "mapa") { if (window.MapaTab) window.MapaTab.render({ sb, equip, perfil, toast, msgDb, br, rel }); }
    else if (aba === "execucoes") renderExec(); else renderUsers();
  }
  if (modal.tipo === "detalhe") renderDetalhe();
}
function aoMudarRota() {
  if (!perfil || perfil.status !== "aprovado") return;
  const a = rota();
  render();
  if (a === "execucoes") carregarExec();
  if (a === "mapa" && window.MapaTab) window.MapaTab.entrar();
  if (a === "utilizadores" && perfil.is_admin) carregarUsuarios();
}

/* ---------- painel ---------- */
// Um equipamento por linha, com todas as suas tarefas pendentes (atrasadas e a vencer) por baixo.
function itemHtml(g) {
  const e = g.e;
  return '<li class="grupo"><div class="g-cab"><button class="link mono" data-act="abrir-eq" data-id="' + esc(e.id) + '">' + numHtml(e.numero) + "</button>" +
    '<span class="it-nome">' + esc(e.nome) + "</span>" + (e.setor ? '<span class="g-setor">' + esc(e.setor) + "</span>" : "") + '</div><ul class="g-tarefas">' +
    g.tarefas.map(r => {
      const c = ST[r.st].c;
      return '<li class="g-t"><div class="g-tarefa">' + esc(r.p.tarefa) + '</div><div class="it-dir"><span class="c-' + c + '"><b>' + rel(r.delta) + "</b></span><small>" + (r.delta < 0 ? "venceu" : "vence") + " " + br(r.due) + "</small>" +
        '<button class="btn sm" data-act="reg" data-eq="' + esc(e.id) + '" data-plano="' + esc(r.p.id) + '">Registar</button></div></li>';
    }).join("") + "</ul></li>";
}
function renderPainel() {
  const c = { atrasada: 0, vencer: 0, ok: 0 }, total = linhas.length;
  linhas.forEach(r => { c[r.st]++; });
  const pct = total ? Math.round((c.ok + c.vencer) / total * 100) : null, sem = equip.filter(e => !e._rows.length).length;
  const tile = (lab, num, cls, sub, st) => '<button class="tile" data-act="ir-status" data-st="' + st + '"><div class="lab"><i class="sw ' + cls + '"></i>' + lab + '</div><div class="num ' + cls + '">' + num + '</div><div class="sub">' + sub + "</div></button>";
  $("#tiles").innerHTML =
    tile("Atrasadas", c.atrasada, "bad", "planos fora do prazo", "atrasada") +
    tile("A vencer", c.vencer, "warn", "nos próximos 7 dias", "vencer") +
    tile("Em dia", c.ok, "ok", "de " + total + " planos ativos", "ok") +
    '<div class="tile"><div class="lab">Cumprimento</div><div class="num">' + (pct == null ? "—" : pct + "%") + '</div><div class="sub">planos sem atraso · ' + ex30 + (ex30 === 1 ? " execução" : " execuções") + " em 30 dias" + (sem ? " · " + sem + " equip. sem plano" : "") + '</div><div class="meter"><i style="width:' + (pct || 0) + '%"></i></div></div>';
  // Cada equipamento aparece uma só vez, na lista da sua situação mais grave, com todas as tarefas pendentes.
  const pend = equip.filter(e => e._pior === "atrasada" || e._pior === "vencer")
    .map(e => ({ e, tarefas: e._rows.filter(r => r.st !== "ok").sort((a, b) => a.delta - b.delta) }))
    .sort((a, b) => a.tarefas[0].delta - b.tarefas[0].delta || a.e.numero.localeCompare(b.e.numero, "pt", { numeric: true }));
  const atr = pend.filter(g => g.e._pior === "atrasada"), ven = pend.filter(g => g.e._pior === "vencer");
  const nEq = n => n + (n === 1 ? " equipamento" : " equipamentos");
  $("#n-atr").textContent = atr.length ? nEq(atr.length) : "";
  $("#n-ven").textContent = ven.length ? nEq(ven.length) : "";
  $("#l-atr").innerHTML = atr.length ? atr.slice(0, 10).map(itemHtml).join("") : '<li class="vazio-s">Nenhuma manutenção atrasada.</li>';
  $("#mais-atr").innerHTML = atr.length > 10 ? '<div class="mais"><button class="btn sm" data-act="ir-status" data-st="atrasada">Ver os ' + atr.length + " equipamentos atrasados</button></div>" : "";
  $("#l-ven").innerHTML = ven.length ? ven.slice(0, 10).map(itemHtml).join("") : '<li class="vazio-s">Nada vence nos próximos 7 dias.</li>';
  const m = {};
  linhas.forEach(r => { const s = r.e.setor || ""; const o = m[s] || (m[s] = { s, atrasada: 0, vencer: 0, ok: 0, t: 0 }); o[r.st]++; o.t++; });
  const L = Object.values(m).sort((a, b) => b.atrasada - a.atrasada || b.vencer - a.vencer || b.t - a.t || a.s.localeCompare(b.s, "pt"));
  if (!L.length) { $("#setores").innerHTML = '<div class="vazio-s">Crie planos de manutenção para ver a situação por setor.</div>'; return; }
  $("#setores").innerHTML = L.slice(0, 12).map(o => {
    const w = n => (n / o.t * 100).toFixed(2);
    return '<button class="setor" data-act="ir-setor" data-setor="' + esc(o.s || "__sem") + '"><div class="s-top"><span class="s-nome">' + esc(o.s || "Sem setor") + '</span><span class="s-n">' + o.atrasada + " atrasadas · " + o.vencer + " a vencer · " + o.ok + " em dia</span></div>" +
      '<div class="sbar" role="img" aria-label="' + o.atrasada + " atrasadas, " + o.vencer + " a vencer, " + o.ok + ' em dia"><i class="b" style="width:' + w(o.atrasada) + '%"></i><i class="w2" style="width:' + w(o.vencer) + '%"></i><i class="o" style="width:' + w(o.ok) + '%"></i></div></button>';
  }).join("") + (L.length > 12 ? '<div class="vazio-s">+ ' + (L.length - 12) + " setores com menos pendências</div>" : "");
}

/* ---------- folha A4 para imprimir: 1) escolher tarefas  2) atribuir  3) pré-visualizar e imprimir ---------- */
const folhaF = { per: "7", de: "", ate: "", setor: "", resp: "" };
let folhaSel = new Set(), folhaDest = "";
const ordemTar = (a, b) => a.delta - b.delta;
function folhaFiltrada() {
  const h = hoje(), F = folhaF;
  const lim = F.per === "7" ? 7 : F.per === "15" ? 15 : F.per === "30" ? 30 : null;
  return equip.map(e => ({ e, tarefas: e._rows.filter(r => {
    if (F.setor && (e.setor || "") !== (F.setor === "__sem" ? "" : F.setor)) return false;
    if (F.resp === "__sem" ? r.p.responsavel_id : F.resp && r.p.responsavel_id !== F.resp) return false;
    if (lim != null) return r.delta <= lim;
    return (!F.de || r.due >= F.de) && (!F.ate || r.due <= F.ate);
  }).sort(ordemTar) })).filter(g => g.tarefas.length);
}
const folhaEscolhidas = () => equip.map(e => ({ e, tarefas: e._rows.filter(r => folhaSel.has(r.p.id)).sort(ordemTar) })).filter(g => g.tarefas.length);
function porSetorOrdenado(grupos) {
  const m = {};
  grupos.forEach(g => { (m[g.e.setor || ""] || (m[g.e.setor || ""] = [])).push(g); });
  return Object.keys(m).sort((x, y) => (x === "") - (y === "") || x.localeCompare(y, "pt")).map(s => ({ s, L: m[s].sort((x, y) => x.e.numero.localeCompare(y.e.numero, "pt", { numeric: true })) }));
}
function folhaHtml(grupos) {
  const nTar = grupos.reduce((n, g) => n + g.tarefas.length, 0);
  const blocos = porSetorOrdenado(grupos).map(({ s, L }) =>
    '<section class="f-setor"><h3>' + esc(s || "Sem setor") + "</h3>" + L.map(g =>
      '<div class="f-eq"><div class="f-eq-cab"><b class="mono">' + numHtml(g.e.numero) + "</b> " + esc(g.e.nome) + (g.e.marca ? '<small class="f-resp"> · ' + esc(g.e.marca) + "</small>" : "") + "</div>" +
      '<ul class="f-tar">' + g.tarefas.map(r => { const n = r.p.responsavel_id ? nomeResp(r.p.responsavel_id) : "";
        return '<li><i class="f-cx"></i><span class="f-t">' + esc(r.p.tarefa) + (n ? '<small class="f-resp"> · ' + esc(n) + "</small>" : "") + '</span><span class="f-p' + (r.st === "atrasada" ? " f-atr" : "") + '">' +
        (r.st === "atrasada" ? "ATRASADA · " : "") + (r.delta < 0 ? "venceu " : "vence ") + br(r.due) + "</span></li>"; }).join("") + "</ul>" +
      '<div class="f-ass"><div class="f-com"><span>Comentário</span></div><div class="f-sig"><span>Assinatura</span></div><div class="f-dt"><span>Data</span></div></div></div>'
    ).join("") + "</section>").join("");
  const dest = folhaDest && folhaDest !== "__nao" ? nomeResp(folhaDest) : "";
  return '<div class="f-cab"><div><h2>Manutenções a executar</h2><div class="f-sub">Diacontrol' + (dest ? " · Responsável: " + esc(dest) : "") + '</div></div>' +
    '<div class="f-meta">Impresso em ' + br(hoje()) + "<br>por " + esc(perfil.nome || perfil.email) + "<br><b>" + grupos.length + (grupos.length === 1 ? " equipamento" : " equipamentos") + " · " + nTar + (nTar === 1 ? " tarefa" : " tarefas") + "</b></div></div>" + blocos;
}
const folhaCab = (sub, botoes) => '<header class="mh"><div><h2 id="m-titulo">Imprimir lista A4</h2><div class="muted">' + sub + '</div></div><div class="mh-ac">' + botoes + "</div></header>";
const fechaBtn = '<button class="btn sm" data-act="fechar">Fechar</button>';

/* passo 1: lista com caixas de seleção */
function modalFolha() { folhaSel = new Set(); folhaDest = ""; $("#folha").innerHTML = ""; folhaPasso1(); }
function folhaPasso1() {
  const F = folhaF, setores = [...new Set(equip.map(e => e.setor || "").filter(Boolean))].sort((x, y) => x.localeCompare(y, "pt"));
  const op = (v, t, sel) => '<option value="' + esc(v) + '"' + (sel === v ? " selected" : "") + ">" + esc(t) + "</option>";
  abrir(folhaCab("Passo 1 de " + (colResp && equipa.length ? 3 : 2) + ": marque as manutenções a imprimir.", fechaBtn) +
    '<div class="f-filtros"><div class="fld"><label for="ff-per">Período</label><select id="ff-per" data-ff="per">' + op("7", "Atrasadas e a vencer em 7 dias", F.per) + op("15", "Atrasadas e a vencer em 15 dias", F.per) + op("30", "Atrasadas e a vencer em 30 dias", F.per) + op("x", "Intervalo de datas…", F.per) + "</select></div>" +
    '<div class="fld" id="ff-datas"' + (F.per === "x" ? "" : " hidden") + '><label for="ff-de">Prazo entre</label><div class="f-datas"><input id="ff-de" type="date" data-ff="de" value="' + esc(F.de) + '"><span>e</span><input id="ff-ate" type="date" data-ff="ate" value="' + esc(F.ate) + '"></div></div>' +
    '<div class="fld"><label for="ff-setor">Local na fábrica (setor)</label><select id="ff-setor" data-ff="setor">' + op("", "Todos os setores", F.setor) + setores.map(s => op(s, s, F.setor)).join("") + op("__sem", "(sem setor)", F.setor) + "</select></div>" +
    (colResp ? '<div class="fld"><label for="ff-resp">Responsável atual</label><select id="ff-resp" data-ff="resp">' + op("", "Toda a equipa", F.resp) + equipa.map(m => op(m.id, m.nome, F.resp)).join("") + op("__sem", "Sem responsável", F.resp) + "</select></div>" : "") + "</div>" +
    '<div class="fs-barra"><span id="fs-cont" class="muted"></span><span class="fs-bt"><button class="btn sm" type="button" data-act="folha-todas">Selecionar todas</button><button class="btn sm" type="button" data-act="folha-limpar">Limpar</button></span></div>' +
    '<div class="fs-lista" id="fs-lista"></div>' +
    '<div class="acoes"><button class="btn pri" id="fs-seg" data-act="folha-seguinte" type="button">Continuar</button></div>', { tipo: "folha" });
  $("#sheet").classList.add("larga"); folhaLista();
}
function folhaLista() {
  const G = folhaFiltrada(), vis = new Set(); G.forEach(g => g.tarefas.forEach(r => vis.add(r.p.id)));
  folhaSel = new Set([...folhaSel].filter(id => vis.has(id)));
  $("#fs-lista").innerHTML = G.length ? porSetorOrdenado(G).map(({ s, L }) => '<div class="fs-setor">' + esc(s || "Sem setor") + "</div>" + L.map(g =>
    '<div class="fs-eq"><label class="fs-cab"><input type="checkbox" data-fg="' + esc(g.e.id) + '"><b class="mono">' + numHtml(g.e.numero) + "</b> <span>" + esc(g.e.nome) + "</span>" + (g.e.marca ? "<small>" + esc(g.e.marca) + "</small>" : "") + "</label>" +
    g.tarefas.map(r => { const n = r.p.responsavel_id ? nomeResp(r.p.responsavel_id) : "";
      return '<label class="fs-t"><input type="checkbox" data-fs="' + esc(r.p.id) + '" data-eq="' + esc(g.e.id) + '"><span class="fs-n">' + esc(r.p.tarefa) + (n ? "<small>Responsável: " + esc(n) + "</small>" : "") + '</span><span class="c-' + ST[r.st].c + '"><b>' + rel(r.delta) + "</b></span><small>" + br(r.due) + "</small></label>"; }).join("") + "</div>").join("")).join("")
    : '<p class="fs-nada muted">Nenhuma manutenção corresponde a estes filtros.</p>';
  folhaMarcas();
}
function folhaMarcas() {
  document.querySelectorAll("#fs-lista [data-fs]").forEach(c => { c.checked = folhaSel.has(c.dataset.fs); });
  document.querySelectorAll("#fs-lista [data-fg]").forEach(g => {
    const f = [...document.querySelectorAll('#fs-lista [data-fs][data-eq="' + g.dataset.fg + '"]')], n = f.filter(c => c.checked).length;
    g.checked = n === f.length; g.indeterminate = n > 0 && n < f.length;
  });
  const n = folhaSel.size; $("#fs-cont").textContent = n + (n === 1 ? " manutenção selecionada" : " manutenções selecionadas");
  $("#fs-seg").disabled = !n;
}
/* passo 2: a quem atribuir */
function folhaPasso2() {
  const n = folhaSel.size;
  abrir(folhaCab("Passo 2 de 3: a quem atribuir estas manutenções?", fechaBtn) +
    '<p>' + n + (n === 1 ? " manutenção selecionada." : " manutenções selecionadas.") + '</p><div class="fld"><label for="fd-resp">Atribuir a</label><select id="fd-resp"><option value="">Escolher…</option>' +
    equipa.map(m => '<option value="' + esc(m.id) + '"' + (folhaDest === m.id ? " selected" : "") + ">" + esc(m.nome) + "</option>").join("") +
    '<option value="__nao"' + (folhaDest === "__nao" ? " selected" : "") + ">Não atribuir (manter como está)</option></select>" +
    '<div class="dica">Ao escolher um membro, as tarefas ficam atribuídas a ele no sistema e o nome aparece na folha.</div></div><div class="erro" id="f-erro" role="alert"></div>' +
    '<div class="acoes"><button class="btn" data-act="folha-voltar" type="button">Voltar</button><button class="btn pri" id="fd-gerar" data-act="folha-gerar" type="button">Gerar folha</button></div>', { tipo: "folha" });
  $("#sheet").classList.add("larga");
}
async function folhaGerar() {
  const v = $("#fd-resp").value, box = $("#f-erro");
  if (!v) { box.textContent = "Escolha a quem atribuir, ou “Não atribuir”."; return; }
  folhaDest = v;
  if (v !== "__nao") {
    const b = $("#fd-gerar"); b.disabled = true; ocupado = true;
    try {
      for (const c of chunks([...folhaSel], 100)) { const r = await sb.from("planos").update({ responsavel_id: v }).in("id", c); if (r.error) throw r.error; }
    } catch (e) { ocupado = false; b.disabled = false; box.textContent = msgDb(e); return; }
    ocupado = false; await carregarDados();
  }
  folhaPasso3();
}
/* passo 3: pré-visualização */
function folhaPasso3() {
  const html = folhaHtml(folhaEscolhidas()); $("#folha").innerHTML = html;
  abrir(folhaCab("Pré-visualização da folha.", '<button class="btn pri sm" data-act="imprimir" autofocus>Imprimir</button><button class="btn sm" data-act="folha-voltar" type="button">Voltar</button>' + fechaBtn) + '<div class="folha-prev folha" id="folha-corpo">' + html + "</div>", { tipo: "folha" });
  $("#sheet").classList.add("larga");
}
const folhaPodeAtribuir = () => colResp && equipa.length > 0;
document.addEventListener("change", ev => {
  const t = ev.target, d = t && t.dataset; if (!d || modal.tipo !== "folha") return;
  if (d.ff) { folhaF[d.ff] = t.value; if (d.ff === "per") $("#ff-datas").hidden = folhaF.per !== "x"; folhaLista(); }
  else if (d.fs) { t.checked ? folhaSel.add(d.fs) : folhaSel.delete(d.fs); folhaMarcas(); }
  else if (d.fg) { document.querySelectorAll('#fs-lista [data-fs][data-eq="' + d.fg + '"]').forEach(c => { t.checked ? folhaSel.add(c.dataset.fs) : folhaSel.delete(c.dataset.fs); }); folhaMarcas(); }
});

/* ---------- equipamentos ---------- */
function listaFiltrada() {
  const q = norm(filtro.q);
  return equip.filter(e => {
    if (filtro.setor === "__sem") { if (e.setor) return false; } else if (filtro.setor && (e.setor || "") !== filtro.setor) return false;
    if (filtro.status && e._pior !== filtro.status) return false;
    return !q || e._busca.includes(q);
  });
}
function descFiltro() {
  const p = [];
  if (filtro.q) p.push('pesquisa "' + filtro.q + '"');
  if (filtro.setor) p.push(filtro.setor === "__sem" ? "sem setor" : "setor " + filtro.setor);
  if (filtro.status) p.push("situação " + ST[filtro.status].t.toLowerCase());
  return p.length ? p.join(", ") : "todos os equipamentos";
}
/* ---------- lista própria de locais e de linhas ---------- */
async function carregarListas() {
  try {
    const [a, b] = await Promise.all([sb.from("locais").select("id,nome").order("nome"), sb.from("mapas").select("id,nome,local,ordem").order("ordem").order("criado_em")]);
    listaLocais = a.error ? null : a.data.slice().sort((x, y) => x.nome.localeCompare(y.nome, "pt", { numeric: true }));
    listaLinhas = b.error ? [] : b.data.map(x => ({ id: x.id, nome: x.nome, local: String(x.local || ""), ordem: x.ordem || 0 }));
  } catch (e) { listaLocais = null; listaLinhas = []; }
}
const mesmo = (a, b) => norm(String(a || "").trim()) === norm(String(b || "").trim());
const linhaPorId = id => listaLinhas.find(l => l.id === id);
function opcoesLocal(atual) {
  const L = (listaLocais || []).map(x => x.nome);
  if (atual && !L.some(x => mesmo(x, atual))) L.push(atual);
  return '<option value="">Sem local</option>' + L.map(x => '<option value="' + esc(x) + '"' + (mesmo(x, atual) ? " selected" : "") + ">" + esc(x) + "</option>").join("");
}
function opcoesLinha(local, atualId) {
  const L = listaLinhas.filter(l => mesmo(l.local, local)), a = linhaPorId(atualId);
  if (a && !L.includes(a)) L.push(a);
  return '<option value="">' + (L.length ? "Sem linha" : "Este local ainda não tem linhas") + "</option>" + L.map(l => '<option value="' + esc(l.id) + '"' + (l.id === atualId ? " selected" : "") + ">" + esc(l.nome) + "</option>").join("");
}
// Sugestões quando a lista própria ainda não está ativada: setores já usados nas máquinas.
function setoresSugeridos() {
  const m = new Map(), add = v => { v = String(v || "").trim(); if (v && !m.has(norm(v))) m.set(norm(v), v); };
  equip.forEach(e => add(e.setor));
  return [...m.values()].sort((a, b) => a.localeCompare(b, "pt", { numeric: true }));
}
function renderLocais() {
  const v = $("#v-locais");
  if (listaLocais === null) { v.innerHTML = '<div class="estado"><h2>A lista de locais ainda não está ativada</h2><p>No Supabase, abra <b>SQL Editor → New query</b>, cole o conteúdo de <b>supabase/migracao-mapa.sql</b> e clique em <b>Run</b>. Depois volte a esta aba.</p><div class="acoes"><button class="btn" data-act="loc-recarregar">Verificar de novo</button></div></div>'; return; }
  const nM = n => n + (n === 1 ? " máquina" : " máquinas"), nL = n => n + (n === 1 ? " linha" : " linhas");
  const linhaHtml = x => { const n = equip.filter(e => e.linha_id === x.id).length;
    return '<li class="lc-linha"><div class="lc-ln"><b>' + esc(x.nome) + "</b><small>" + nM(n) + (n === 1 ? " atribuída" : " atribuídas") + '</small></div><div class="linha-acoes"><a class="btn sm" href="#mapa" data-act="loc-mapa" data-id="' + esc(x.id) + '">Ver mapa</a><button class="btn sm" data-act="lin-editar" data-id="' + esc(x.id) + '">Editar</button><button class="btn sm danger" data-act="lin-apagar" data-id="' + esc(x.id) + '">Apagar</button></div></li>'; };
  const soltas = listaLinhas.filter(x => !listaLocais.some(l => mesmo(l.nome, x.local)));
  v.innerHTML = '<div class="tools"><div class="infol grow" style="margin:0">' + listaLocais.length + (listaLocais.length === 1 ? " local · " : " locais · ") + nL(listaLinhas.length) + '. Estas listas são as opções usadas ao editar equipamentos e no Mapa.</div><div class="tools-r"><button class="btn pri" data-act="loc-novo">Novo local</button><button class="btn" data-act="lin-nova">Nova linha</button></div></div>' +
    (listaLocais.length ? '<div class="lc-grid">' + listaLocais.map(l => {
      const ls = listaLinhas.filter(x => mesmo(x.local, l.nome)), maq = equip.filter(e => mesmo(e.setor, l.nome)).length;
      return '<div class="panel"><div class="panel-h"><h2>' + esc(l.nome) + '</h2><span class="muted">' + nM(maq) + " · " + nL(ls.length) + "</span></div>" +
        (ls.length ? '<ul class="lista">' + ls.map(linhaHtml).join("") + "</ul>" : '<p class="vazio-s">Ainda não tem linhas.</p>') +
        '<div class="acoes" style="justify-content:flex-start"><button class="btn sm" data-act="lin-nova" data-local="' + esc(l.nome) + '">+ Linha neste local</button><button class="btn sm" data-act="loc-renomear" data-id="' + esc(l.id) + '">Mudar nome</button><button class="btn sm danger" data-act="loc-apagar" data-id="' + esc(l.id) + '">Apagar local</button></div></div>';
    }).join("") + "</div>" : '<div class="estado"><h2>Ainda não há locais</h2><p>Crie o primeiro local. Depois pode criar as linhas desse local.</p></div>') +
    (soltas.length ? '<div class="panel" style="margin-top:12px"><div class="panel-h"><h2>Linhas sem local</h2></div><ul class="lista">' + soltas.map(linhaHtml).join("") + "</ul></div>" : "");
}
function modalLocal(id) {
  const l = id ? (listaLocais || []).find(x => x.id === id) : null;
  abrir('<header class="mh"><h2 id="m-titulo">' + (l ? "Mudar nome do local" : "Novo local") + '</h2></header><form id="f-local" data-id="' + esc(id || "") + '" autocomplete="off">' +
    '<div class="fld"><label for="l-nome">Nome do local</label><input id="l-nome" type="text" required maxlength="80" value="' + esc(l ? l.nome : "") + '" placeholder="P1S"></div>' +
    (l ? '<div class="dica">O nome muda também em todas as máquinas e linhas deste local.</div>' : "") + acoesForm("Guardar") + "</form>", { tipo: "local" });
}
function modalApagarLocal(id) {
  const l = (listaLocais || []).find(x => x.id === id); if (!l) return;
  const maq = equip.filter(e => mesmo(e.setor, l.nome)).length, lin = listaLinhas.filter(x => mesmo(x.local, l.nome)).length, outros = listaLocais.filter(x => x.id !== id);
  abrir('<header class="mh"><h2 id="m-titulo">Apagar o local ' + esc(l.nome) + '</h2></header><form id="f-apagar-local" data-id="' + esc(id) + '">' +
    (maq || lin ? "<p>Este local é usado por " + maq + (maq === 1 ? " máquina" : " máquinas") + " e " + lin + (lin === 1 ? " linha" : " linhas") + ". Escolha para onde passam:</p>" +
      '<div class="fld"><label for="l-dest">Passar para</label><select id="l-dest"><option value="">Ficam sem local</option>' + outros.map(x => '<option value="' + esc(x.id) + '">' + esc(x.nome) + "</option>").join("") + "</select></div>"
      : '<p class="muted">Nenhuma máquina nem linha usa este local.</p>') +
    '<div class="erro" id="f-erro" role="alert"></div><div class="acoes"><button type="button" class="btn" data-act="voltar">Cancelar</button><button type="submit" class="btn pri danger-pri">Apagar local</button></div></form>', { tipo: "local" });
}
function modalLinha(id, localPre) {
  const x = id ? linhaPorId(id) : null;
  abrir('<header class="mh"><h2 id="m-titulo">' + (x ? "Editar linha" : "Nova linha") + '</h2></header><form id="f-linha" data-id="' + esc(id || "") + '" autocomplete="off">' +
    '<div class="row2"><div class="fld"><label for="ln-nome">Nome da linha</label><input id="ln-nome" type="text" required maxlength="80" value="' + esc(x ? x.nome : "") + '" placeholder="Linha de testos"></div>' +
    '<div class="fld"><label for="ln-local">Local</label><select id="ln-local">' + opcoesLocal(x ? x.local : (localPre || "")).replace('<option value="">Sem local</option>', '<option value="">Escolha o local</option>') + "</select></div></div>" +
    (x ? "" : '<div class="dica">A linha fica com um mapa vazio, que pode preencher na aba Mapa.</div>') + acoesForm(x ? "Guardar" : "Criar linha") + "</form>", { tipo: "linha" });
}
function setores() {
  const m = {}; let sem = false;
  equip.forEach(e => { if (e.setor) m[e.setor] = 1; else sem = true; });
  return { lista: Object.keys(m).sort((a, b) => a.localeCompare(b, "pt")), sem };
}
function renderEquip() {
  const s = setores(), key = s.lista.join("|") + (s.sem ? "|~" : "");
  if (key !== setoresKey) {
    setoresKey = key;
    $("#f-setor").innerHTML = '<option value="">Todos os setores</option>' + s.lista.map(x => '<option value="' + esc(x) + '">' + esc(x) + "</option>").join("") + (s.sem ? '<option value="__sem">(sem setor)</option>' : "");
    $("#f-setor").value = filtro.setor;
  }
  const L = listaFiltrada(), vis = L.slice(0, filtro.limite);
  $("#info-eq").textContent = L.length === equip.length ? equip.length + " equipamentos" : "A mostrar " + L.length + " de " + equip.length + " equipamentos";
  $("#tb-eq").innerHTML = vis.length ? vis.map(e => {
    const pr = e._prox, np = e._rows.length;
    return '<tr data-act="abrir-eq" data-id="' + esc(e.id) + '"><td><button class="link mono" data-act="abrir-eq" data-id="' + esc(e.id) + '">' + numHtml(e.numero) + "</button></td>" +
      "<td>" + esc(e.nome) + (e.marca ? "<small>" + esc(e.marca) + "</small>" : "") + '</td><td class="hide-sm">' + esc(e.setor || "—") + '</td><td class="hide-sm">' + (np ? np + (np === 1 ? " plano" : " planos") : "—") + "</td>" +
      "<td>" + (pr ? br(pr.due) + "<small>" + rel(pr.delta) + "</small>" : "—") + "</td><td>" + pill(e._pior) + "</td></tr>";
  }).join("") : '<tr><td colspan="6" class="vazio-s">Nenhum equipamento encontrado com esses filtros.</td></tr>';
  $("#mais-eq").innerHTML = L.length > vis.length ? '<div class="mais"><button class="btn" data-act="mais">Mostrar mais (' + (L.length - vis.length) + ")</button></div>" : "";
}

/* ---------- execuções ---------- */
function renderExec() {
  $("#info-exec").textContent = execs.length ? (execTotal > execs.length ? "Últimas " + execs.length + " de " + execTotal + " execuções" : execTotal + (execTotal === 1 ? " execução registada" : " execuções registadas")) : "Nenhuma execução registada ainda.";
  $("#tb-exec").innerHTML = execs.length ? execs.map(x => {
    const e = x.equipamentos || {};
    return '<tr><td class="mono">' + br(x.data) + '</td><td><button class="link mono" data-act="abrir-eq" data-id="' + esc(x.equipamento_id) + '">' + numHtml(e.numero || "—") + "</button></td><td>" + esc(e.nome || "") + '</td><td class="hide-sm">' + esc(x.tarefa) + "</td><td>" + esc(x.por) + '</td><td class="hide-sm">' + esc(x.obs || "") + "</td></tr>";
  }).join("") : '<tr><td colspan="6" class="vazio-s">Quando alguém registar uma manutenção, ela aparece aqui.</td></tr>';
}

/* ---------- utilizadores (admin) ---------- */
const PILL_U = { pendente: "warn", aprovado: "ok", recusado: "bad" };
function renderUsers() {
  $("#info-users").textContent = usuarios.length ? usuarios.length + (usuarios.length === 1 ? " conta" : " contas") + (pendentes ? " · " + pendentes + " a aguardar aprovação" : "") : "A carregar contas…";
  $("#tb-users").innerHTML = usuarios.length ? usuarios.map(u => {
    const eu = u.id === perfil.id, a = [];
    if (u.status === "pendente") a.push(btnU("aprovar", u, "Aprovar", "pri"), btnU("recusar", u, "Recusar", "danger"));
    if (u.status === "aprovado" && !eu) a.push(btnU(u.is_admin ? "tirar-admin" : "fazer-admin", u, u.is_admin ? "Retirar admin" : "Tornar admin", ""), btnU("revogar", u, "Revogar acesso", "danger"));
    if (u.status === "recusado") a.push(btnU("aprovar", u, "Aprovar", ""));
    return "<tr><td>" + esc(u.nome || "—") + (u.is_admin ? " <small>Administrador</small>" : "") + (eu ? " <small>(você)</small>" : "") + '</td><td class="hide-sm">' + esc(u.email) + '</td><td class="hide-sm">' + brTs(u.criado_em) + '</td><td><span class="pill ' + PILL_U[u.status] + '">' + esc(u.status === "pendente" ? "Pendente" : u.status === "aprovado" ? "Aprovada" : "Recusada") + '</span></td><td><div class="linha-acoes">' + a.join("") + "</div></td></tr>";
  }).join("") : '<tr><td colspan="5" class="vazio-s">Sem contas para mostrar.</td></tr>';
}
const btnU = (acao, u, rot, cls) => '<button class="btn sm ' + cls + '" data-act="u-' + acao + '" data-id="' + esc(u.id) + '">' + rot + "</button>";
async function mudarUsuario(id, campos, okMsg) {
  const r = await sb.from("profiles").update(campos).eq("id", id);
  if (r.error) { toast(msgDb(r.error)); return; }
  toast(okMsg); carregarUsuarios();
}

/* ====================== janela modal ====================== */
function abrir(html, opts) {
  if (!modal.aberto) ultimoFoco = document.activeElement;
  modal = Object.assign({ aberto: true }, opts || {});
  $("#sheet").innerHTML = html; $("#modal").hidden = false; document.body.style.overflow = "hidden";
  const f = $("#sheet [autofocus]") || $("#sheet input:not([readonly]):not([type=file]):not([type=checkbox]),#sheet textarea");
  (f || $("#sheet")).focus();
}
function fechar() {
  if (ocupado) return;
  modal = {}; $("#sheet").className = "sheet"; $("#modal").hidden = true; $("#sheet").innerHTML = ""; document.body.style.overflow = "";
  if (ultimoFoco && document.contains(ultimoFoco) && ultimoFoco.focus) ultimoFoco.focus();
}
function voltar() { if (modal.origem && modal.origem.tipo === "detalhe") modalDetalhe(modal.origem.id); else fechar(); }
const acoesForm = rot => '<div class="erro" id="f-erro" role="alert"></div><div class="acoes"><button type="button" class="btn" data-act="voltar">Cancelar</button><button type="submit" class="btn pri">' + rot + "</button></div>";
const equipPorId = id => equip.find(x => x.id === id);

function planoCampos(p, obrig) {
  p = p || {};
  const custom = p.dias && !PERIODOS.some(x => x[1] === p.dias);
  const sel = PERIODOS.map(x => '<option value="' + x[1] + '"' + (!custom && (p.dias || 30) === x[1] ? " selected" : "") + ">" + x[0] + " (" + x[1] + " dias)</option>").join("") + '<option value="x"' + (custom ? " selected" : "") + ">Outro número de dias…</option>";
  return '<div class="fld"><label for="p-tarefa">Tarefa de manutenção' + (obrig ? "" : " (opcional)") + '</label><input id="p-tarefa" type="text" maxlength="200" value="' + esc(p.tarefa || "") + '" placeholder="Ex.: lubrificar rolamentos e verificar correias"></div>' +
    '<div class="row2"><div class="fld"><label for="p-per">Repetir</label><select id="p-per">' + sel + "</select></div>" +
    '<div class="fld" id="p-diasbox"' + (custom ? "" : " hidden") + '><label for="p-dias">A cada quantos dias</label><input id="p-dias" type="number" min="1" max="3650" inputmode="numeric" value="' + (custom ? p.dias : "") + '"></div></div>' +
    (colResp ? '<div class="fld"><label for="p-resp">Responsável</label><select id="p-resp"><option value="">Ninguém atribuído</option>' + equipa.map(m => '<option value="' + esc(m.id) + '"' + (p.responsavel_id === m.id ? " selected" : "") + ">" + esc(m.nome) + "</option>").join("") + "</select></div>" : "") +
    '<div class="fld"><label for="p-ultima">Última vez que foi feita</label><input id="p-ultima" type="date" value="' + esc(p.ultima || "") + '" max="' + hoje() + '"><div class="dica">Em branco: a manutenção fica para fazer já (vence hoje).</div></div>';
}
function lerPlano(obrig) {
  const tarefa = $("#p-tarefa").value.trim();
  if (!tarefa) return obrig ? { erro: "Descreva a tarefa de manutenção." } : { plano: null };
  const per = $("#p-per").value, dias = per === "x" ? parseInt($("#p-dias").value, 10) : parseInt(per, 10);
  if (!(dias >= 1 && dias <= 3650)) return { erro: "Indique um intervalo entre 1 e 3650 dias." };
  const ultima = $("#p-ultima").value || null;
  if (ultima && (!DATA_RE.test(ultima) || ultima > hoje())) return { erro: "A data da última execução não pode ser no futuro." };
  const rs = $("#p-resp");
  return { plano: { tarefa, dias, ultima, responsavel_id: rs && rs.value ? rs.value : null } };
}

/* ---------- detalhe do equipamento ---------- */
function modalDetalhe(id) { abrir('<div id="det"></div>', { tipo: "detalhe", id, hist: null }); renderDetalhe(); carregarHistorico(id); }
async function carregarHistorico(id) {
  const r = await sb.from("execucoes").select("id,data,tarefa,por,obs").eq("equipamento_id", id).order("data", { ascending: false }).order("criado_em", { ascending: false }).limit(30);
  if (modal.tipo === "detalhe" && modal.id === id) { modal.hist = r.error ? [] : r.data; renderDetalhe(); }
}
function renderDetalhe() {
  const e = equipPorId(modal.id), box = $("#det"); if (!box) return;
  if (!e) { box.innerHTML = '<header class="mh"><h2 id="m-titulo">Equipamento não encontrado</h2></header><p class="muted">Pode ter sido apagado por outra pessoa.</p><div class="acoes"><button class="btn" data-act="fechar">Fechar</button></div>'; return; }
  const planos = e._rows.length ? e._rows.map(r => {
    const c = ST[r.st].c;
    return '<li class="plano"><div><div class="pl-t">' + esc(r.p.tarefa) + '</div><div class="pl-s">' + esc(nomePeriodo(r.dias)) + " · última: " + br(r.p.ultima) + " · próxima: " + br(r.due) + (r.p.responsavel_id && nomeResp(r.p.responsavel_id) ? " · responsável: " + esc(nomeResp(r.p.responsavel_id)) : "") + "</div></div>" +
      '<div class="pl-st">' + pill(r.st) + '<span class="c-' + c + '">' + rel(r.delta) + "</span></div>" +
      '<div class="pl-ac"><button class="btn pri sm" data-act="reg" data-eq="' + esc(e.id) + '" data-plano="' + esc(r.p.id) + '" data-volta="1">Registar execução</button>' +
      '<button class="btn sm" data-act="editar-plano" data-eq="' + esc(e.id) + '" data-plano="' + esc(r.p.id) + '">Editar</button>' +
      '<button class="btn sm danger" data-act="excluir-plano" data-eq="' + esc(e.id) + '" data-plano="' + esc(r.p.id) + '">Remover</button></div></li>';
  }).join("") : '<li class="vazio-s">Este equipamento ainda não tem plano de manutenção.</li>';
  const h = modal.hist;
  const hist = h == null ? '<li class="vazio-s">A carregar…</li>' : h.length ? h.map(x => '<li><span class="mono">' + br(x.data) + "</span> · <b>" + esc(x.tarefa) + "</b> · " + esc(x.por) + (x.obs ? '<div class="obs">' + esc(x.obs) + "</div>" : "") + "</li>").join("") : '<li class="vazio-s">Nenhuma execução registada.</li>';
  box.innerHTML = '<header class="mh"><div><span class="mono">' + numHtml(e.numero) + '</span><h2 id="m-titulo">' + esc(e.nome) + '</h2><div class="muted">' + esc(e.setor || "Sem setor") + (e.linha_id && linhaPorId(e.linha_id) ? " · Linha: " + esc(linhaPorId(e.linha_id).nome) : "") + (e.marca ? " · Marca: " + esc(e.marca) : "") + '</div></div><button class="btn sm" data-act="fechar">Fechar</button></header>' +
    '<div class="mbar"><button class="btn sm" data-act="editar-eq" data-id="' + esc(e.id) + '">Editar dados</button><button class="btn sm" data-act="novo-plano" data-eq="' + esc(e.id) + '">Adicionar plano</button></div>' +
    '<h3>Planos de manutenção</h3><ul class="lista">' + planos + "</ul><h3>Histórico" + (h && h.length >= 30 ? " (30 mais recentes)" : "") + '</h3><ul class="hist">' + hist + "</ul>" +
    (perfil.is_admin ? '<div class="rodape"><button class="btn sm danger" data-act="excluir-eq" data-id="' + esc(e.id) + '">Apagar equipamento</button></div>' : "");
}
function modalRegisto(eqId, planoId, volta) {
  const e = equipPorId(eqId), p = e && e._rows.find(r => r.p.id === planoId);
  if (!p) { toast("Esse plano já não existe."); return; }
  abrir('<header class="mh"><div><span class="mono">' + numHtml(e.numero) + '</span><h2 id="m-titulo">Registar manutenção</h2><div class="muted">' + esc(e.nome) + "</div></div></header>" +
    '<form id="f-reg" data-eq="' + esc(eqId) + '" data-plano="' + esc(planoId) + '" autocomplete="off"><div class="fld"><label>Tarefa</label><div>' + esc(p.p.tarefa) + "</div></div>" +
    '<div class="fld"><label for="r-data">Data da execução</label><input id="r-data" type="date" required value="' + hoje() + '" max="' + hoje() + '"><div class="dica">Será registada em nome de ' + esc(perfil.nome || perfil.email) + ".</div></div>" +
    '<div class="fld"><label for="r-obs">Observações (opcional)</label><textarea id="r-obs" class="plain" rows="3" maxlength="600" placeholder="Peças trocadas, problemas encontrados…"></textarea></div>' +
    acoesForm("Registar") + "</form>", { tipo: "reg", origem: volta ? { tipo: "detalhe", id: eqId } : null });
  $("#r-obs").focus();
}
function modalEquip(id) {
  const e = id ? equipPorId(id) : null, lista = listaLocais !== null;
  const campoLocal = lista
    ? '<div class="fld"><label for="e-setor">Local</label><select id="e-setor">' + opcoesLocal(e ? e.setor || "" : "") + "</select>" + (perfil.is_admin ? '<div class="dica">Para acrescentar um local, use a aba <a href="#locais" data-act="fechar">Locais e linhas</a>.</div>' : '<div class="dica">Falta um local? Peça ao administrador.</div>') + "</div>"
    : '<div class="fld"><label for="e-setor">Setor (local)</label><input id="e-setor" type="text" maxlength="80" list="dl-setor" value="' + esc(e ? e.setor || "" : "") + '"><datalist id="dl-setor">' + setoresSugeridos().map(x => '<option value="' + esc(x) + '">').join("") + "</datalist></div>";
  const campoLinha = lista && colLinha ? '<div class="fld"><label for="e-linha">Linha</label><select id="e-linha">' + opcoesLinha(e ? e.setor || "" : "", e ? e.linha_id || "" : "") + "</select></div>" : "";
  abrir('<header class="mh"><h2 id="m-titulo">' + (e ? "Editar equipamento" : "Novo equipamento") + '</h2></header><form id="f-equip" data-id="' + esc(id || "") + '" autocomplete="off">' +
    '<div class="row2"><div class="fld"><label for="e-num">Número (TAG)</label><input id="e-num" type="text" required maxlength="60" value="' + esc(e ? e.numero : "") + '"' + (e && !semNum(e.numero) ? " readonly" : " autofocus") + ">" + (e ? (semNum(e.numero) ? '<div class="dica dica-sn">Ainda não tem número. Escreva o número real e guarde para tirar o destaque.</div>' : '<div class="dica">O número identifica o equipamento e não pode ser alterado.</div>') : '<label class="chk"><input type="checkbox" id="e-sn"> Este equipamento não tem número</label><div class="dica" id="e-sn-dica" hidden>Será registado como <b>' + esc(proximoSN()) + '</b> e ficará destacado até lhe atribuir o número real.</div>') + "</div>" +
    campoLocal + "</div>" + campoLinha +
    '<div class="fld"><label for="e-nome">Nome do equipamento</label><input id="e-nome" type="text" required maxlength="200" value="' + esc(e ? e.nome : "") + '"></div>' +
    (colMarca ? '<div class="fld"><label for="e-marca">Marca (opcional)</label><input id="e-marca" type="text" maxlength="80" value="' + esc(e ? e.marca || "" : "") + '" placeholder="Ex.: Siemens"></div>' : "") +
    (e ? "" : "<h3>Primeiro plano de manutenção</h3>" + planoCampos(null, false)) + acoesForm("Guardar") + "</form>", { tipo: "equip", origem: e ? { tipo: "detalhe", id } : null });
}
function modalPlano(eqId, planoId) {
  const e = equipPorId(eqId), r = e && planoId ? e._rows.find(x => x.p.id === planoId) : null;
  if (!e) return;
  abrir('<header class="mh"><div><span class="mono">' + numHtml(e.numero) + '</span><h2 id="m-titulo">' + (r ? "Editar plano" : "Novo plano") + '</h2></div></header><form id="f-plano" data-eq="' + esc(eqId) + '" data-plano="' + esc(planoId || "") + '" autocomplete="off">' + planoCampos(r ? r.p : null, true) + acoesForm("Guardar") + "</form>", { tipo: "plano", origem: { tipo: "detalhe", id: eqId } });
  $("#p-tarefa").focus();
}

/* ---------- operações em lote ---------- */
const telaProgresso = t => '<header class="mh"><h2 id="m-titulo">' + t + '</h2></header><div class="prog"><i id="pg-bar"></i></div><p id="pg-txt" class="muted">A preparar…</p><div id="pg-fim"></div>';
function atualizaProg(n, t) { const b = $("#pg-bar"), x = $("#pg-txt"); if (b) b.style.width = (t ? n / t * 100 : 0) + "%"; if (x) x.textContent = n + " de " + t; }
function fimLote(msg) {
  ocupado = false;
  const f = $("#pg-fim"); if (f) f.innerHTML = "<p>" + esc(msg) + '</p><div class="acoes"><button class="btn pri" data-act="fechar">Fechar</button></div>';
}
function dividir(linha, sep) {
  const out = []; let cur = "", q = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (q) { if (ch === '"') { if (linha[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"' && cur === "") q = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim()); return out;
}
function lerLista(txt) {
  const ls = txt.replace(/\r/g, "").split("\n").filter(l => l.trim());
  const res = { itens: [], ignoradas: 0, repetidos: 0 }; if (!ls.length) return res;
  const a = ls[0], cont = { "\t": (a.match(/\t/g) || []).length, ";": (a.match(/;/g) || []).length, ",": (a.match(/,/g) || []).length };
  let sep = "\t", best = cont["\t"];
  [";", ","].forEach(k => { if (cont[k] > best) { sep = k; best = cont[k]; } });
  const vistos = new Set();
  ls.forEach((l, i) => {
    let c;
    if (best === 0) { const m = l.trim().match(/^(\S+)\s+(.+)$/); c = m ? [m[1], m[2]] : [l.trim()]; } else c = dividir(l, sep);
    if (i === 0 && /^(n[uú]mero|c[oó]digo|tag|n[º°o]\.?|id)$/i.test(c[0] || "")) return;
    const numero = (c[0] || "").trim().slice(0, 60), nome = (c[1] || "").trim().slice(0, 200), setor = (c[2] || "").trim().slice(0, 80);
    if (!numero || !nome) { res.ignoradas++; return; }
    if (vistos.has(numero)) { res.repetidos++; return; }
    vistos.add(numero); res.itens.push({ numero, nome, setor });
  });
  return res;
}
function modalImportar() {
  abrir('<header class="mh"><h2 id="m-titulo">Importar lista de equipamentos</h2></header><div id="imp-corpo">' +
    '<p class="dica">Uma linha por equipamento: <b>número</b>, <b>nome</b> e, se quiser, <b>setor</b>. No Excel, selecione as colunas, copie e cole aqui. Também aceita ficheiro .csv ou .txt. Equipamentos que já existem têm só o nome e o setor atualizados.</p>' +
    '<div class="fld"><label for="imp-txt">Lista</label><textarea id="imp-txt" rows="7" spellcheck="false" placeholder="TR-0001;Torno CNC;Maquinação&#10;PR-0002;Prensa hidráulica 200 t;Estampagem&#10;CP-0003;Compressor de parafuso;Utilidades"></textarea></div>' +
    '<div class="fld"><label for="imp-file">Ou escolha um ficheiro</label><input id="imp-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain"></div>' +
    '<div id="imp-prev" class="prev" aria-live="polite">Cole a lista para ver quantos equipamentos serão importados.</div>' +
    '<label class="chk"><input type="checkbox" id="imp-plano"> Criar um plano de manutenção para os equipamentos novos</label>' +
    '<div id="imp-planobox" hidden>' + planoCampos(null, true) + "</div>" +
    '<div class="erro" id="f-erro" role="alert"></div><div class="acoes"><button class="btn" data-act="fechar">Cancelar</button><button class="btn pri" id="imp-go" disabled>Importar</button></div></div>', { tipo: "imp", imp: null });
}
function previaImport() {
  const r = lerLista($("#imp-txt").value), mapa = new Map(equip.map(e => [e.numero, e]));
  r.itens.forEach(i => { const e = mapa.get(i.numero); i.existe = !!e; i.mudou = !!e && (e.nome !== i.nome || (i.setor && i.setor !== (e.setor || ""))); });
  modal.imp = r;
  const novos = r.itens.filter(i => !i.existe).length, ex = r.itens.length - novos, mud = r.itens.filter(i => i.mudou).length;
  const p = $("#imp-prev"), go = $("#imp-go");
  if (!r.itens.length) { p.textContent = $("#imp-txt").value.trim() ? "Nenhuma linha válida. Cada linha precisa de número e nome." : "Cole a lista para ver quantos equipamentos serão importados."; go.disabled = true; return; }
  p.innerHTML = "<b>" + r.itens.length + " equipamentos encontrados</b>: " + novos + " novos, " + ex + " já registados" + (mud ? " (" + mud + " com dados a atualizar)" : "") + "." +
    (r.ignoradas ? " " + r.ignoradas + " linhas ignoradas (sem número ou nome)." : "") + (r.repetidos ? " " + r.repetidos + " repetidas na lista." : "") +
    '<br><span class="mono">' + esc(r.itens[0].numero) + "</span> " + esc(r.itens[0].nome) + (r.itens[1] ? '<br><span class="mono">' + esc(r.itens[1].numero) + "</span> " + esc(r.itens[1].nome) : "") + (r.itens.length > 2 ? "<br>…" : "");
  go.disabled = (novos + mud) === 0;
  if (go.disabled) p.innerHTML += "<br>Nada de novo para importar.";
}
async function executarImport() {
  const imp = modal.imp; if (!imp || !imp.itens.length) return;
  const box = $("#f-erro"); box.textContent = "";
  let base = null;
  if ($("#imp-plano").checked) { const r = lerPlano(true); if (r.erro) { box.textContent = r.erro; return; } base = r.plano; }
  const mapa = new Map(equip.map(e => [e.numero, e]));
  const itens = imp.itens.filter(i => !i.existe || i.mudou);
  ocupado = true; $("#sheet").innerHTML = telaProgresso("A importar equipamentos"); atualizaProg(0, itens.length);
  let feitos = 0, falha = "";
  try {
    for (const lote of chunks(itens, 200)) {
      const rows = lote.map(i => ({ numero: i.numero, nome: i.nome, setor: i.setor || (mapa.get(i.numero) ? mapa.get(i.numero).setor || "" : "") }));
      const { data, error } = await sb.from("equipamentos").upsert(rows, { onConflict: "numero" }).select("id,numero");
      if (error) throw error;
      if (base) {
        const novos = new Set(lote.filter(i => !i.existe).map(i => i.numero));
        const planos = data.filter(d => novos.has(d.numero)).map(d => ({ equipamento_id: d.id, tarefa: base.tarefa, dias: base.dias, ultima: base.ultima, inicio: hoje(), ...respCampo(base) }));
        if (planos.length) { const r2 = await sb.from("planos").insert(planos); if (r2.error) throw r2.error; }
      }
      feitos += lote.length; atualizaProg(feitos, itens.length);
    }
  } catch (e) { falha = msgDb(e); }
  await carregarDados();
  fimLote(feitos + " equipamentos gravados" + (falha ? ". Parou com um erro: " + falha : "."));
}
function modalLote() {
  const L = listaFiltrada();
  abrir('<header class="mh"><h2 id="m-titulo">Plano em lote</h2></header><form id="f-lote" autocomplete="off"><div>' +
    "<p>Adiciona o plano abaixo a <b>" + L.length + " equipamentos</b> (" + esc(descFiltro()) + "). Quem já tem um plano com a mesma tarefa é ignorado.</p>" +
    planoCampos(null, true) + '<div class="dica">Dica: use a pesquisa e os filtros antes de abrir esta janela para escolher que equipamentos recebem o plano.</div>' + acoesForm("Aplicar a " + L.length) + "</div></form>", { tipo: "lote" });
  if (!L.length) $("#f-lote button[type=submit]").disabled = true;
}
async function executarLote() {
  const r = lerPlano(true), box = $("#f-erro");
  if (r.erro) { box.textContent = r.erro; return; }
  const t = norm(r.plano.tarefa).trim();
  const alvo = listaFiltrada().filter(e => !e._rows.some(x => norm(x.p.tarefa).trim() === t));
  if (!alvo.length) { box.textContent = "Todos os equipamentos filtrados já têm essa tarefa."; return; }
  ocupado = true; $("#sheet").innerHTML = telaProgresso("A aplicar plano"); atualizaProg(0, alvo.length);
  let feitos = 0, falha = "";
  try {
    for (const lote of chunks(alvo, 500)) {
      const rows = lote.map(e => ({ equipamento_id: e.id, tarefa: r.plano.tarefa, dias: r.plano.dias, ultima: r.plano.ultima, inicio: hoje(), ...respCampo(r.plano) }));
      const { error } = await sb.from("planos").insert(rows);
      if (error) throw error;
      feitos += lote.length; atualizaProg(feitos, alvo.length);
    }
  } catch (e) { falha = msgDb(e); }
  await carregarDados();
  fimLote(feitos + " equipamentos atualizados" + (falha ? ". Parou com um erro: " + falha : "."));
}

/* ====================== formulários ====================== */
async function gravar(fn) {
  for (let t = 0; t < 2; t++) {
    try { const r = await fn(); if (r && r.error) throw r.error; return true; }
    catch (e) {
      if (t === 0 && e && String(e.message || "").toLowerCase().includes("fetch")) { await sleep(600); continue; }
      const box = $("#f-erro"); if (box) box.textContent = msgDb(e); else toast(msgDb(e)); return false;
    }
  }
  return false;
}
document.addEventListener("submit", async ev => {
  ev.preventDefault();
  const f = ev.target, erro = $("#a-erro") || $("#f-erro"), btn = f.querySelector("button[type=submit]");
  if (erro) erro.textContent = "";
  const falha = m => { if (erro) erro.textContent = m; };

  /* --- autenticação --- */
  if (f.id === "f-login") {
    const email = $("#a-email").value.trim(), senha = $("#a-senha").value;
    if (!EMAIL_RE.test(email) || !senha) return falha("Indique o email e a senha.");
    btn.disabled = true; await fazerLogin(email, senha); if (document.contains(btn)) btn.disabled = false; return;
  }
  if (f.id === "f-registo") {
    const nome = $("#a-nome").value.trim(), email = $("#a-email").value.trim(), s1 = $("#a-senha").value, s2 = $("#a-senha2").value;
    if (!nome) return falha("Indique o seu nome.");
    if (!EMAIL_RE.test(email)) return falha("Indique um email válido.");
    if (s1.length < 8) return falha("A senha tem de ter pelo menos 8 caracteres.");
    if (s1 !== s2) return falha("As duas senhas não são iguais.");
    btn.disabled = true; await fazerRegisto(nome, email, s1); if (document.contains(btn)) btn.disabled = false; return;
  }
  if (f.id === "f-esqueci") {
    const email = $("#a-email").value.trim();
    if (!EMAIL_RE.test(email)) return falha("Indique um email válido.");
    btn.disabled = true; await pedirRecuperacao(email); if (document.contains(btn)) btn.disabled = false; return;
  }
  if (f.id === "f-reset") {
    const s1 = $("#a-senha").value, s2 = $("#a-senha2").value;
    if (s1.length < 8) return falha("A senha tem de ter pelo menos 8 caracteres.");
    if (s1 !== s2) return falha("As duas senhas não são iguais.");
    btn.disabled = true; await definirNovaSenha(s1); if (document.contains(btn)) btn.disabled = false; return;
  }

  /* --- dados --- */
  if (!sb || !perfil || perfil.status !== "aprovado") return;
  if (f.id === "f-reg") {
    const e = equipPorId(f.dataset.eq), pl = e && e._rows.find(r => r.p.id === f.dataset.plano);
    const data = $("#r-data").value, obs = $("#r-obs").value.trim();
    if (!pl) return falha("Esse plano foi removido por outra pessoa.");
    if (!DATA_RE.test(data) || data > hoje()) return falha("Indique uma data válida, que não seja no futuro.");
    btn.disabled = true;
    const ok = await gravar(() => sb.rpc("registar_execucao", { p_plano: pl.p.id, p_data: data, p_obs: obs }));
    btn.disabled = false;
    if (ok) { toast("Manutenção registada"); await carregarDados(); if (rota() === "execucoes") carregarExec(); voltar(); }
  } else if (f.id === "f-equip") {
    const id = f.dataset.id, nome = $("#e-nome").value.trim(), setor = $("#e-setor").value.trim(), sn = !id && $("#e-sn") && $("#e-sn").checked;
    const mc = Object.assign(colMarca ? { marca: $("#e-marca").value.trim() } : {}, colLinha && $("#e-linha") ? { linha_id: $("#e-linha").value || null } : {});
    let numero = sn ? proximoSN() : $("#e-num").value.trim();
    if (!numero || !nome) return falha(sn ? "Indique o nome do equipamento." : "Indique o número e o nome do equipamento.");
    if (id && !$("#e-num").readOnly && equip.some(x => x.numero === numero && x.id !== id)) return falha("Já existe um equipamento com o número " + numero + ".");
    let plano = null;
    if (!id) { const r = lerPlano(false); if (r.erro) return falha(r.erro); plano = r.plano; if (!sn && equip.some(x => x.numero === numero)) return falha("Já existe um equipamento com o número " + numero + "."); }
    btn.disabled = true;
    let novoId = id;
    const ok = await gravar(async () => {
      if (id) return sb.from("equipamentos").update($("#e-num").readOnly ? { nome, setor, ...mc } : { numero, nome, setor, ...mc }).eq("id", id);
      let r = await sb.from("equipamentos").insert({ numero, nome, setor, ...mc }).select("id").single();
      for (let t = 0; sn && r.error && r.error.code === "23505" && t < 3; t++) { numero = "S/N-" + String(parseInt(numero.slice(4), 10) + 1).padStart(3, "0"); r = await sb.from("equipamentos").insert({ numero, nome, setor, ...mc }).select("id").single(); }
      if (r.error) return r;
      novoId = r.data.id;
      if (plano) return sb.from("planos").insert({ equipamento_id: novoId, tarefa: plano.tarefa, dias: plano.dias, ultima: plano.ultima, inicio: hoje(), ...respCampo(plano) });
      return r;
    });
    btn.disabled = false;
    if (ok) { toast(id ? "Dados guardados" : sn ? "Registado como " + numero + ". Falta atribuir o número." : "Equipamento registado"); await carregarDados(); modalDetalhe(novoId); }
  } else if (f.id === "f-local") {
    const id = f.dataset.id, nome = $("#l-nome").value.trim();
    if (!nome) return falha("Escreva o nome do local.");
    if ((listaLocais || []).some(x => mesmo(x.nome, nome) && x.id !== id)) return falha("Já existe um local com esse nome.");
    btn.disabled = true;
    const ok = await gravar(() => id ? sb.rpc("renomear_local", { p_id: id, p_nome: nome }) : sb.from("locais").insert({ nome }));
    btn.disabled = false;
    if (ok) { toast(id ? "Nome do local alterado" : "Local criado"); await carregarDados(); fechar(); }
  } else if (f.id === "f-apagar-local") {
    const dest = $("#l-dest") ? $("#l-dest").value || null : null;
    btn.disabled = true;
    const ok = await gravar(() => sb.rpc("apagar_local", { p_id: f.dataset.id, p_destino: dest }));
    btn.disabled = false;
    if (ok) { toast("Local apagado"); await carregarDados(); fechar(); }
  } else if (f.id === "f-linha") {
    const id = f.dataset.id, nome = $("#ln-nome").value.trim(), local = $("#ln-local").value.trim();
    if (!nome) return falha("Escreva o nome da linha.");
    if (!local) return falha("Escolha o local da linha.");
    if (listaLinhas.some(x => x.id !== id && mesmo(x.nome, nome) && mesmo(x.local, local))) return falha("Já existe uma linha com esse nome neste local.");
    btn.disabled = true;
    const ordem = listaLinhas.reduce((m, x) => Math.max(m, x.ordem), 0) + 1;
    const ok = await gravar(() => id ? sb.rpc("editar_linha", { p_id: id, p_nome: nome, p_local: local })
      : sb.from("mapas").insert({ nome, local, ordem, ramais: [{ id: "r" + Math.random().toString(36).slice(2, 9), nome: "Principal", origem: null, destino: null, continua: "", maquinas: [] }] }));
    btn.disabled = false;
    if (ok) { toast(id ? "Linha guardada" : "Linha criada"); await carregarDados(); fechar(); }
  } else if (f.id === "f-plano") {
    const e = equipPorId(f.dataset.eq); if (!e) return falha("Equipamento não encontrado.");
    const r = lerPlano(true); if (r.erro) return falha(r.erro);
    btn.disabled = true;
    const ok = await gravar(() => f.dataset.plano
      ? sb.from("planos").update({ tarefa: r.plano.tarefa, dias: r.plano.dias, ultima: r.plano.ultima, ...respCampo(r.plano) }).eq("id", f.dataset.plano)
      : sb.from("planos").insert({ equipamento_id: e.id, tarefa: r.plano.tarefa, dias: r.plano.dias, ultima: r.plano.ultima, inicio: hoje(), ...respCampo(r.plano) }));
    btn.disabled = false;
    if (ok) { toast("Plano guardado"); await carregarDados(); voltar(); }
  } else if (f.id === "f-lote") executarLote();
});

/* ====================== cliques ====================== */
function armar(btn, txt, fn) {
  if (btn.dataset.armado) { fn(); return; }
  btn.dataset.armado = "1"; const antes = btn.textContent; btn.textContent = txt;
  setTimeout(() => { if (document.contains(btn)) { delete btn.dataset.armado; btn.textContent = antes; } }, 4000);
}
function csv(rows) {
  return "﻿" + rows.map(r => r.map(c => {
    c = String(c == null ? "" : c); if (/^[=+@]|^-(?!\d)/.test(c)) c = "'" + c;
    return /[;"\n\r]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c;
  }).join(";")).join("\r\n");
}
function baixar(nome, rows) {
  const url = URL.createObjectURL(new Blob([csv(rows)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = nome + "-" + hoje() + ".csv";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
document.addEventListener("click", async ev => {
  const au = ev.target.closest("[data-auth]");
  if (au) {
    const v = au.dataset.auth;
    if (v === "reenviar") {
      const { error } = await sb.auth.resend({ type: "signup", email: reenviarEmail, options: { emailRedirectTo: redirecionamento() } });
      authMsg = error ? { t: "bad", m: msgAuth(error) } : { t: "ok", m: "Email de confirmação reenviado para " + reenviarEmail + "." };
      if (!error) reenviarEmail = "";
      render(); return;
    }
    authView = v; authMsg = null; reenviarEmail = ""; render(); return;
  }
  if (ev.target.id === "imp-go") { executarImport(); return; }
  const t = ev.target.closest("[data-act]"); if (!t) return;
  const a = t.dataset.act, d = t.dataset;
  if (a === "abrir-eq") modalDetalhe(d.id);
  else if (a === "reg") modalRegisto(d.eq, d.plano, !!d.volta);
  else if (a === "novo-eq") modalEquip(null);
  else if (a === "editar-eq") modalEquip(d.id);
  else if (a === "novo-plano") modalPlano(d.eq, null);
  else if (a === "editar-plano") modalPlano(d.eq, d.plano);
  else if (a === "importar") modalImportar();
  else if (a === "lote") modalLote();
  else if (a === "folha") modalFolha();
  else if (a === "folha-todas") { document.querySelectorAll("#fs-lista [data-fs]").forEach(c => folhaSel.add(c.dataset.fs)); folhaMarcas(); }
  else if (a === "folha-limpar") { folhaSel.clear(); folhaMarcas(); }
  else if (a === "folha-seguinte") { if (folhaPodeAtribuir()) folhaPasso2(); else { folhaDest = ""; folhaPasso3(); } }
  else if (a === "folha-voltar") folhaPasso1();
  else if (a === "folha-gerar") folhaGerar();
  else if (a === "imprimir") window.print();
  else if (a === "fechar") fechar();
  else if (a === "voltar") voltar();
  else if (a === "mais") { filtro.limite += 100; renderEquip(); }
  else if (a === "tema") alternarTema();
  else if (a === "ver-sn") {
    Object.assign(filtro, { q: "S/N-", setor: "", status: "", limite: 100 }); $("#busca").value = "S/N-"; $("#f-setor").value = ""; $("#f-status").value = ""; setoresKey = "";
    if (location.hash === "#equipamentos") render(); else location.hash = "equipamentos";
  }
  else if (a === "sair") { await sb.auth.signOut(); }
  else if (a === "verificar") { carregando = true; render(); await carregarPerfil(); carregando = false; if (perfil && perfil.status === "aprovado") await entrar(); else render(); }
  else if (a === "ir-status" || a === "ir-setor") {
    Object.assign(filtro, { q: "", setor: a === "ir-setor" ? d.setor : "", status: a === "ir-status" ? d.st : "", limite: 100 });
    $("#busca").value = ""; $("#f-status").value = filtro.status; setoresKey = "";
    if (location.hash === "#equipamentos") render(); else location.hash = "equipamentos";
  }
  else if (a === "excluir-plano") armar(t, "Clique de novo para remover", async () => {
    const ok = await gravar(() => sb.from("planos").delete().eq("id", d.plano));
    if (ok) { toast("Plano removido"); await carregarDados(); }
  });
  else if (a === "excluir-eq") armar(t, "Clique de novo para apagar", async () => {
    const ok = await gravar(() => sb.from("equipamentos").delete().eq("id", d.id));
    if (ok) { toast("Equipamento apagado"); fechar(); await carregarDados(); }
  });
  else if (a === "exp-exec") {
    try {
      const L = await fetchAll("execucoes", "id,data,tarefa,por,obs,criado_em,equipamentos(numero,nome,setor)");
      L.sort((x, y) => String(y.data).localeCompare(String(x.data)) || String(y.criado_em).localeCompare(String(x.criado_em)));
      baixar("execucoes", [["Data", "Nº", "Equipamento", "Setor", "Tarefa", "Responsável", "Observações"]].concat(L.map(x => { const e = x.equipamentos || {}; return [br(x.data), e.numero || "", e.nome || "", e.setor || "", x.tarefa, x.por, x.obs || ""]; })));
    } catch (e) { toast(msgDb(e)); }
  }
  else if (a === "exp-sit") {
    const rows = [["Nº", "Equipamento", "Marca", "Setor", "Tarefa", "Periodicidade (dias)", "Última execução", "Próxima", "Situação"]];
    equip.forEach(e => { if (!e._rows.length) rows.push([e.numero, e.nome, e.marca || "", e.setor || "", "", "", "", "", ST.sem.t]); e._rows.forEach(r => rows.push([e.numero, e.nome, e.marca || "", e.setor || "", r.p.tarefa, r.dias, br(r.p.ultima), br(r.due), ST[r.st].t])); });
    baixar("situacao-planos", rows);
  }
  else if (a === "loc-recarregar") { await carregarListas(); render(); }
  else if (a === "loc-novo") modalLocal(null);
  else if (a === "loc-renomear") modalLocal(d.id);
  else if (a === "loc-apagar") modalApagarLocal(d.id);
  else if (a === "lin-nova") modalLinha(null, d.local);
  else if (a === "lin-editar") modalLinha(d.id);
  else if (a === "loc-mapa") { if (window.MapaTab && window.MapaTab.abrirLinha) window.MapaTab.abrirLinha(d.id); }
  else if (a === "lin-apagar") armar(t, "Clique de novo para apagar a linha e o mapa", async () => {
    const ok = await gravar(() => sb.from("mapas").delete().eq("id", d.id));
    if (ok) { toast("Linha apagada"); await carregarDados(); }
  });
  else if (a === "u-aprovar") mudarUsuario(d.id, { status: "aprovado", decidido_em: new Date().toISOString() }, "Conta aprovada");
  else if (a === "u-recusar") armar(t, "Clique de novo para recusar", () => mudarUsuario(d.id, { status: "recusado", decidido_em: new Date().toISOString() }, "Conta recusada"));
  else if (a === "u-revogar") armar(t, "Clique de novo para revogar", () => mudarUsuario(d.id, { status: "recusado", is_admin: false, decidido_em: new Date().toISOString() }, "Acesso revogado"));
  else if (a === "u-fazer-admin") armar(t, "Clique de novo para confirmar", () => mudarUsuario(d.id, { is_admin: true }, "Passou a administrador"));
  else if (a === "u-tirar-admin") mudarUsuario(d.id, { is_admin: false }, "Deixou de ser administrador");
});
document.addEventListener("change", ev => {
  const t = ev.target;
  if (t.id === "e-sn") { const n = $("#e-num"); n.disabled = t.checked; n.required = !t.checked; if (t.checked) n.value = ""; $("#e-sn-dica").hidden = !t.checked; return; }
  if (t.id === "e-setor" && $("#e-linha")) { const cur = linhaPorId($("#e-linha").value); $("#e-linha").innerHTML = opcoesLinha(t.value, cur && mesmo(cur.local, t.value) ? cur.id : ""); return; }
  if (t.id === "p-per") { $("#p-diasbox").hidden = t.value !== "x"; if (t.value === "x") $("#p-dias").focus(); }
  else if (t.id === "imp-plano") $("#imp-planobox").hidden = !t.checked;
  else if (t.id === "imp-file" && t.files && t.files[0]) t.files[0].text().then(txt => { $("#imp-txt").value = txt; previaImport(); }).catch(() => { $("#f-erro").textContent = "Não foi possível ler o ficheiro."; });
  else if (t.id === "f-setor") { filtro.setor = t.value; filtro.limite = 100; renderEquip(); }
  else if (t.id === "f-status") { filtro.status = t.value; filtro.limite = 100; renderEquip(); }
});
document.addEventListener("input", ev => {
  const t = ev.target;
  if (t.id === "busca") { filtro.q = t.value; filtro.limite = 100; renderEquip(); }
  else if (t.id === "imp-txt") previaImport();
});
document.addEventListener("keydown", ev => { if (ev.key === "Escape" && modal.aberto) fechar(); });
window.addEventListener("hashchange", aoMudarRota);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && perfil && perfil.status === "aprovado" && !modal.aberto) { carregarDados(); carregarPendentes(); }
});

/* ====================== início ====================== */
function boot() {
  if (!CFG_OK) { carregando = false; render(); return; }
  sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  render();
  sb.auth.onAuthStateChange((ev, session) => { setTimeout(() => onAuth(ev, session), 0); });
}
boot();
})();
