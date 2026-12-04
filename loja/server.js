import express from "express";
import pg from "pg";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 9001);
const DB_URL = process.env.DATABASE_URL;
const SESSION_SECRET = process.env.SESSION_SECRET || "dev-secret";
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "luzianer213@gmail.com").toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";

if (!DB_URL) { console.error("Falta DATABASE_URL"); process.exit(1); }

const pool = new pg.Pool({ connectionString: DB_URL, max: 10 });

/* ---------------- helpers ---------------- */
const sh = (s) => crypto.createHash("sha256").update(s).digest("hex");
function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(senha, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}
function confereSenha(senha, stored) {
  try {
    const [salt, hash] = String(stored).split(":");
    const calc = crypto.scryptSync(senha, salt, 64).toString("hex");
    return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(calc, "hex"));
  } catch { return false; }
}
function sign(data) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(data).digest("base64url");
}
function novoToken(userId) {
  const payload = `${userId}.${Date.now() + 30 * 86400_000}`;
  return `${payload}.${sign(payload)}`;
}
function lerToken(token) {
  if (!token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  const payload = `${parts[0]}.${parts[1]}`;
  if (sign(payload) !== parts[2]) return null;
  const [uid, exp] = payload.split(".");
  if (Number(exp) < Date.now()) return null;
  return Number(uid);
}
const brl = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const limpaEmail = (e) => String(e || "").trim().toLowerCase().slice(0, 160);
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

async function setting(key, def = null) {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key=$1", [key]);
  return rows[0]?.value ?? def;
}
async function setSetting(key, value) {
  await pool.query("INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", [key, String(value)]);
}

/* ---------------- app ---------------- */
const app = express();
app.use(express.json({ limit: "200kb" }));

async function usuarioAuth(req) {
  const uid = lerToken((req.headers.authorization || "").replace("Bearer ", ""));
  if (!uid) return null;
  const { rows } = await pool.query(
    "SELECT id, email, nome, saldo, role, bloqueado, criado_em, importado, legacy FROM users WHERE id=$1", [uid]);
  return rows[0] || null;
}
async function exigeUsuario(req, res) {
  const u = await usuarioAuth(req);
  if (!u) { res.status(401).json({ erro: "Faça login para continuar." }); return null; }
  if (u.bloqueado) { res.status(403).json({ erro: "Conta bloqueada. Fale com o suporte." }); return null; }
  return u;
}
async function exigeAdmin(req, res) {
  const u = await exigeUsuario(req, res);
  if (!u) return null;
  if (u.role !== "admin") { res.status(403).json({ erro: "Sem permissão." }); return null; }
  return u;
}

/* ---------------- publico ---------------- */
app.get("/api/publico", async (_req, res) => {
  const [lojaAberta, storeName, pixChave, aviso] = await Promise.all([
    setting("loja_aberta", "1"), setting("store_name", "Recarga BR"),
    setting("pix_chave", ""), setting("aviso", "")
  ]);
  const { rows: produtos } = await pool.query(
    "SELECT id, operator, face_value, price, ativo FROM products ORDER BY operator, face_value");
  res.json({ lojaAberta: lojaAberta === "1", storeName, pixChave, aviso, produtos });
});

app.post("/api/cadastro", async (req, res) => {
  try {
    const email = limpaEmail(req.body?.email);
    const senha = String(req.body?.senha || "");
    const nome = String(req.body?.nome || "").trim().slice(0, 120);
    if (!emailOk(email)) return res.status(400).json({ erro: "E-mail inválido." });
    if (senha.length < 6) return res.status(400).json({ erro: "A senha precisa ter no mínimo 6 caracteres." });

    const { rows: ex } = await pool.query("SELECT id FROM users WHERE email=$1", [email]);
    if (ex.length) return res.status(409).json({ erro: "Este e-mail já tem conta. Entre com sua senha." });

    const { rows: csv } = await pool.query("SELECT * FROM clientes_csv WHERE email=$1", [email]);
    const imp = csv[0] || null;
    if (imp && imp.bloqueado && String(imp.bloqueado).toLowerCase().startsWith("s")) {
      return res.status(403).json({ erro: "Esta conta está bloqueada. Fale com o suporte." });
    }
    const saldoInicial = imp ? Math.max(0, Number(imp.saldo || 0)) : 0;
    const role = email === ADMIN_EMAIL ? "admin" : "user";

    const { rows: nu } = await pool.query(
      `INSERT INTO users(email, nome, senha_hash, saldo, role, importado, legacy)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id, email, nome, saldo, role, importado, legacy`,
      [email, nome || (imp?.nome ?? ""), hashSenha(senha), saldoInicial, role, !!imp,
       imp ? JSON.stringify({ recargas: imp.recargas, depositos_pagos: imp.depositos_pagos, total_depositado: imp.total_depositado, compras_catalogo: imp.compras_catalogo, cadastro: imp.cadastro, ultimo_acesso: imp.ultimo_acesso }) : null]);

    // historico de depositos pagos do CSV vira registros reais
    if (imp) {
      const total = Number(imp.total_depositado || 0);
      const n = Math.max(0, Math.min(20, Number(imp.depositos_pagos || 0)));
      if (total > 0 && n > 0) {
        const cada = Math.round((total / n) * 100) / 100;
        for (let i = 0; i < n; i++) {
          await pool.query(
            `INSERT INTO deposits(user_id, valor, status, origem, criado_em)
             VALUES($1,$2,'pago','importado', now() - ($3 || ' days')::interval)`,
            [nu[0].id, i === 0 ? Math.round((total - cada * (n - 1)) * 100) / 100 : cada, n - i]);
        }
      }
    }
    res.json({ token: novoToken(nu[0].id), user: nu[0], importado: !!imp,
      msg: imp ? "Conta criada! Seu saldo e histórico foram carregados." : "Conta criada! Boas compras." });
  } catch (e) { console.error(e); res.status(500).json({ erro: "Erro interno." }); }
});

app.post("/api/login", async (req, res) => {
  try {
    const email = limpaEmail(req.body?.email);
    const senha = String(req.body?.senha || "");
    const { rows } = await pool.query("SELECT * FROM users WHERE email=$1", [email]);
    const u = rows[0];
    if (!u || !confereSenha(senha, u.senha_hash)) {
      return res.status(401).json({ erro: "E-mail ou senha incorretos." });
    }
    if (u.bloqueado) return res.status(403).json({ erro: "Conta bloqueada. Fale com o suporte." });
    await pool.query("UPDATE users SET ultimo_acesso=now() WHERE id=$1", [u.id]);
    const { rows: pub } = await pool.query(
      "SELECT id, email, nome, saldo, role, importado, legacy FROM users WHERE id=$1", [u.id]);
    res.json({ token: novoToken(u.id), user: pub[0] });
  } catch (e) { console.error(e); res.status(500).json({ erro: "Erro interno." }); }
});

/* ---------------- usuario ---------------- */
app.get("/api/eu", async (req, res) => {
  const u = await exigeUsuario(req, res);
  if (!u) return;
  res.json({ user: u });
});

app.get("/api/meus-pedidos", async (req, res) => {
  const u = await exigeUsuario(req, res); if (!u) return;
  const { rows } = await pool.query(
    "SELECT id, operator, face_value, price, numero, status, criado_em FROM orders WHERE user_id=$1 ORDER BY criado_em DESC LIMIT 50", [u.id]);
  res.json({ pedidos: rows });
});

app.get("/api/meus-depositos", async (req, res) => {
  const u = await exigeUsuario(req, res); if (!u) return;
  const { rows } = await pool.query(
    "SELECT id, valor, status, origem, criado_em, confirmado_em FROM deposits WHERE user_id=$1 ORDER BY criado_em DESC LIMIT 50", [u.id]);
  res.json({ depositos: rows });
});

app.post("/api/recarga", async (req, res) => {
  const u = await exigeUsuario(req, res); if (!u) return;
  try {
    const lojaAberta = (await setting("loja_aberta", "1")) === "1";
    if (!lojaAberta) return res.status(423).json({ erro: "A loja está fechada neste momento. Volte em breve!" });
    const pid = Number(req.body?.produto_id);
    const numero = String(req.body?.numero || "").replace(/\D/g, "");
    if (!pid || numero.length < 10 || numero.length > 13) {
      return res.status(400).json({ erro: "Escolha o produto e informe o número com DDD." });
    }
    const { rows: p } = await pool.query("SELECT * FROM products WHERE id=$1 AND ativo", [pid]);
    const prod = p[0];
    if (!prod) return res.status(404).json({ erro: "Produto indisponível." });
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const r = await c.query(
        "UPDATE users SET saldo = saldo - $1 WHERE id=$2 AND saldo >= $1 AND bloqueado=false RETURNING saldo",
        [prod.price, u.id]);
      if (!r.rows.length) { await c.query("ROLLBACK"); return res.status(400).json({ erro: "Saldo insuficiente. Deposite primeiro." }); }
      const { rows: o } = await c.query(
        `INSERT INTO orders(user_id, operator, face_value, price, numero, status)
         VALUES($1,$2,$3,$4,$5,'pago') RETURNING *`,
        [u.id, prod.operator, prod.face_value, prod.price, numero]);
      await c.query("COMMIT");
      res.json({ ok: true, pedido: o[0], saldo: Number(r.rows[0].saldo),
        msg: `Recarga ${prod.operator} ${brl(prod.face_value)} registrada! Aguarde a confirmação.` });
    } catch (e) { await c.query("ROLLBACK"); throw e; }
    finally { c.release(); }
  } catch (e) { console.error(e); res.status(500).json({ erro: "Erro interno." }); }
});

app.post("/api/deposito", async (req, res) => {
  const u = await exigeUsuario(req, res); if (!u) return;
  try {
    const valor = Math.round(Number(req.body?.valor) * 100) / 100;
    const min = Number(await setting("deposit_min", "5"));
    const max = Number(await setting("deposit_max", "1000"));
    if (!Number.isFinite(valor) || valor < min || valor > max) {
      return res.status(400).json({ erro: `Valor entre ${brl(min)} e ${brl(max)}.` });
    }
    const { rows } = await pool.query(
      "INSERT INTO deposits(user_id, valor, status, origem) VALUES($1,$2,'pendente','site') RETURNING *", [u.id, valor]);
    res.json({ ok: true, deposito: rows[0], pixChave: await setting("pix_chave", ""),
      msg: "Depósito criado! Faça o Pix e aguarde a confirmação do atendente." });
  } catch (e) { console.error(e); res.status(500).json({ erro: "Erro interno." }); }
});

app.post("/api/suporte", async (req, res) => {
  const u = await exigeUsuario(req, res); if (!u) return;
  const msg = String(req.body?.mensagem || "").trim().slice(0, 1000);
  if (!msg) return res.status(400).json({ erro: "Escreva sua mensagem." });
  await pool.query("INSERT INTO support(user_id, mensagem) VALUES($1,$2)", [u.id, msg]);
  res.json({ ok: true, msg: "Mensagem enviada! Vamos responder aqui mesmo." });
});
app.get("/api/meu-suporte", async (req, res) => {
  const u = await exigeUsuario(req, res); if (!u) return;
  const { rows } = await pool.query(
    "SELECT id, mensagem, resposta, status, criado_em FROM support WHERE user_id=$1 ORDER BY criado_em DESC LIMIT 30", [u.id]);
  res.json({ msgs: rows });
});

/* ---------------- admin ---------------- */
app.get("/api/admin/painel", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const [clientes, pedidos, deps, stats, suportes] = await Promise.all([
    pool.query(`SELECT u.id, u.email, u.nome, u.saldo, u.bloqueado, u.importado, u.legacy, u.criado_em, u.ultimo_acesso,
                (SELECT count(*) FROM orders o WHERE o.user_id=u.id) AS pedidos_n,
                (SELECT coalesce(sum(valor),0) FROM deposits d WHERE d.user_id=u.id AND d.status='pago') AS total_dep
                FROM users u WHERE u.role<>'admin' ORDER BY u.criado_em DESC LIMIT 300`),
    pool.query(`SELECT o.*, u.email FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.criado_em DESC LIMIT 100`),
    pool.query(`SELECT d.*, u.email FROM deposits d JOIN users u ON u.id=d.user_id ORDER BY d.criado_em DESC LIMIT 100`),
    pool.query(`SELECT (SELECT count(*) FROM users WHERE role<>'admin') AS clientes,
                (SELECT coalesce(sum(saldo),0) FROM users) AS flutuante,
                (SELECT count(*) FROM orders WHERE status='pago') AS a_entregar,
                (SELECT count(*) FROM deposits WHERE status='pendente') AS a_confirmar,
                (SELECT coalesce(sum(price),0) FROM orders WHERE status IN ('pago','entregue')) AS faturamento`),
    pool.query(`SELECT s.*, u.email FROM support s JOIN users u ON u.id=s.user_id ORDER BY s.criado_em DESC LIMIT 50`),
  ]);
  res.json({ clientes: clientes.rows, pedidos: pedidos.rows, depositos: deps.rows,
             stats: stats.rows[0], suportes: suportes.rows });
});

app.post("/api/admin/deposito-confirmar", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const id = Number(req.body?.id);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows } = await c.query("UPDATE deposits SET status='pago', confirmado_em=now() WHERE id=$1 AND status='pendente' RETURNING *", [id]);
    if (!rows.length) { await c.query("ROLLBACK"); return res.status(404).json({ erro: "Depósito não está pendente." }); }
    await c.query("UPDATE users SET saldo = saldo + $1 WHERE id=$2", [rows[0].valor, rows[0].user_id]);
    await c.query("COMMIT");
    res.json({ ok: true });
  } catch (e) { await c.query("ROLLBACK"); console.error(e); res.status(500).json({ erro: "Erro interno." }); }
  finally { c.release(); }
});

app.post("/api/admin/pedido-status", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const id = Number(req.body?.id);
  const status = String(req.body?.status || "");
  if (!["entregue", "cancelado", "pago"].includes(status)) return res.status(400).json({ erro: "Status inválido." });
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows } = await c.query("UPDATE orders SET status=$1 WHERE id=$2 AND status<>'cancelado' RETURNING *", [status, id]);
    if (!rows.length) { await c.query("ROLLBACK"); return res.status(404).json({ erro: "Pedido não encontrado." }); }
    if (status === "cancelado") await c.query("UPDATE users SET saldo = saldo + $1 WHERE id=$2", [rows[0].price, rows[0].user_id]);
    await c.query("COMMIT");
    res.json({ ok: true });
  } catch (e) { await c.query("ROLLBACK"); console.error(e); res.status(500).json({ erro: "Erro interno." }); }
  finally { c.release(); }
});

app.post("/api/admin/saldo", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const uid = Number(req.body?.user_id);
  const delta = Math.round(Number(req.body?.delta) * 100) / 100;
  if (!uid || !Number.isFinite(delta)) return res.status(400).json({ erro: "Dados inválidos." });
  const { rows } = await pool.query("UPDATE users SET saldo = saldo + $1 WHERE id=$2 RETURNING saldo", [delta, uid]);
  if (!rows.length) return res.status(404).json({ erro: "Cliente não encontrado." });
  res.json({ ok: true, saldo: Number(rows[0].saldo) });
});

app.post("/api/admin/bloquear", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const uid = Number(req.body?.user_id);
  const bloq = !!req.body?.bloqueado;
  await pool.query("UPDATE users SET bloqueado=$1 WHERE id=$2 AND role<>'admin'", [bloq, uid]);
  res.json({ ok: true });
});

app.post("/api/admin/loja", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  await setSetting("loja_aberta", req.body?.aberta ? "1" : "0");
  if (typeof req.body?.pix_chave === "string") await setSetting("pix_chave", req.body.pix_chave.trim().slice(0, 120));
  if (typeof req.body?.aviso === "string") await setSetting("aviso", req.body.aviso.trim().slice(0, 300));
  res.json({ ok: true });
});

app.post("/api/admin/produto", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const id = Number(req.body?.id);
  const price = Math.round(Number(req.body?.price) * 100) / 100;
  const ativo = !!req.body?.ativo;
  if (id) await pool.query("UPDATE products SET price=$1, ativo=$2 WHERE id=$3", [price, ativo, id]);
  res.json({ ok: true });
});

app.post("/api/admin/suporte-responder", async (req, res) => {
  const adm = await exigeAdmin(req, res); if (!adm) return;
  const id = Number(req.body?.id);
  const resposta = String(req.body?.resposta || "").trim().slice(0, 1000);
  await pool.query("UPDATE support SET resposta=$1, status='respondido' WHERE id=$2", [resposta, id]);
  res.json({ ok: true });
});

/* ---------------- front ---------------- */
const PUB = path.join(__dirname, "public");
app.use(express.static(PUB, { maxAge: "1h" }));
app.get("*", (_req, res) => res.sendFile(path.join(PUB, "index.html")));

app.listen(PORT, "0.0.0.0", async () => {
  // garante admin existente
  try {
    const { rows } = await pool.query("SELECT id FROM users WHERE email=$1", [ADMIN_EMAIL]);
    if (!rows.length) {
      await pool.query(
        "INSERT INTO users(email, nome, senha_hash, saldo, role) VALUES($1,'Dono',$2,0,'admin')",
        [ADMIN_EMAIL, hashSenha(ADMIN_PASSWORD)]);
      console.log(`ADMIN criado: ${ADMIN_EMAIL} senha=${ADMIN_PASSWORD}`);
    } else {
      await pool.query("UPDATE users SET role='admin' WHERE email=$1", [ADMIN_EMAIL]);
    }
  } catch (e) { console.error("admin seed:", e.message); }
  console.log(`RECARGA BR no ar em http://0.0.0.0:${PORT}`);
});
