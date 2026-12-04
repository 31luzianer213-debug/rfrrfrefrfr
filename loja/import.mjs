import { createClient } from "pg";
import fs from "fs";

// importa clientes_v2.csv para a tabela clientes_csv (banco local da VPS)
const url = process.env.DATABASE_URL;
const pool = new pg.Pool({ connectionString: url });

const linhas = fs.readFileSync("/root/clientes_v2.csv", "utf8").split(/\r?\n/).filter(l => l.trim());
const header = linhas.shift().split(";").map(h => h.trim());
const idx = Object.fromEntries(header.map((h, i) => [h, i]));
const num = s => { s = (s ?? "").trim(); if (!s) return 0; const v = Number(s.replace(/\./g, "").replace(",", ".")); return Number.isFinite(v) ? v : 0; };

let n = 0;
for (const l of linhas) {
  const c = l.split(";");
  const email = (c[idx.email] || "").trim().toLowerCase();
  if (!email || !email.includes("@") || email.length > 160) continue;
  await pool.query(
    `INSERT INTO clientes_csv(email, nome, celular, telegram, saldo, recargas, depositos_pagos, total_depositado, compras_catalogo, bloqueado, cadastro, ultimo_acesso)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (email) DO UPDATE SET nome=EXCLUDED.nome, saldo=EXCLUDED.saldo, recargas=EXCLUDED.recargas,
       depositos_pagos=EXCLUDED.depositos_pagos, total_depositado=EXCLUDED.total_depositado,
       compras_catalogo=EXCLUDED.compras_catalogo, bloqueado=EXCLUDED.bloqueado, cadastro=EXCLUDED.cadastro, ultimo_acesso=EXCLUDED.ultimo_acesso`,
    [email,
     (c[idx.nome] || "").trim().slice(0, 120),
     (c[idx.celular] || "").trim().slice(0, 30),
     (c[idx.telegram] || "").trim().slice(0, 30),
     num(c[idx.saldo]), num(c[idx.recargas]), num(c[idx.depositos_pagos]),
     num(c[idx.total_depositado]), num(c[idx.compras_catalogo]),
     (c[idx.bloqueado] || "").trim(),
     (c[idx.cadastro] || "").trim().slice(0, 30),
     (c[idx.ultimo_acesso] || "").trim().slice(0, 30)]);
  n++;
}
console.log("clientes_csv importados:", n);
const { rows } = await pool.query("SELECT count(*) FROM clientes_csv");
console.log("total na tabela:", rows[0].count);
await pool.end();
