/* ===== Recarga BR — SPA ===== */
const $ = (s, el=document) => el.querySelector(s);
const view = $("#view");
let TOKEN = localStorage.getItem("rbr_token") || null;
let EU = null;
let PUB = null;
let selOp = null, selProd = null;

const api = async (path, body) => {
  const opt = { headers: {} };
  if (body !== undefined) { opt.method = "POST"; opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  if (TOKEN) opt.headers["Authorization"] = "Bearer " + TOKEN;
  const r = await fetch(path, opt);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || "Erro inesperado.");
  return d;
};
const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dt = (s) => new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

let toastT;
function toast(msg, type = "") {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast fade " + type;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add("hidden"), 3800);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- header state ---------- */
function renderHeader() {
  const pill = $("#saldo-pill"), entrar = $("#btn-entrar"), sair = $("#btn-sair"), admin = $("#nav-admin");
  if (EU) {
    pill.textContent = "Saldo " + brl(EU.saldo);
    pill.classList.remove("hidden");
    entrar.classList.add("hidden"); sair.classList.remove("hidden");
    admin.classList.toggle("hidden", EU.role !== "admin");
  } else {
    pill.classList.add("hidden"); entrar.classList.remove("hidden"); sair.classList.add("hidden");
    admin.classList.add("hidden");
  }
  if (PUB) {
    const b = $("#banner");
    if (PUB.aviso) { b.textContent = "📢 " + PUB.aviso; b.classList.remove("hidden"); }
    else b.classList.add("hidden");
  }
}
$("#btn-sair").onclick = () => { TOKEN = null; EU = null; localStorage.removeItem("rbr_token"); renderHeader(); location.hash = "#/"; toast("Você saiu da conta."); };

/* ---------- views ---------- */
async function vHome() {
  document.title = "Recarga BR — Recargas com saldo";
  if (!PUB) PUB = await api("/api/publico");
  const ops = [...new Set(PUB.produtos.filter(p => p.ativo).map(p => p.operator))];
  if (!selOp || !ops.includes(selOp)) selOp = ops[0] || null;
  const prods = PUB.produtos.filter(p => p.ativo && p.operator === selOp);
  const menor = prods.length ? Math.min(...prods.map(p => Number(p.price))) : null;
  view.innerHTML = `
  <div class="fade">
    <section class="hero">
      <span class="eyebrow"><span class="dot"></span> Carteira com saldo por Pix</span>
      <h1 class="big">Recarregue em <span class="grad">um clique.</span></h1>
      <p class="sub">Adicione saldo uma vez e recarregue ${ops.join(", ") || "sua operadora"} sempre que precisar — sem gerar Pix a cada compra.</p>
      <div class="feat">
        ${EU ? `<span><b>⚡</b> Seu saldo: <b>&nbsp;${brl(EU.saldo)}</b></span>` : `<span><b>✓</b> Cadastro grátis</span>`}
        <span><b>⚡</b> Compra instantânea</span>
        <span><b>🔒</b> Saldo seguro</span>
        <span><b>🕒</b> 24h no site</span>
      </div>
      <div style="display:flex;gap:12px;margin-top:24px;flex-wrap:wrap">
        <a class="btn btn-primary" href="#/recargas" data-nav>Recarregar agora →</a>
        ${EU ? `<a class="btn btn-ghost" href="#/carteira" data-nav>Minha carteira</a>`
             : `<a class="btn btn-ghost" href="#/entrar" data-nav>Criar conta grátis</a>`}
      </div>
    </section>
    <section style="margin-top:26px">
      <div class="ops">${ops.map(o => `<button class="op ${o === selOp ? "active" : ""}" data-op="${o}">${o}</button>`).join("")}</div>
      ${prods.length ? `<div class="precos">${prods.map(p => `
        <div class="preco" data-prod="${p.id}">
          <div class="v">${brl(p.face_value)}</div>
          <div class="p">por ${brl(p.price)}</div>
          ${Number(p.price) < Number(p.face_value) ? `<span class="tag">OFERTA</span>` : ``}
        </div>`).join("")}</div>`
      : `<div class="empty">Nenhum valor disponível para ${esc(selOp || "esta operadora")} agora.</div>`}
      <div style="margin-top:18px;display:flex;gap:12px;flex-wrap:wrap">
        <input id="fone" placeholder="Número com DDD · ex: 91984130325" inputmode="numeric" style="max-width:320px">
        <button class="btn btn-primary" id="btn-comprar" ${EU && PUB.lojaAberta ? "" : "disabled"}>${PUB.lojaAberta ? "Comprar com saldo" : "Loja fechada"}</button>
        ${EU ? "" : `<a class="btn btn-ghost" href="#/entrar" data-nav>Entre para comprar</a>`}
      </div>
      <p class="sub" style="font-size:13.5px;margin-top:10px">Escolha o valor, digite o número e confirme — sai direto do seu saldo.</p>
    </section>
    <section style="margin-top:44px" class="grid g3">
      <div class="card"><h3 style="margin:0 0 6px">⚡ Um clique</h3><p style="color:var(--mut);margin:0">Com saldo na conta, escolheu, confirmou, pronto.</p></div>
      <div class="card"><h3 style="margin:0 0 6px">📊 Histórico completo</h3><p style="color:var(--mut);margin:0">Depósitos e recargas ficam salvos na sua carteira.</p></div>
      <div class="card"><h3 style="margin:0 0 6px">💬 Suporte no site</h3><p style="color:var(--mut);margin:0">Fale com a gente sem sair daqui.</p></div>
    </section>
  </div>`;
  view.querySelectorAll("[data-op]").forEach(b => b.onclick = () => { selOp = b.dataset.op; selProd = null; vHome(); });
  view.querySelectorAll(".preco").forEach(el => el.onclick = () => {
    view.querySelectorAll(".preco").forEach(x => x.classList.remove("sel"));
    el.classList.add("sel"); selProd = Number(el.dataset.prod);
    $("#fone").focus();
  });
  $("#btn-comprar").onclick = async () => {
    if (!selProd) return toast("Escolha um valor primeiro.", "err");
    try {
      const r = await api("/api/recarga", { produto_id: selProd, numero: $("#fone").value });
      EU.saldo = r.saldo; renderHeader();
      toast(r.msg, "ok");
    } catch (e) { toast(e.message, "err"); }
  };
}

function vEntrar() {
  if (EU) return (location.hash = "#/carteira");
  let mode = "in";
  const draw = () => {
    view.innerHTML = `
    <div class="auth-wrap fade"><div class="auth card">
      <div class="logo">⚡</div>
      <h2>${mode === "in" ? "Bem-vindo de volta" : "Crie sua conta"}</h2>
      <p class="hint">${mode === "in" ? "Entre com o mesmo e-mail de sempre — seu saldo continua aqui." : "Usou o site antes? Cadastre com o mesmo e-mail e seu saldo e histórico são carregados automaticamente."}</p>
      <div class="tabs">
        <button id="t-in" class="${mode === "in" ? "on" : ""}">Entrar</button>
        <button id="t-up" class="${mode === "up" ? "on" : ""}">Criar conta</button>
      </div>
      <form id="f">
        ${mode === "up" ? `<div style="margin-bottom:12px"><label>Seu nome (opcional)</label><input id="nome" autocomplete="name" maxlength="120"></div>` : ""}
        <div style="margin-bottom:12px"><label>E-mail</label><input id="email" type="email" autocomplete="email" required></div>
        <div style="margin-bottom:16px"><label>Senha</label><input id="senha" type="password" autocomplete="${mode === "in" ? "current" : "new"}-password" required minlength="6" placeholder="mínimo 6 caracteres"></div>
        <button class="btn btn-primary" style="width:100%" id="go">${mode === "in" ? "Entrar" : "Criar conta"}</button>
        ${mode === "in" ? `<p style="text-align:center;font-size:13.5px;margin:14px 0 0"><a href="#/suporte" data-nav style="color:var(--mut)">Esqueceu a senha? Fale com o suporte</a></p>` : ""}
      </form>
    </div></div>`;
    $("#t-in").onclick = () => { mode = "in"; draw(); };
    $("#t-up").onclick = () => { mode = "up"; draw(); };
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      const btn = $("#go"); btn.disabled = true; btn.textContent = "Aguarde...";
      try {
        const r = mode === "in"
          ? await api("/api/login", { email: $("#email").value, senha: $("#senha").value })
          : await api("/api/cadastro", { email: $("#email").value, senha: $("#senha").value, nome: $("#nome")?.value || "" });
        TOKEN = r.token; EU = r.user; localStorage.setItem("rbr_token", TOKEN);
        renderHeader();
        toast(mode === "in" ? "Bem-vindo de volta!" : (r.msg || "Conta criada!"), "ok");
        location.hash = "#/carteira";
      } catch (err) { btn.disabled = false; btn.textContent = mode === "in" ? "Entrar" : "Criar conta"; toast(err.message, "err"); }
    };
  };
  document.title = "Entrar — Recarga BR";
  draw();
}

async function vCarteira() {
  if (!EU) return (location.hash = "#/entrar");
  document.title = "Minha carteira — Recarga BR";
  const [pd, dp] = await Promise.all([api("/api/meus-pedidos"), api("/api/meus-depositos")]);
  const lg = EU.legacy ? `<div class="card" style="margin-bottom:14px;border-color:rgba(198,244,50,.3)">
      <b style="color:var(--lime)">✦ Histórico importado da loja antiga</b>
      <p style="color:var(--mut);font-size:13.5px;margin:6px 0 0">${Number(EU.legacy.recargas || 0)} recargas · ${Number(EU.legacy.depositos_pagos || 0)} depósitos pagos · total ${brl(EU.legacy.total_depositado)}${EU.legacy.ultimo_acesso ? ` · último acesso ${esc(EU.legacy.ultimo_acesso)}` : ""}</p>
    </div>` : "";
  view.innerHTML = `
  <div class="fade">
    <div class="saldo-hero">
      <div><div class="l">Seu saldo</div><div class="v" id="sv">${brl(EU.saldo)}</div>
        <div style="color:var(--mut);font-size:13px">${esc(EU.email)}</div></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-primary" id="dep">＋ Depositar</button>
        <a class="btn btn-ghost" href="#/recargas" data-nav>Recarregar</a>
      </div>
    </div>
    ${lg}
    <div style="margin-top:24px" class="grid g2">
      <div class="card"><h3 style="margin:0 0 12px">Depósitos</h3>
        ${dp.depositos.length ? dp.depositos.map(d => `
          <div class="item"><div><div class="t ${d.status === "pago" ? "pos" : ""}">${brl(d.valor)}</div>
          <div class="s">${dt(d.criado_em)}${d.origem === "importado" ? " · importado" : ""}</div></div>
          <span class="pill ${d.status === "pago" ? "ok" : d.status === "pendente" ? "wait" : "bad"}">${d.status}</span></div>`).join("")
        : `<div class="empty">Nenhum depósito ainda.</div>`}
      </div>
      <div class="card"><h3 style="margin:0 0 12px">Recargas</h3>
        ${pd.pedidos.length ? pd.pedidos.map(p => `
          <div class="item"><div><div class="t">${esc(p.operator)} · ${brl(p.face_value)} <span style="color:var(--mut);font-weight:400">→ ${esc(p.numero)}</span></div>
          <div class="s">${dt(p.criado_em)} · você pagou ${brl(p.price)}</div></div>
          <span class="pill ${p.status === "entregue" ? "ok" : p.status === "pago" ? "wait" : p.status === "pendente" ? "wait" : "bad"}">${p.status === "pago" ? "aguardando" : p.status}</span></div>`).join("")
        : `<div class="empty">Nenhuma recarga ainda.</div>`}
      </div>
    </div>
    <div id="depbox" class="card hidden" style="margin-top:16px">
      <h3 style="margin:0 0 10px">Criar depósito</h3>
      <p style="color:var(--mut);font-size:13.5px;margin:0 0 12px">Informe o valor, faça o Pix e o atendente confirma — o saldo cai na hora da confirmação.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <input id="depv" type="number" min="5" step="0.01" placeholder="Valor (R$)" style="max-width:200px">
        <button class="btn btn-primary" id="depgo">Criar depósito</button>
      </div>
      ${PUB.pixChave ? `<p style="color:var(--mut);font-size:13px;margin:12px 0 0">Chave Pix: <b style="color:var(--fg)">${esc(PUB.pixChave)}</b></p>` : ""}
    </div>
  </div>`;
  $("#dep").onclick = () => $("#depbox").classList.toggle("hidden");
  $("#depgo").onclick = async () => {
    try {
      const r = await api("/api/deposito", { valor: $("#depv").value });
      toast(r.msg, "ok"); vCarteira();
    } catch (e) { toast(e.message, "err"); }
  };
}

function vSuporte() {
  document.title = "Suporte — Recarga BR";
  const draw = (msgs = null) => {
    view.innerHTML = `
    <div class="fade" style="max-width:640px;margin:0 auto">
      <div class="card">
        <h2 style="margin:0 0 6px">Suporte</h2>
        <p style="color:var(--mut);margin:0 0 16px">Dúvidas, problema com recarga ou senha? Escreva aqui que respondemos no mesmo lugar.</p>
        ${EU ? `
          <textarea id="msg" rows="4" placeholder="Escreva sua mensagem..." maxlength="1000"></textarea>
          <button class="btn btn-primary" id="send" style="margin-top:12px">Enviar mensagem</button>
          <div id="minhas" style="margin-top:18px"></div>
        ` : `<p class="empty"><a href="#/entrar" data-nav style="color:var(--lime)">Entre na sua conta</a> para falar com o suporte.</p>`}
      </div>
    </div>`;
    if (EU) {
      const box = $("#minhas");
      if (msgs === null) { api("/api/meu-suporte").then(r => drawMini(r.msgs)); }
      else drawMini(msgs);
      function drawMini(list) {
        box.innerHTML = list.length ? list.map(m => `
          <div class="item"><div><div class="t">${esc(m.mensagem)}</div>
          ${m.resposta ? `<div class="s" style="color:var(--ok)">↳ ${esc(m.resposta)}</div>` : `<div class="s">aguardando resposta</div>`}</div>
          <span class="pill ${m.status === "respondido" ? "ok" : "wait"}">${m.status}</span></div>`).join("") : "";
      }
      $("#send").onclick = async () => {
        try {
          const r = await api("/api/suporte", { mensagem: $("#msg").value });
          toast(r.msg, "ok"); const rr = await api("/api/meu-suporte"); drawMini(rr.msgs);
        } catch (e) { toast(e.message, "err"); }
      };
    }
  };
  draw();
}

/* ---------- admin ---------- */
async function vAdmin() {
  if (!EU || EU.role !== "admin") return (location.hash = "#/entrar");
  document.title = "Admin — Recarga BR";
  let d;
  try { d = await api("/api/admin/painel"); }
  catch (e) { view.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const s = d.stats;
  view.innerHTML = `
  <div class="fade">
    <div class="stats">
      <div class="stat"><div class="l">Clientes</div><div class="v">${s.clientes}</div></div>
      <div class="stat"><div class="l">Saldo flutuante</div><div class="v">${brl(s.flutuante)}</div></div>
      <div class="stat"><div class="l">Faturamento</div><div class="v">${brl(s.faturamento)}</div></div>
      <div class="stat"><div class="l">A entregar</div><div class="v">${s.a_entregar}</div></div>
      <div class="stat"><div class="l">Dep. a confirmar</div><div class="v">${s.a_confirmar}</div></div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 12px">Loja</h3>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button class="btn btn-sm ${PUB.lojaAberta ? "btn-ghost" : "btn-primary"}" id="tgl">${PUB.lojaAberta ? "Fechar loja" : "Abrir loja"}</button>
        <input id="pixv" placeholder="Chave Pix exibida aos clientes" value="${esc(PUB.pixChave)}" style="max-width:300px">
        <input id="avisov" placeholder="Aviso no topo do site (opcional)" value="${esc(PUB.aviso)}" style="max-width:320px">
        <button class="btn btn-sm btn-ghost" id="savecfg">Salvar</button>
      </div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <h3 style="margin:0 0 12px">Produtos e preços</h3>
      <div class="tblwrap"><table><thead><tr><th>Operadora</th><th>Valor da recarga</th><th>Preço pro cliente</th><th>Status</th></tr></thead><tbody>
        ${PUB.produtos.map(p => `
          <tr><td><b>${esc(p.operator)}</b></td><td>${brl(p.face_value)}</td>
          <td><input data-price="${p.id}" type="number" step="0.01" value="${Number(p.price)}" style="max-width:120px;padding:8px 10px"></td>
          <td><button class="btn btn-sm ${p.ativo ? "btn-danger" : "btn-ghost"}" data-act="${p.id}" data-cur="${p.ativo ? 1 : 0}">${p.ativo ? "Desativar" : "Ativar"}</button></td></tr>`).join("")}
      </tbody></table></div>
      <button class="btn btn-sm btn-primary" id="saveprods" style="margin-top:12px">Salvar preços</button>
    </div>
    <h3 style="margin:18px 0 10px">Depósitos pendentes</h3>
    <div class="tblwrap"><table><thead><tr><th>Quando</th><th>Cliente</th><th>Valor</th><th></th></tr></thead><tbody>
      ${d.depositos.filter(x => x.status === "pendente").map(x => `
        <tr><td>${dt(x.criado_em)}</td><td>${esc(x.email)}</td><td class="pos">${brl(x.valor)}</td>
        <td><button class="btn btn-sm btn-primary" data-confdep="${x.id}">Confirmar</button></td></tr>`).join("")
      || `<tr><td colspan="4" style="color:var(--mut)">nenhum pendente</td></tr>`}
    </tbody></table></div>
    <h3 style="margin:18px 0 10px">Pedidos recentes</h3>
    <div class="tblwrap"><table><thead><tr><th>Quando</th><th>Cliente</th><th>Recarga</th><th>Número</th><th>Valor</th><th>Status</th><th></th></tr></thead><tbody>
      ${d.pedidos.map(p => `
        <tr><td>${dt(p.criado_em)}</td><td>${esc(p.email)}</td><td>${esc(p.operator)} ${brl(p.face_value)}</td>
        <td>${esc(p.numero)}</td><td>${brl(p.price)}</td>
        <td><span class="pill ${p.status === "entregue" ? "ok" : p.status === "pago" ? "wait" : "bad"}">${p.status}</span></td>
        <td>${p.status === "pago" ? `<button class="btn btn-sm btn-ghost" data-ent="${p.id}">Entregar</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div>
    <h3 style="margin:18px 0 10px">Clientes</h3>
    <div class="tblwrap"><table><thead><tr><th>E-mail</th><th>Nome</th><th>Saldo</th><th>Depósitos</th><th>Pedidos</th><th>Origem</th><th></th></tr></thead><tbody>
      ${d.clientes.map(c => `
        <tr><td>${esc(c.email)}</td><td>${esc(c.nome || "—")}</td>
        <td><b>${brl(c.saldo)}</b></td><td>${brl(c.total_dep)}</td><td>${c.pedidos_n}</td>
        <td>${c.importado ? `<span class="pill wait">CSV</span>` : `<span class="pill mut">novo</span>`}</td>
        <td style="white-space:nowrap">
          <button class="btn btn-sm btn-ghost" data-add="${c.id}">+ Saldo</button>
          <button class="btn btn-sm ${c.bloqueado ? "btn-ghost" : "btn-danger"}" data-blk="${c.id}" data-cur="${c.bloqueado ? 1 : 0}">${c.bloqueado ? "Desbloquear" : "Bloquear"}</button>
        </td></tr>`).join("")}
    </tbody></table></div>
    <h3 style="margin:18px 0 10px">Suporte</h3>
    ${d.suportes.length ? d.suportes.map(x => `
      <div class="item" style="flex-direction:column;align-items:stretch">
        <div><div class="t">${esc(x.email)}: ${esc(x.mensagem)}</div>
        ${x.resposta ? `<div class="s" style="color:var(--ok)">↳ ${esc(x.resposta)}</div>`
          : `<div style="display:flex;gap:8px;margin-top:8px"><input data-rsp="${x.id}" placeholder="Responder..."><button class="btn btn-sm btn-primary" data-send="${x.id}">Enviar</button></div>`}
        </div></div>`).join("") : `<div class="empty">sem mensagens</div>`}
  </div>`;
  $("#tgl").onclick = async () => { await api("/api/admin/loja", { aberta: !PUB.lojaAberta }); PUB.lojaAberta = !PUB.lojaAberta; toast("Loja " + (PUB.lojaAberta ? "aberta" : "fechada"), "ok"); vAdmin(); };
  $("#savecfg").onclick = async () => {
    await api("/api/admin/loja", { aberta: PUB.lojaAberta, pix_chave: $("#pixv").value, aviso: $("#avisov").value });
    PUB.pixChave = $("#pixv").value; PUB.aviso = $("#avisov").value; renderHeader(); toast("Config salva", "ok");
  };
  $("#saveprods").onclick = async () => {
    const inputs = view.querySelectorAll("[data-price]");
    for (const inp of inputs) {
      await api("/api/admin/produto", { id: Number(inp.dataset.price), price: inp.value, ativo: true });
    }
    PUB = await api("/api/publico");
    toast("Preços salvos!", "ok"); vAdmin();
  };
  view.querySelectorAll("[data-act]").forEach(b => b.onclick = async () => {
    const id = Number(b.dataset.act);
    const prod = PUB.produtos.find(x => x.id === id);
    await api("/api/admin/produto", { id, price: prod.price, ativo: b.dataset.cur !== "1" });
    PUB = await api("/api/publico");
    toast(b.dataset.cur === "1" ? "Produto desativado" : "Produto ativado", "ok"); vAdmin();
  });
  view.querySelectorAll("[data-confdep]").forEach(b => b.onclick = async () => {
    await api("/api/admin/deposito-confirmar", { id: Number(b.dataset.confdep) });
    toast("Depósito confirmado e saldo creditado", "ok"); vAdmin();
  });
  view.querySelectorAll("[data-ent]").forEach(b => b.onclick = async () => {
    await api("/api/admin/pedido-status", { id: Number(b.dataset.ent), status: "entregue" });
    toast("Pedido entregue", "ok"); vAdmin();
  });
  view.querySelectorAll("[data-add]").forEach(b => b.onclick = async () => {
    const v = prompt("Valor a adicionar (pode ser negativo):");
    if (v === null) return;
    try { const r = await api("/api/admin/saldo", { user_id: Number(b.dataset.add), delta: Number(v) }); toast("Novo saldo: " + brl(r.saldo), "ok"); vAdmin(); }
    catch (e) { toast(e.message, "err"); }
  });
  view.querySelectorAll("[data-blk]").forEach(b => b.onclick = async () => {
    await api("/api/admin/bloquear", { user_id: Number(b.dataset.blk), bloqueado: b.dataset.cur !== "1" });
    toast(b.dataset.cur === "1" ? "Desbloqueado" : "Bloqueado", "ok"); vAdmin();
  });
  view.querySelectorAll("[data-send]").forEach(b => b.onclick = async () => {
    const inp = view.querySelector(`[data-rsp="${b.dataset.send}"]`);
    await api("/api/admin/suporte-responder", { id: Number(b.dataset.send), resposta: inp.value });
    toast("Resposta enviada", "ok"); vAdmin();
  });
}

/* ---------- router ---------- */
const rotas = { "/": vHome, "/entrar": vEntrar, "/carteira": vCarteira, "/recargas": vHome, "/suporte": vSuporte, "/admin": vAdmin };
async function router() {
  const h = (location.hash || "#/").slice(1) || "/";
  const fn = rotas[h] || vHome;
  try { await fn(); } catch (e) { view.innerHTML = `<div class="empty">Erro ao carregar: ${esc(e.message)}</div>`; }
  window.scrollTo({ top: 0 });
}
window.addEventListener("hashchange", router);

(async function init() {
  try { PUB = await api("/api/publico"); } catch {}
  if (TOKEN) {
    try { const r = await api("/api/eu"); EU = r.user; }
    catch { TOKEN = null; localStorage.removeItem("rbr_token"); }
  }
  renderHeader();
  router();
  setInterval(async () => { if (TOKEN) { try { const r = await api("/api/eu"); if (r.user.saldo !== EU.saldo) { EU = r.user; renderHeader(); } } catch {} } }, 30000);
})();
