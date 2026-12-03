/* Aba "Mapa": mapa de cada linha de produção, ao estilo de um mapa de metro.
   Os mapas ficam na tabela public.mapas (supabase/migracao-mapa.sql): uma linha por mapa,
   com os ramais e as máquinas guardados em JSON. A cor de cada ponto vem da situação de
   manutenção do equipamento com o mesmo número (Atrasada, A vencer, Em dia, Sem plano). */
(function () {
"use strict";

const ROW = 40, COLW = 340, X0 = 34, Y0 = 54;
const SIT = {
  atrasada: { t: "Atrasada", c: "var(--bad)", p: "bad" },
  vencer: { t: "A vencer", c: "var(--warn)", p: "warn" },
  ok: { t: "Em dia", c: "var(--ok)", p: "ok" },
  sem: { t: "Sem plano", c: "var(--muted)", p: "mute" },
  nr: { t: "Não registado", c: "var(--surface)", p: "mute" }
};
const $ = (s, r) => (r || document).querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = p => p + Math.random().toString(36).slice(2, 9);
const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
const key = n => String(n || "").trim().toLowerCase();
const lsGet = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const novoRamal = (nome, origem) => ({ id: uid("r"), nome, origem: origem || null, destino: null, continua: "", maquinas: [] });
const novaMaq = () => ({ id: uid("m"), numero: "", nome: "", notas: "" });

/* ---------- estado ---------- */
let C = null;                 // contexto da aplicação: sb, equip, perfil, toast, msgDb, br, rel
let linhas = [], atual = lsGet("pm-mapa-linha"), localSel = lsGet("pm-mapa-local"), estado = "inicial", erroMsg = ""; // localSel: local escolhido ("__sem" = linhas sem local)
let editing = false, sel = null, view = { x: 20, y: 0, k: 1 }, box = null, drag = null, pend = null;
let undo = [], redo = [], found = new Set(), dirty = new Set(), saveT = 0, guardado = "", construido = false, porNum = new Map();
let colLocal = true, criando = false, locaisTab = null, meta = new Set(); // locaisTab: lista própria de locais (null = tabela ainda não existe); meta: linhas com nome/local por gravar // colLocal: a tabela já tem a coluna "local"; criando: formulário de nova linha aberto

const L = () => linhas.find(l => l.id === atual) || null;
const doLocal = (l, loc) => loc === "__sem" ? !l.local.trim() : !!loc && key(l.local) === key(loc);
const localDe = l => l.local.trim() || "__sem";
const R = id => L().ramais.find(r => r.id === id);
function F(id) { const l = L(); if (!l) return null; for (const r of l.ramais) { const i = r.maquinas.findIndex(m => m.id === id); if (i >= 0) return { m: r.maquinas[i], r, i }; } return null; }
const eqDe = m => porNum.get(key(m.numero)) || null;
const sitDe = m => { const e = eqDe(m); return e ? (e._pior || "sem") : "nr"; };
const nomeDe = m => m.nome.trim() || (eqDe(m) ? eqDe(m).nome : "") || "Sem nome";
const numTxt = m => "Nº " + (m.numero.trim() || "—");
const lab = m => numTxt(m) + " · " + nomeDe(m);
const pode = () => !!(C && C.perfil && C.perfil.status === "aprovado");
const admin = () => !!(C && C.perfil && C.perfil.is_admin);

function normRamais(rs) {
  rs = (Array.isArray(rs) ? rs : []).map(r => ({
    id: String(r.id || uid("r")), nome: String(r.nome || "Ramal"), origem: r.origem ? String(r.origem) : null, destino: r.destino ? String(r.destino) : null,
    continua: String(r.continua || ""), maquinas: (Array.isArray(r.maquinas) ? r.maquinas : []).map(m => ({ id: String(m.id || uid("m")), numero: String(m.numero == null ? "" : m.numero), nome: String(m.nome || ""), notas: String(m.notas || "") }))
  }));
  if (!rs.length) rs.push(novoRamal("Principal"));
  const ids = new Set(rs.flatMap(r => r.maquinas.map(m => m.id)));
  rs.forEach(r => { if (r.origem && !ids.has(r.origem)) r.origem = null; if (r.destino && !ids.has(r.destino)) r.destino = null; });
  return rs;
}

/* ---------- base de dados ---------- */
async function carregar() {
  estado = "a-carregar"; pintar();
  let r = await C.sb.from("mapas").select("id,nome,local,ordem,ramais").order("ordem").order("criado_em");
  colLocal = true;
  if (r.error && (r.error.code === "42703" || /local/.test(r.error.message || ""))) { colLocal = false; r = await C.sb.from("mapas").select("id,nome,ordem,ramais").order("ordem").order("criado_em"); }
  if (r.error) {
    const m = String(r.error.message || "").toLowerCase();
    estado = (r.error.code === "42P01" || r.error.code === "PGRST205" || (m.includes("mapas") && (m.includes("does not exist") || m.includes("could not find")))) ? "tabela" : "erro";
    erroMsg = C.msgDb(r.error);
  } else {
    linhas = r.data.map(l => ({ id: l.id, nome: l.nome, local: String(l.local || ""), ordem: l.ordem || 0, ramais: normRamais(l.ramais) }));
    estado = "ok";
    const a = linhas.find(l => l.id === atual); if (a) localSel = localDe(a); else atual = "";
    await carregarLocais();
    sel = null; undo = []; redo = [];
  }
  pintar(); ajustar();
}
async function carregarLocais() { const rl = await C.sb.from("locais").select("nome"); locaisTab = rl.error ? null : rl.data.map(x => x.nome); }
function marcarMeta() { const l = L(); if (l) meta.add(l.id); marcar(); }
function marcar() {
  const l = L(); if (!l) return;
  dirty.add(l.id); guardado = "A guardar…"; mostrarGuardado();
  clearTimeout(saveT); saveT = setTimeout(gravar, 700);
}
async function gravar() {
  const quem = (C.perfil && (C.perfil.nome || C.perfil.email)) || "";
  for (const id of [...dirty]) {
    const l = linhas.find(x => x.id === id); if (!l) { dirty.delete(id); continue; }
    let r = await C.sb.from("mapas").update({ ramais: l.ramais, atualizado_em: new Date().toISOString(), atualizado_por: quem }).eq("id", id);
    if (!r.error && meta.has(id)) {
      // Nome e local da linha: só o administrador, através da função editar_linha.
      r = await C.sb.rpc("editar_linha", { p_id: id, p_nome: l.nome.trim() || "Linha", p_local: l.local.trim() });
      if (r.error && (r.error.code === "PGRST202" || r.error.code === "42883")) {
        const c = { nome: l.nome.trim() || "Linha" }; if (colLocal) c.local = l.local.trim();
        r = await C.sb.from("mapas").update(c).eq("id", id);
      }
      if (!r.error) { meta.delete(id); if (locaisTab && l.local.trim() && !locaisTab.some(x => key(x) === key(l.local))) locaisTab.push(l.local.trim()); }
    }
    if (r.error) { guardado = "Não foi guardado"; mostrarGuardado(); C.toast(C.msgDb(r.error)); return; }
    dirty.delete(id);
  }
  guardado = "Alterações guardadas"; mostrarGuardado();
}
function mostrarGuardado() { const g = $("#mp-guardado"); if (g) g.textContent = editing ? guardado : ""; }
// Locais = setores das máquinas em Equipamentos + locais já usados nos mapas (inclui os criados aqui).
const locais = extra => {
  const s = new Map(); const add = v => { v = String(v || "").trim(); if (v && !s.has(key(v))) s.set(key(v), v); };
  if (locaisTab) locaisTab.forEach(add); else { (C.equip || []).forEach(e => add(e.setor)); linhas.forEach(l => add(l.local)); }
  add(extra);
  return [...s.values()].sort((a, b) => a.localeCompare(b, "pt", { numeric: true }));
};
// Campo do local: lista dos locais existentes + "Novo local…", que mostra uma caixa para escrever.
const campoLocal = (id, atualL, vazio) => `<select id="${id}"><option value="">${vazio}</option>` +
  locais(atualL).map(x => `<option value="${esc(x)}"${key(x) === key(atualL) ? " selected" : ""}>${esc(x)}</option>`).join("") +
  (admin() ? `<option value="__novo">+ Novo local…</option>` : "") + `</select><input id="${id}-novo" type="text" maxlength="80" placeholder="Nome do novo local, ex.: P2I" autocomplete="off" hidden style="margin-top:6px">`;
const lerLocal = id => { const s = $("#" + id); if (!s) return ""; if (s.value !== "__novo") return s.value.trim(); const n = $("#" + id + "-novo").value.trim(); return locais().find(x => key(x) === key(n)) || n; };
function ligarLocal(id, aoMudar) {
  const s = $("#" + id), n = $("#" + id + "-novo"); if (!s) return;
  s.onchange = () => { n.hidden = s.value !== "__novo"; if (!n.hidden) n.focus(); else aoMudar(); };
  n.oninput = aoMudar;
}
function abrirNova() { criando = true; editing = true; sel = null; pintar(); const i = $("#mp-nnome"); if (i) i.focus(); }
function formNova(alvo) {
  const temLocais = locais().length > 0;
  alvo.innerHTML = `<div class="lab">Nova linha</div>
    <form id="mp-fnova" novalidate style="margin-top:10px">
      <div class="fld"><label for="mp-nnome">Nome da linha</label><input id="mp-nnome" type="text" maxlength="80" placeholder="Linha de testos" autocomplete="off"></div>
      <div class="fld"><label for="mp-nlocal">Local</label>${campoLocal("mp-nlocal", localSel === "__sem" ? "" : localSel, "Escolha o local")}
        <small class="muted">${temLocais ? "Os locais atribuídos às máquinas em Equipamentos (campo Setor) e os já usados nos mapas. Se não estiver na lista, escolha + Novo local…" : "Ainda não há locais. Escolha + Novo local… e escreva o nome."}</small></div>
      ${colLocal ? "" : '<p class="c-warn">Para guardar o local, o administrador tem de executar de novo o ficheiro supabase/migracao-mapa.sql no Supabase.</p>'}
      <div class="erro" id="mp-nerro" role="alert"></div>
      <div class="acoes" style="justify-content:flex-start"><button type="submit" class="btn pri" id="mp-ncriar">Criar linha</button>${linhas.length ? '<button type="button" class="btn" id="mp-ncanc">Cancelar</button>' : ""}</div>
    </form>`;
  const erro = t => { $("#mp-nerro").textContent = t; };
  $("#mp-nnome").oninput = () => erro(""); ligarLocal("mp-nlocal", () => erro(""));
  if (!temLocais) { $("#mp-nlocal").value = "__novo"; $("#mp-nlocal-novo").hidden = false; }
  const c = $("#mp-ncanc"); if (c) c.onclick = () => { criando = false; pintar(); };
  $("#mp-fnova").onsubmit = async e => {
    e.preventDefault();
    const nome = $("#mp-nnome").value.trim(), local = lerLocal("mp-nlocal"), novo = $("#mp-nlocal").value === "__novo";
    if (!nome) { erro("Escreva o nome da linha."); $("#mp-nnome").focus(); return; }
    if (!local) { erro(novo ? "Escreva o nome do novo local." : "Escolha o local da linha."); (novo ? $("#mp-nlocal-novo") : $("#mp-nlocal")).focus(); return; }
    if (linhas.some(l => key(l.nome) === key(nome) && key(l.local) === key(local))) { erro("Já existe uma linha com esse nome neste local."); return; }
    const b = $("#mp-ncriar"); b.disabled = true;
    const ordem = linhas.reduce((s, l) => Math.max(s, l.ordem), 0) + 1, campos = { nome, ordem, ramais: [novoRamal("Principal")] };
    if (colLocal) campos.local = local;
    const r = await C.sb.from("mapas").insert(campos).select(colLocal ? "id,nome,local,ordem,ramais" : "id,nome,ordem,ramais").single();
    b.disabled = false;
    if (r.error) { erro(C.msgDb(r.error)); return; }
    linhas.push({ id: r.data.id, nome: r.data.nome, local: String(r.data.local || (colLocal ? "" : local)), ordem: r.data.ordem, ramais: normRamais(r.data.ramais) });
    await carregarLocais();
    atual = r.data.id; localSel = localDe(linhas[linhas.length - 1]); lsSet("pm-mapa-linha", atual); lsSet("pm-mapa-local", localSel); criando = false; sel = null; editing = true; undo = []; redo = [];
    C.toast("Linha criada. Acrescente as máquinas."); pintar(); ajustar();
  };
}
async function apagarLinha() {
  const l = L(); if (!l) return;
  const r = await C.sb.from("mapas").delete().eq("id", l.id);
  if (r.error) { C.toast(C.msgDb(r.error)); return; }
  dirty.delete(l.id); linhas = linhas.filter(x => x.id !== l.id); atual = ""; lsSet("pm-mapa-linha", ""); sel = null; undo = []; redo = [];
  C.toast("Linha apagada"); pintar(); ajustar();
}

/* ---------- desfazer ---------- */
function snap() { const l = L(); undo.push({ id: l.id, s: JSON.stringify({ nome: l.nome, local: l.local, ramais: l.ramais }) }); if (undo.length > 80) undo.shift(); redo = []; }
function aplicar(de, para) {
  if (!de.length) { C.toast(de === undo ? "Nada para desfazer" : "Nada para refazer"); return; }
  const u = de.pop(), l = linhas.find(x => x.id === u.id); if (!l) return;
  para.push({ id: l.id, s: JSON.stringify({ nome: l.nome, local: l.local, ramais: l.ramais }) });
  const d = JSON.parse(u.s); if ((d.nome !== l.nome || (d.local || "") !== l.local) && admin()) meta.add(l.id);
  l.nome = d.nome; l.local = d.local || ""; l.ramais = d.ramais; atual = l.id;
  if (sel && ((sel.t === "m" && !F(sel.id)) || (sel.t === "r" && !R(sel.id)))) sel = null;
  marcar(); pintar();
}
function commit() { marcar(); pintar(); }

/* ---------- ligações e disposição ---------- */
function edges() {
  const E = []; for (const r of L().ramais) { const ms = r.maquinas;
    if (r.origem && ms[0]) E.push([r.origem, ms[0].id]);
    for (let i = 0; i + 1 < ms.length; i++) E.push([ms[i].id, ms[i + 1].id]);
    if (r.destino && ms.length) E.push([ms[ms.length - 1].id, r.destino]); }
  return E;
}
function cadeia(id) {
  const E = edges(), up = new Set([id]), dn = new Set([id]); let ch = true;
  while (ch) { ch = false; for (const [a, b] of E) { if (dn.has(a) && !dn.has(b)) { dn.add(b); ch = true; } if (up.has(b) && !up.has(a)) { up.add(a); ch = true; } } }
  return { up, dn };
}
function dispor(l) {
  const row = {}, rcol = {};
  for (let it = 0; it < 80; it++) { let ch = false;
    for (const r of l.ramais) { let prev = null;
      r.maquinas.forEach((m, i) => {
        let v = i === 0 ? (r.origem && row[r.origem] != null ? row[r.origem] : 0) : row[prev] + 1;
        for (const b of l.ramais) if (b.destino === m.id && b.maquinas.length) { const k = b.maquinas[b.maquinas.length - 1].id; if (row[k] != null) v = Math.max(v, row[k] + (editing ? 2 : 1)); }
        if (row[m.id] !== v) { row[m.id] = v; ch = true; } prev = m.id; });
    }
    if (!ch) break; }
  const ocup = []; let maxC = 0;
  l.ramais.forEach((r, ri) => {
    const rs = r.maquinas.map(m => row[m.id]), o = r.origem && row[r.origem] != null ? row[r.origem] : null;
    const s = o != null ? o : (rs.length ? Math.min(...rs) : 0);
    let e = (rs.length ? Math.max(...rs) : s) + (editing ? 1 : 0) + (r.continua ? 2 : 1);
    if (r.destino && row[r.destino] != null) e = Math.max(e, row[r.destino]);
    const fo = r.origem && F(r.origem);
    let c = ri === 0 ? 0 : (fo ? (rcol[fo.r.id] || 0) + 1 : maxC + 1);
    while (ocup.some(p => p.c === c && !(e < p.s || s > p.e))) c++;
    rcol[r.id] = c; ocup.push({ c, s, e }); maxC = Math.max(maxC, c);
  });
  return { row, rcol };
}
function medir(s, mono) { const t = $(mono ? "#mp-meas2" : "#mp-meas"); t.textContent = s; let w = 0; try { w = t.getComputedTextLength(); } catch (e) {} return w || s.length * (mono ? 7 : 6.6); }
function caixa(m) {
  const sit = sitDe(m), n = numTxt(m), suf = sit === "atrasada" || sit === "vencer" ? " · " + SIT[sit].t : "";
  const nw = medir(n, true) + 14; return { n, suf, sit, nw, w: nw + medir(nomeDe(m) + suf) + 22 };
}

/* ---------- desenho ---------- */
function desenhar() {
  const l = L(), world = $("#mp-world"); if (!l || !world) return;
  const { row, rcol } = dispor(l);
  const P = id => { const f = F(id); return { x: X0 + rcol[f.r.id] * COLW, y: Y0 + row[id] * ROW }; };
  let c = null, hl = null;
  if (sel && sel.t === "m" && F(sel.id)) { c = cadeia(sel.id); hl = new Set([...c.up, ...c.dn]); }
  const on = (a, b) => c && ((c.dn.has(a) && c.dn.has(b)) || (c.up.has(a) && c.up.has(b)));
  const ec = (a, b) => on(a, b) ? "on" : (hl ? "dim" : "");
  let segs = "", conns = "", stns = "", extra = ""; const bx = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
  const cresce = (x, y, w) => { bx.x0 = Math.min(bx.x0, x); bx.y0 = Math.min(bx.y0, y); bx.x1 = Math.max(bx.x1, x + (w || 0)); bx.y1 = Math.max(bx.y1, y); };
  for (const r of l.ramais) {
    const x = X0 + rcol[r.id] * COLW, ms = r.maquinas, ys = ms.map(m => Y0 + row[m.id] * ROW);
    const oP = r.origem ? P(r.origem) : null;
    const y0 = ys.length ? ys[0] : (oP ? oP.y : Y0), yFim = ys.length ? ys[ys.length - 1] : y0;
    for (let i = 0; i + 1 < ms.length; i++) segs += `<line class="mp-seg ${ec(ms[i].id, ms[i + 1].id)}" x1="${x}" y1="${ys[i]}" x2="${x}" y2="${ys[i + 1]}"/>`;
    if (oP) {
      const x1 = oP.x + 18 + caixa(F(r.origem).m).w + 8, cl = ms[0] ? ec(r.origem, ms[0].id) : (hl ? "dim" : "");
      conns += `<path class="mp-conn ${cl}" d="${y0 === oP.y ? `M${x1} ${oP.y} H${x - 11}` : `M${x1} ${oP.y} H${x} V${y0 - 11}`}" marker-end="url(#mp-ah)"/>`;
    }
    if (r.destino && ms.length) {
      const dP = P(r.destino), xe = dP.x + 18 + caixa(F(r.destino).m).w + 10;
      conns += `<path class="mp-conn ${ec(ms[ms.length - 1].id, r.destino)}" d="M${x} ${yFim + 9} V${dP.y} H${xe}" marker-end="url(#mp-ah)"/>`;
    }
    let yNext = yFim + ROW;
    if (editing) {
      const ya = ms.length ? yNext : y0;
      extra += `<g class="mp-add" data-add="${esc(r.id)}"><rect class="mp-hit" x="${x - 14}" y="${ya - ROW / 2}" width="200" height="${ROW}"/><circle cx="${x}" cy="${ya}" r="7"/><rect class="mp-abox" x="${x + 18}" y="${ya - 14}" width="150" height="28" rx="6"/><text x="${x + 93}" y="${ya}" text-anchor="middle" dominant-baseline="central">+ Adicionar máquina</text></g>`;
      if (ms.length && !r.destino) segs += `<line class="mp-tail" x1="${x}" y1="${yFim + 9}" x2="${x}" y2="${ya - 9}" stroke-dasharray="3 3"/>`;
      cresce(x, ya, 190); yNext = ya + ROW;
      extra += `<text class="mp-rn ${sel && sel.t === "r" && sel.id === r.id ? "on" : ""}" data-ramal="${esc(r.id)}" x="${x - 8}" y="${y0 - 26}">✎ Ramal ${esc(cut(r.nome || "", 28))}</text>`;
      cresce(x, y0 - 40);
    }
    if (ms.length && !r.destino) {
      const yt = editing ? yNext - ROW + 12 : yFim + 30;
      if (!editing) segs += `<line class="mp-tail ${hl ? "dim" : ""}" x1="${x}" y1="${yFim + 9}" x2="${x}" y2="${yt}" marker-end="url(#mp-ah)"/>`;
      if (r.continua) {
        const alvo = linhas.find(k => key(k.nome) === key(r.continua) && k.id !== l.id);
        extra += `<g class="mp-cont ${alvo ? "go" : ""}" ${alvo ? `data-goto="${esc(alvo.id)}"` : ""}><text x="${x - 8}" y="${yt + 20}">Continua em ${esc(r.continua)}</text></g>`;
        cresce(x, yt + 26, 170);
      } else cresce(x, yt);
    }
    ms.forEach((m, i) => {
      const y = ys[i], k = caixa(m), b0 = x + 18;
      const cls = ["s-" + k.sit, sel && sel.t === "m" && sel.id === m.id ? "sel" : "", found.has(m.id) ? "found" : "", hl && !hl.has(m.id) ? "dim" : ""].join(" ");
      stns += `<g class="mp-stn ${cls}" data-node="${esc(m.id)}"><title>${esc(lab(m))} · ${SIT[k.sit].t}</title>
        <rect class="mp-hit" x="${x - 12}" y="${y - ROW / 2 + 2}" width="${k.w + 32}" height="${ROW - 4}"/>
        <line class="mp-tick" x1="${x + 8}" y1="${y}" x2="${b0}" y2="${y}"/>
        <rect class="mp-box" x="${b0}" y="${y - 14}" width="${k.w}" height="28" rx="6"/>
        <rect class="mp-badge" x="${b0 + 4}" y="${y - 10}" width="${k.nw}" height="20" rx="4"/>
        <text class="mp-bt" x="${b0 + 4 + k.nw / 2}" y="${y}" text-anchor="middle" dominant-baseline="central">${esc(k.n)}</text>
        <circle class="mp-dot" cx="${x}" cy="${y}" r="7" style="fill:${SIT[k.sit].c}"/>
        <text class="mp-lb" x="${b0 + k.nw + 11}" y="${y}" dominant-baseline="central">${esc(nomeDe(m))}${k.suf ? `<tspan class="mp-suf">${esc(k.suf)}</tspan>` : ""}</text></g>`;
      cresce(x - 14, y - ROW / 2, k.w + 40); cresce(x, y + ROW / 2);
    });
    if (!ms.length) cresce(x, y0);
  }
  world.innerHTML = segs + conns + extra + stns;
  box = bx.x1 > bx.x0 ? bx : null;
  if (box) $("#mp-stage").style.height = Math.max(380, Math.round((box.y1 - box.y0) * view.k + 70)) + "px";
}
function aplicarVista() { const w = $("#mp-world"); if (w) w.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`); }
function ajustar() {
  const st = $("#mp-stage"); if (!st || !box) { view = { x: 20, y: 0, k: 1 }; aplicarVista(); return; }
  const W = st.clientWidth || 800, bw = box.x1 - box.x0;
  const k = Math.max(.6, Math.min(1, (W - 30) / bw));
  view = { k, x: Math.max(14, (W - bw * k) / 2) - box.x0 * k, y: 28 - box.y0 * k };
  desenhar(); aplicarVista();
}
function centrar(id) {
  const el = $(`#mp-world [data-node="${CSS.escape(id)}"] .mp-dot`), st = $("#mp-stage"); if (!el || !st) return;
  const y = +el.getAttribute("cy") * view.k + view.y, top = st.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({ top: Math.max(0, top + y - window.innerHeight / 2), behavior: "smooth" });
}

/* ---------- painel lateral ---------- */
const pill = s => `<span class="pill ${SIT[s].p}">${SIT[s].t}</span>`;
const ir = id => { const f = F(id); return f ? `<li><button class="link" data-mp-go="${esc(id)}">${esc(lab(f.m))}</button></li>` : ""; };
function painel() {
  const p = $("#mp-panel"); if (!p) return;
  if (p.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (criando) return formNova(p);
  const l = L(); if (!l) { p.innerHTML = ""; return; }
  if (sel && sel.t === "m" && F(sel.id)) return editing ? pEditar(p, F(sel.id)) : pVer(p, F(sel.id));
  if (sel && sel.t === "r" && R(sel.id) && editing) return pRamal(p, R(sel.id));
  const ms = l.ramais.flatMap(r => r.maquinas), n = ms.length, cont = {};
  ms.forEach(m => { const s = sitDe(m); cont[s] = (cont[s] || 0) + 1; });
  p.innerHTML = (editing && admin() ? `<div class="fld"><label for="mp-lnome">Nome da linha</label><input id="mp-lnome" type="text" maxlength="80" value="${esc(l.nome)}"></div>
      <div class="fld"><label for="mp-llocal">Local</label>${campoLocal("mp-llocal", l.local, "Sem local")}</div>`
      : `<div class="lab">Resumo da linha</div><h2 class="mp-h">${esc(l.nome)}</h2>${l.local ? `<p>Local: <b>${esc(l.local)}</b></p>` : ""}`) +
    `<p class="muted">${n} ${n === 1 ? "máquina" : "máquinas"} · ${l.ramais.length} ${l.ramais.length === 1 ? "ramal" : "ramais"}</p>` +
    Object.keys(SIT).map(k => `<div class="mp-bar"><span><i class="mp-sw s-${k}"></i>${SIT[k].t}</span><span class="mp-track"><b style="width:${n ? (cont[k] || 0) / n * 100 : 0}%;background:${k === "nr" ? "var(--line)" : SIT[k].c}"></b></span><em>${cont[k] || 0}</em></div>`).join("") +
    `<p class="mp-dica">${editing ? "Clique numa máquina para mudar o número, o nome ou a posição, inserir outra abaixo ou criar um ramal a partir dela. Clique em ✎ Ramal para escolher onde o ramal volta a juntar-se e em que linha continua. As alterações ficam guardadas sozinhas." :
      "A cor de cada ponto é a situação de manutenção do equipamento com esse número. Clique numa máquina para ver a manutenção, de onde recebe e o que fica afetado se parar."}</p>` +
    (editing && admin() ? `<div class="acoes" style="justify-content:flex-start"><button class="btn sm danger" id="mp-apl">Apagar esta linha</button></div>` : "");
  const i = $("#mp-lnome");
  if (i) { i.onfocus = () => { pend = { id: l.id, s: JSON.stringify({ nome: l.nome, local: l.local, ramais: l.ramais }) }; };
    i.oninput = () => { if (pend) { undo.push(pend); redo = []; pend = null; } l.nome = i.value; marcarMeta(); opcoes(); }; }
  ligarLocal("mp-llocal", () => {
    if (!colLocal) C.toast("Para guardar o local, execute de novo supabase/migracao-mapa.sql no Supabase.");
    if (pend) { undo.push(pend); redo = []; pend = null; } l.local = lerLocal("mp-llocal"); marcarMeta(); opcoes(); });
  ["#mp-llocal", "#mp-llocal-novo"].forEach(q => { const el = $(q); if (el) el.onfocus = () => { pend = { id: l.id, s: JSON.stringify({ nome: l.nome, local: l.local, ramais: l.ramais }) }; }; });
  const a = $("#mp-apl"); if (a) a.onclick = () => armar(a, "Clique de novo para apagar", apagarLinha);
}
function pVer(p, f) {
  const { m, r } = f, e = eqDe(m), s = sitDe(m), E = edges(), afet = cadeia(m.id).dn.size - 1;
  const ent = E.filter(x => x[1] === m.id).map(x => x[0]), sai = E.filter(x => x[0] === m.id).map(x => x[1]);
  const prox = e && e._prox ? `<p>Próxima manutenção: <b>${esc(C.br(e._prox.due))}</b> <span class="c-${SIT[e._prox.st].p}">(${esc(C.rel(e._prox.delta))})</span></p>` : "";
  p.innerHTML = `<div class="lab">Máquina · ramal ${esc(r.nome)}</div><h2 class="mp-h">${esc(lab(m))}</h2>${pill(s)}` +
    (e ? `<p class="muted" style="margin-top:8px">Equipamento: ${esc(e.nome)}${e.setor ? " · " + esc(e.setor) : ""}</p>${prox}<div class="acoes" style="justify-content:flex-start;margin-top:8px"><button class="btn sm pri" data-act="abrir-eq" data-id="${esc(e.id)}">Abrir equipamento</button></div>`
       : `<p class="muted" style="margin-top:8px">O nº ${esc(m.numero || "—")} não está registado em Equipamentos, por isso não há manutenção associada.</p>`) +
    (m.notas ? `<p>${esc(m.notas)}</p>` : "") +
    `<h3>Recebe de</h3>${ent.length ? `<ul class="mp-lst">${ent.map(ir).join("")}</ul>` : '<p class="muted">Início da linha</p>'}` +
    `<h3>Envia para</h3>${sai.length ? `<ul class="mp-lst">${sai.map(ir).join("")}</ul>` : `<p class="muted">${r.continua ? "Continua em " + esc(r.continua) : "Fim da linha"}</p>`}` +
    `<p class="mp-dica">${afet ? `Se esta máquina parar, ${afet === 1 ? "1 máquina a seguir fica afetada" : afet + " máquinas a seguir ficam afetadas"}. Estão destacadas no mapa.` : "Nenhuma máquina depende desta mais à frente."}</p>`;
}
function pEditar(p, f) {
  const { m, r, i } = f, l = L(), filhos = l.ramais.filter(x => x.origem === m.id);
  p.innerHTML = `<div class="lab">A editar máquina · ramal ${esc(r.nome)}</div>
    <div class="fld" style="margin-top:10px"><label for="mp-num">Número</label><input id="mp-num" type="text" maxlength="60" list="mp-dl-eq" value="${esc(m.numero)}" placeholder="188" autocomplete="off"><small class="muted" id="mp-num-i"></small></div>
    <div class="fld"><label for="mp-nome">Nome no mapa</label><input id="mp-nome" type="text" maxlength="80" value="${esc(m.nome)}" placeholder="Transp. tela"><small class="muted">Vazio usa o nome registado em Equipamentos.</small></div>
    <div class="fld"><label for="mp-notas">Notas</label><input id="mp-notas" type="text" maxlength="300" value="${esc(m.notas)}"></div>
    <div class="mp-2"><button class="btn sm" id="mp-up">↑ Subir</button><button class="btn sm" id="mp-dn">↓ Descer</button></div>
    <div class="mp-st"><button class="btn sm" id="mp-ins">+ Inserir máquina abaixo</button><button class="btn sm" id="mp-ram">Criar ramal a partir desta máquina</button>
    <button class="btn sm" id="mp-er">Editar ramal ${esc(cut(r.nome, 24))}</button><button class="btn sm danger" id="mp-del">Apagar máquina</button></div>
    ${filhos.length ? `<p class="mp-dica">Desta máquina sai o ramal ${filhos.map(x => esc(x.nome)).join(", ")}. Se a apagar, o ramal passa a sair da máquina anterior.</p>` : ""}`;
  const info = () => {
    const e = eqDe(m), dup = m.numero.trim() && l.ramais.some(x => x.maquinas.some(y => y.id !== m.id && key(y.numero) === key(m.numero)));
    $("#mp-num-i").innerHTML = !m.numero.trim() ? "Sem número" : e ? `Registado: ${esc(e.nome)} · ${pill(e._pior || "sem")}` : "Não está registado em Equipamentos";
    if (dup) $("#mp-num-i").innerHTML += ` <span class="c-warn">· já existe noutra máquina deste mapa</span>`;
    $("#mp-nome").placeholder = e ? e.nome : "Transp. tela";
  };
  const liga = (id, k) => { const el = $(id); el.onfocus = () => { pend = { id: l.id, s: JSON.stringify({ nome: l.nome, local: l.local, ramais: l.ramais }) }; };
    el.oninput = () => { if (pend) { undo.push(pend); redo = []; pend = null; } m[k] = el.value; marcar(); desenhar(); info(); }; };
  liga("#mp-num", "numero"); liga("#mp-nome", "nome"); liga("#mp-notas", "notas"); info();
  $("#mp-up").onclick = () => mover(m.id, -1); $("#mp-dn").onclick = () => mover(m.id, 1);
  $("#mp-ins").onclick = () => adicionar(r.id, i + 1);
  $("#mp-ram").onclick = () => { snap(); const nr = novoRamal("do nº " + (m.numero || nomeDe(m)), m.id), x = novaMaq(); nr.maquinas.push(x); l.ramais.push(nr); sel = { t: "m", id: x.id }; commit(); focarNum(); C.toast("Ramal criado. Preencha a primeira máquina."); };
  $("#mp-er").onclick = () => escolher({ t: "r", id: r.id });
  const d = $("#mp-del"); d.onclick = () => armar(d, "Clique de novo para apagar", () => apagarMaq(m.id));
}
function pRamal(p, r) {
  const l = L(), principal = l.ramais[0] === r, prop = new Set(r.maquinas.map(m => m.id));
  const outras = l.ramais.flatMap(x => x.maquinas.filter(m => !prop.has(m.id)));
  p.innerHTML = `<div class="lab">A editar ramal</div>
    <div class="fld" style="margin-top:10px"><label for="mp-rnome">Nome do ramal</label><input id="mp-rnome" type="text" maxlength="40" value="${esc(r.nome)}"></div>
    ${r.origem && F(r.origem) ? `<p class="muted">Sai de ${esc(lab(F(r.origem).m))}</p>` : ""}
    <div class="fld"><label for="mp-rdest">No fim, volta a juntar-se em</label><select id="mp-rdest"><option value="">Não volta (termina aqui)</option>${outras.map(m => `<option value="${esc(m.id)}"${m.id === r.destino ? " selected" : ""}>${esc(lab(m))}</option>`).join("")}</select></div>
    <div class="fld"><label for="mp-rcont">Continua noutra linha</label><input id="mp-rcont" type="text" list="mp-dl-l" maxlength="40" value="${esc(r.continua)}" placeholder="PG2"></div>
    <datalist id="mp-dl-l">${linhas.filter(k => k.id !== l.id).map(k => `<option value="${esc(k.nome)}">`).join("")}</datalist>
    <div class="mp-st"><button class="btn sm" id="mp-radd">+ Adicionar máquina no fim</button>${principal ? "" : '<button class="btn sm danger" id="mp-rdel">Apagar ramal</button>'}<button class="btn sm" id="mp-rok">Concluído</button></div>`;
  const liga = (id, fn) => { const el = $(id); el.onfocus = () => { pend = { id: l.id, s: JSON.stringify({ nome: l.nome, local: l.local, ramais: l.ramais }) }; };
    el.oninput = () => { if (pend) { undo.push(pend); redo = []; pend = null; } fn(el.value); marcar(); desenhar(); }; };
  liga("#mp-rnome", v => { r.nome = v; }); liga("#mp-rcont", v => { r.continua = v; }); liga("#mp-rdest", v => { r.destino = v || null; });
  $("#mp-radd").onclick = () => adicionar(r.id); $("#mp-rok").onclick = () => escolher(null);
  const d = $("#mp-rdel"); if (d) d.onclick = () => armar(d, "Clique de novo para apagar", () => apagarRamal(r.id));
}

/* ---------- ações ---------- */
function armar(btn, txt, fn) {
  if (btn.dataset.armado) { fn(); return; }
  btn.dataset.armado = "1"; const antes = btn.textContent; btn.textContent = txt;
  setTimeout(() => { if (document.contains(btn)) { delete btn.dataset.armado; btn.textContent = antes; } }, 4000);
}
function escolher(s) { criando = false; const ae = document.activeElement, pn = $("#mp-panel"); if (ae && pn && pn.contains(ae) && ae.blur) ae.blur(); sel = s; desenhar(); aplicarVista(); painel(); }
function focarNum() { const f = $("#mp-num"); if (f) { f.focus(); f.select(); } }
function adicionar(rid, at) {
  const l = L(); if (!l) return; const r = R(rid) || l.ramais[0]; snap(); const m = novaMaq();
  r.maquinas.splice(at == null ? r.maquinas.length : at, 0, m); sel = { t: "m", id: m.id }; commit(); centrar(m.id); focarNum();
}
function mover(id, dir) { const { r, i } = F(id), j = i + dir; if (j < 0 || j >= r.maquinas.length) { C.toast(dir < 0 ? "Já é a primeira do ramal" : "Já é a última do ramal"); return; }
  snap(); [r.maquinas[i], r.maquinas[j]] = [r.maquinas[j], r.maquinas[i]]; commit(); }
function apagarMaq(id) {
  const l = L(), f = F(id); if (!f) return; snap();
  const viz = f.r.maquinas[f.i - 1] || f.r.maquinas[f.i + 1] || null; f.r.maquinas.splice(f.i, 1);
  const fora = new Set(); l.ramais.forEach(x => { if (x.origem === id) { if (viz) x.origem = viz.id; else fora.add(x.id); } });
  removerRamais(fora, new Set([id])); sel = null; commit(); C.toast("Máquina apagada");
}
function removerRamais(fora, maqs) {
  const l = L(); let ch = true;
  while (ch) { ch = false; for (const x of l.ramais) { if (fora.has(x.id)) continue; const o = x.origem && F(x.origem); if (o && fora.has(o.r.id)) { fora.add(x.id); ch = true; } } }
  l.ramais.filter(x => fora.has(x.id)).forEach(x => x.maquinas.forEach(m => maqs.add(m.id)));
  l.ramais = l.ramais.filter(x => !fora.has(x.id)); l.ramais.forEach(x => { if (maqs.has(x.destino)) x.destino = null; });
}
function apagarRamal(rid) { snap(); removerRamais(new Set([rid]), new Set()); sel = null; commit(); C.toast("Ramal apagado"); }

/* ---------- ecrã ---------- */
function construir() {
  const v = $("#v-mapa"); if (!v || construido) return; construido = true;
  v.innerHTML = `<div class="tools">
      <select id="mp-local" aria-label="Local"></select>
      <select id="mp-linha" aria-label="Linha"></select>
      <div class="grow"><input id="mp-q" type="search" placeholder="Procurar nº ou nome no mapa" aria-label="Procurar máquina no mapa" autocomplete="off"></div>
      <div class="tools-r"><button class="btn mp-so-ed" id="mp-nova">+ Nova linha</button><button class="btn pri" id="mp-modo">Editar mapa</button></div>
    </div>
    <div class="tools mp-so-ed"><button class="btn sm pri" id="mp-add">+ Máquina</button><button class="btn sm" id="mp-undo" title="Ctrl+Z">Desfazer</button><button class="btn sm" id="mp-redo" title="Ctrl+Y">Refazer</button><span class="infol" id="mp-guardado" style="margin:0 0 0 auto"></span></div>
    <div id="mp-msg"></div>
    <div class="mp-grid" id="mp-grid">
      <div class="mp-stage" id="mp-stage">
        <svg id="mp-svg" aria-label="Mapa da linha"><defs><marker id="mp-ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10z" style="fill:var(--brand)"/></marker></defs>
          <text id="mp-meas" class="mp-lb" x="-9999" y="-9999" visibility="hidden"></text><text id="mp-meas2" class="mp-bt" x="-9999" y="-9999" visibility="hidden"></text><g id="mp-world"></g></svg>
        <div class="mp-leg">${Object.keys(SIT).map(k => `<span><i class="mp-sw s-${k}"></i>${SIT[k].t}</span>`).join("")}</div>
        <div class="mp-zoom"><button class="btn sm" id="mp-zo" aria-label="Afastar">−</button><button class="btn sm" id="mp-zi" aria-label="Aproximar">+</button><button class="btn sm" id="mp-zf">Ajustar</button></div>
      </div>
      <aside class="panel mp-panel" id="mp-panel" aria-live="polite"></aside>
    </div>
    <datalist id="mp-dl-eq"></datalist>`;
  const svg = $("#mp-svg");
  svg.addEventListener("pointerdown", e => { if (e.button !== 0) return; drag = { t: e.target, cx: e.clientX, cy: e.clientY, vx: view.x, vy: view.y, moved: false }; try { svg.setPointerCapture(e.pointerId); } catch (x) {} });
  svg.addEventListener("pointermove", e => { if (!drag) return; const dx = e.clientX - drag.cx, dy = e.clientY - drag.cy;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 5) return; drag.moved = true; view.x = drag.vx + dx; view.y = drag.vy + dy; aplicarVista(); });
  svg.addEventListener("pointerup", () => {
    if (!drag) return; const d = drag; drag = null; if (d.moved) return;
    const t = d.t, n = t.closest("[data-node]"), a = t.closest("[data-add]"), rm = t.closest("[data-ramal]"), g = t.closest("[data-goto]");
    if (n) escolher({ t: "m", id: n.dataset.node });
    else if (a && editing) adicionar(a.dataset.add);
    else if (rm && editing) escolher({ t: "r", id: rm.dataset.ramal });
    else if (g) irLinha(g.dataset.goto);
    else if (sel) escolher(null);
  });
  svg.addEventListener("pointercancel", () => { drag = null; });
  svg.addEventListener("wheel", e => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * .01), e); }, { passive: false });
  $("#mp-zi").onclick = () => zoom(1.2); $("#mp-zo").onclick = () => zoom(1 / 1.2); $("#mp-zf").onclick = ajustar;
  $("#mp-local").onchange = e => escolherLocal(e.target.value);
  $("#mp-linha").onchange = e => { if (e.target.value) irLinha(e.target.value); else escolherLocal(localSel); };
  $("#mp-modo").onclick = () => { editing = !editing; criando = false; if (!editing && sel && sel.t === "r") sel = null; pintar(); };
  $("#mp-nova").onclick = abrirNova;
  $("#mp-add").onclick = () => { if (sel && sel.t === "m" && F(sel.id)) { const f = F(sel.id); adicionar(f.r.id, f.i + 1); } else if (sel && sel.t === "r" && R(sel.id)) adicionar(sel.id); else if (L()) adicionar(L().ramais[0].id); };
  $("#mp-undo").onclick = () => aplicar(undo, redo); $("#mp-redo").onclick = () => aplicar(redo, undo);
  $("#mp-q").oninput = e => { const q = key(e.target.value); found = new Set(q && L() ? L().ramais.flatMap(r => r.maquinas).filter(m => key(lab(m)).includes(q)).map(m => m.id) : []); desenhar(); };
  $("#mp-q").onkeydown = e => { if (e.key === "Enter" && found.size) { const id = [...found][0]; escolher({ t: "m", id }); centrar(id); } };
  $("#mp-panel").addEventListener("click", e => { const b = e.target.closest("[data-mp-go]"); if (b) { escolher({ t: "m", id: b.dataset.mpGo }); centrar(b.dataset.mpGo); } });
  $("#mp-msg").addEventListener("click", e => {
    if (e.target.closest("#mp-retry")) carregar();
    if (e.target.closest("#mp-primeira")) abrirNova();
    const lo = e.target.closest("[data-mp-local]"); if (lo) escolherLocal(lo.dataset.mpLocal);
    const li = e.target.closest("[data-mp-linha]"); if (li) irLinha(li.dataset.mpLinha);
  });
  document.addEventListener("keydown", e => {
    if ($("#v-mapa").hidden || !$("#modal").hidden || !editing) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || ""), k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z" && !typing) { e.preventDefault(); e.shiftKey ? aplicar(redo, undo) : aplicar(undo, redo); }
    else if ((e.ctrlKey || e.metaKey) && k === "y" && !typing) { e.preventDefault(); aplicar(redo, undo); }
    else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && sel && sel.t === "m") { e.preventDefault(); mover(sel.id, e.key === "ArrowUp" ? -1 : 1); }
    else if (e.key === "Escape" && !typing && sel) escolher(null);
  });
  window.addEventListener("beforeunload", e => { if (dirty.size) { e.preventDefault(); e.returnValue = ""; } });
  window.addEventListener("resize", () => { if (!$("#v-mapa").hidden) ajustar(); });
}
function zoom(f, e) {
  const st = $("#mp-stage").getBoundingClientRect(), sx = e ? e.clientX - st.left : st.width / 2, sy = e ? e.clientY - st.top : 60;
  const k = Math.min(2, Math.max(.4, view.k * f)); f = k / view.k;
  view.x = sx - (sx - view.x) * f; view.y = sy - (sy - view.y) * f; view.k = k; desenhar(); aplicarVista();
}
function irLinha(id) {
  const l = linhas.find(x => x.id === id); if (!l) return;
  criando = false; atual = id; localSel = localDe(l); lsSet("pm-mapa-linha", id); lsSet("pm-mapa-local", localSel);
  sel = null; found.clear(); const q = $("#mp-q"); if (q) q.value = ""; pintar(); ajustar();
}
// Escolher o local fecha o mapa aberto e mostra as linhas desse local para escolher uma.
function escolherLocal(v) {
  localSel = v || ""; atual = ""; lsSet("pm-mapa-local", localSel); lsSet("pm-mapa-linha", "");
  sel = null; editing = false; criando = false; found.clear(); const q = $("#mp-q"); if (q) q.value = ""; pintar();
}
const locaisDoMapa = () => { const s = locais(); return s; };
function opcoes() {
  const sl = $("#mp-local"), sn = $("#mp-linha"); if (!sl) return;
  if (L()) localSel = localDe(L());
  const sem = linhas.some(l => !l.local.trim());
  sl.innerHTML = `<option value="">Escolha o local</option>` + locaisDoMapa().map(x => `<option value="${esc(x)}"${key(x) === key(localSel) ? " selected" : ""}>${esc(x)}</option>`).join("") +
    (sem ? `<option value="__sem"${localSel === "__sem" ? " selected" : ""}>Sem local</option>` : "");
  const ls = linhas.filter(l => doLocal(l, localSel));
  sn.innerHTML = `<option value="">${ls.length ? "Escolha a linha" : "Sem linhas neste local"}</option>` + ls.map(l => `<option value="${esc(l.id)}"${l.id === atual ? " selected" : ""}>${esc(l.nome || "Linha")}</option>`).join("");
  sn.hidden = !localSel;
}
function escolhaHtml() {
  const nL = n => n + (n === 1 ? " linha" : " linhas"), nM = n => n + (n === 1 ? " máquina" : " máquinas");
  if (!localSel) {
    const ls = locaisDoMapa(), sem = linhas.filter(l => !l.local.trim()).length;
    if (!ls.length && !sem) return `<div class="estado"><h2>Ainda não há locais nem linhas</h2><p>${admin() ? "Crie a primeira linha e o seu local." : "Peça ao administrador para criar os locais e as linhas."}</p>${admin() ? '<div class="acoes"><button class="btn pri" id="mp-primeira">Criar linha</button></div>' : ""}</div>`;
    return `<div class="lab mp-escolha-t">1. Escolha o local</div><div class="mp-escolha">` +
      ls.map(x => { const n = linhas.filter(l => doLocal(l, x)).length; return `<button class="mp-op" data-mp-local="${esc(x)}"><b>${esc(x)}</b><small>${nL(n)}</small></button>`; }).join("") +
      (sem ? `<button class="mp-op" data-mp-local="__sem"><b>Sem local</b><small>${nL(sem)}</small></button>` : "") + `</div>`;
  }
  const ls = linhas.filter(l => doLocal(l, localSel)), nomeLocal = localSel === "__sem" ? "Sem local" : localSel;
  const topo = `<div class="lab mp-escolha-t">2. Escolha a linha · local ${esc(nomeLocal)} <button class="link" data-mp-local="">Mudar de local</button></div>`;
  if (!ls.length) return topo + `<div class="estado"><h2>Este local ainda não tem linhas</h2><p>${admin() ? "Crie a primeira linha deste local." : "Peça ao administrador para criar as linhas deste local."}</p>${admin() ? '<div class="acoes"><button class="btn pri" id="mp-primeira">Criar linha neste local</button></div>' : ""}</div>`;
  return topo + `<div class="mp-escolha">` + ls.map(l => {
    const ms = l.ramais.flatMap(r => r.maquinas), at = ms.filter(m => sitDe(m) === "atrasada").length;
    return `<button class="mp-op" data-mp-linha="${esc(l.id)}"><b>${esc(l.nome || "Linha")}</b><small>${nM(ms.length)}${at ? ` · <span class="c-bad">${at} ${at === 1 ? "atrasada" : "atrasadas"}</span>` : ""}</small></button>`;
  }).join("") + (admin() ? `<button class="mp-op mp-op-nova" id="mp-primeira"><b>+ Nova linha</b><small>neste local</small></button>` : "") + `</div>`;
}
function pintar() {
  construir(); const v = $("#v-mapa"); if (!v) return;
  v.classList.toggle("mp-editing", editing);
  const msg = $("#mp-msg"), grid = $("#mp-grid");
  $("#mp-modo").textContent = editing ? "Concluir edição" : "Editar mapa";
  const temLinha = estado === "ok" && !!L();
  if (!temLinha && editing && !criando) editing = false;
  v.classList.toggle("mp-editing", editing && temLinha);
  $("#mp-modo").hidden = !pode() || !temLinha;
  const nv = $("#mp-nova"); nv.classList.toggle("mp-so-ed", admin()); nv.hidden = !admin();
  let aviso = "";
  if (estado === "a-carregar" || estado === "inicial") aviso = '<div class="estado"><h2>A carregar o mapa…</h2></div>';
  else if (estado === "tabela") aviso = `<div class="estado"><h2>O mapa ainda não está ativado</h2><p>${admin() ? "Falta um passo no Supabase: abra <b>SQL Editor → New query</b>, cole o conteúdo do ficheiro <b>supabase/migracao-mapa.sql</b> do repositório e clique em <b>Run</b>. Depois volte a esta aba." : "O administrador ainda tem de ativar o mapa. Tente mais tarde."}</p><div class="acoes"><button class="btn" id="mp-retry">Verificar de novo</button></div></div>`;
  else if (estado === "erro") aviso = `<div class="aviso bad" role="alert">${esc(erroMsg)} <button class="link" id="mp-retry">Tentar de novo</button></div>`;
  else if (estado === "ok" && !temLinha && !criando) aviso = escolhaHtml();
  if (estado === "ok" && !temLinha && criando) { msg.innerHTML = '<div class="panel" style="max-width:420px" id="mp-nova-box"></div>'; formNova($("#mp-nova-box")); }
  else msg.innerHTML = aviso;
  $("#mp-local").hidden = estado !== "ok"; if (estado === "ok") opcoes(); else $("#mp-linha").hidden = true;
  grid.hidden = !temLinha; $("#mp-q").parentElement.hidden = !temLinha;
  if (!temLinha) { v.classList.remove("mp-editing"); return; }
  const loc = key(L().local), eqs = (C.equip || []).slice().sort((a, b) => (key(b.setor) === loc) - (key(a.setor) === loc));
  $("#mp-dl-eq").innerHTML = eqs.map(e => `<option value="${esc(e.numero)}">${esc(e.nome)}${e.setor ? " · " + esc(e.setor) : ""}</option>`).join("");
  desenhar(); aplicarVista(); painel(); mostrarGuardado();
}
function indexar() { porNum = new Map(); (C.equip || []).forEach(e => porNum.set(key(e.numero), e)); }

window.MapaTab = {
  render(ctx) { C = ctx; indexar(); if (estado === "inicial") { construir(); carregar(); return; } pintar(); },
  locais() { return linhas.map(l => String(l.local || "").trim()).filter(Boolean); },
  abrirLinha(id) { atual = id; lsSet("pm-mapa-linha", id); const l = linhas.find(x => x.id === id); if (l) { localSel = localDe(l); lsSet("pm-mapa-local", localSel); } sel = null; criando = false; },
  entrar() { if (C && !dirty.size && !editing && estado !== "a-carregar") carregar(); }
};
})();
