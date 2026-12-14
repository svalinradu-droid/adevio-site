var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// sync.js
var J = /* @__PURE__ */ __name((o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }), "J");
var zi = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toLocaleDateString("en-CA", { timeZone: "Europe/Bucharest" }), "zi");
var MAX = 24 * 1024 * 1024;
var esc = /* @__PURE__ */ __name((s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]), "esc");
async function cine(env, b) {
  const a = await auth(env, b.code);
  if (!a.ok) return { err: J({ error: a.motiv || "cod" }, 401) };
  if (a.plan === "gratuit") return { err: J({ error: "plan", plan: "gratuit" }, 403) };
  if (!env.LIC) return { err: J({ error: "fara_kv" }, 503) };
  const ws = String(b.ws || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  const cod = (a.lic ? a.lic.cod : "TEST-" + normCod(b.code).slice(-6)) + (ws ? "~" + ws : "");
  if (a.lic) {
    const d = (a.lic.dev || []).find((x) => x.id === String(b.dev || ""));
    if (!d) return { err: J({ error: "dispozitiv" }, 403) };
  }
  return { a, cod };
}
__name(cine, "cine");
var cheie = /* @__PURE__ */ __name((c) => "sync:" + c, "cheie");
var obiect = /* @__PURE__ */ __name((env, c) => env.SYNC.get(env.SYNC.idFromName(c)), "obiect");
async function citeste(env, c) {
  const t = await env.LIC.get(cheie(c));
  return t ? JSON.parse(t) : { t: 0, recs: {}, dels: {} };
}
__name(citeste, "citeste");
async function sync(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
    return J({ error: "json" }, 400);
  }
  const w = await cine(env, b);
  if (w.err) return w.err;
  if (env.SYNC) {
    const r = await obiect(env, w.cod).sync(w.cod, { recs: b.recs, del: b.del, since: b.since });
    const st = r._status || 200;
    delete r._status;
    return J(r, st);
  }
  const now = Date.now(), raw = await env.LIC.get(cheie(w.cod)), D = raw ? JSON.parse(raw) : { t: 0, recs: {}, dels: {} };
  let schimbat = false;
  for (const r of Array.isArray(b.recs) ? b.recs : []) {
    if (!r || !r.id || typeof r.id !== "string") continue;
    const cur = D.recs[r.id], t = +r._t || 0;
    const dl = D.dels[r.id];
    if (dl && dl.t >= t) continue;
    if (!cur || t >= (+cur._t || 0)) {
      D.recs[r.id] = { ...r, _s: now };
      if (dl) delete D.dels[r.id];
      schimbat = true;
    }
  }
  for (const x of Array.isArray(b.del) ? b.del : []) {
    const id = String(x && x.id || ""), t = +(x && x.t) || now;
    if (!id) continue;
    const cur = D.recs[id];
    if (!cur || (+cur._t || 0) <= t) {
      delete D.recs[id];
      D.dels[id] = { t, s: now };
      schimbat = true;
    }
  }
  for (const [id, v] of Object.entries(D.dels)) if (now - (v.s || 0) > 120 * 864e5) delete D.dels[id];
  if (schimbat) {
    D.t = now;
    const txt = JSON.stringify(D);
    if (txt.length > MAX) return J({ error: "prea_mare", marime: txt.length }, 413);
    await env.LIC.put(cheie(w.cod), txt);
    const z = zi(), m = await env.LIC.get("snapd:" + w.cod);
    if (m !== z) {
      if (raw) await env.LIC.put("snap:" + w.cod + ":" + z, raw, { expirationTtl: 8 * 86400 });
      await env.LIC.put("snapd:" + w.cod, z, { expirationTtl: 10 * 86400 });
    }
  }
  const since = +b.since || 0;
  const recs = Object.values(D.recs).filter((r) => (r._s || 0) > since);
  const del = Object.entries(D.dels).filter(([, v]) => (v.s || 0) > since).map(([id, v]) => ({ id, t: v.t }));
  return J({ ok: true, t: now, recs, del, total: Object.keys(D.recs).length });
}
__name(sync, "sync");
async function sterge(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const w = await cine(env, b);
  if (w.err) return w.err;
  if (env.SYNC) return J(await obiect(env, w.cod).sterge(w.cod));
  await env.LIC.delete(cheie(w.cod));
  await env.LIC.delete("snapd:" + w.cod);
  const l = await env.LIC.list({ prefix: "snap:" + w.cod + ":" });
  for (const k of l.keys) await env.LIC.delete(k.name);
  return J({ ok: true });
}
__name(sterge, "sterge");
async function info(env, cod) {
  if (env.SYNC) {
    const l2 = await env.LIC.list({ prefix: "synci:" + cod });
    let m2 = 0, n2 = 0, u2 = 0, f = 0;
    for (const k of l2.keys) {
      const o = JSON.parse(await env.LIC.get(k.name) || "null");
      if (!o) continue;
      f++;
      m2 += o.marime || 0;
      n2 += o.inregistrari || 0;
      u2 = Math.max(u2, o.ultima || 0);
    }
    if (f) return { marime: m2, inregistrari: n2, ultima: u2, firme: f };
  }
  const l = await env.LIC.list({ prefix: "sync:" + cod });
  let m = 0, n = 0, u = 0;
  for (const k of l.keys) {
    const t = await env.LIC.get(k.name);
    if (!t) continue;
    const D = JSON.parse(t);
    m += t.length;
    n += Object.keys(D.recs).length;
    u = Math.max(u, D.t || 0);
  }
  return l.keys.length ? { marime: m, inregistrari: n, ultima: u, firme: l.keys.length } : null;
}
__name(info, "info");
async function copii(env, cod) {
  const l = await env.LIC.list({ prefix: "snap:" + cod + ":" });
  return l.keys.map((k) => k.name.split(":").pop()).filter((z) => /^\d{4}-/.test(z)).sort().reverse();
}
__name(copii, "copii");
async function copie(env, cod, z) {
  return await env.LIC.get("snap:" + cod + ":" + z);
}
__name(copie, "copie");
async function restaureaza(env, cod, z, pastreaza = false) {
  if (env.SYNC) return (await obiect(env, cod).restaureaza(cod, z, pastreaza)).ok;
  if (pastreaza) {
    const cur2 = await env.LIC.get(cheie(cod));
    if (cur2) await env.LIC.put("snap:" + cod + ":inainte", cur2, { expirationTtl: 8 * 86400 });
  }
  const t = await env.LIC.get("snap:" + cod + ":" + z);
  if (!t) return false;
  const D = JSON.parse(t), now = Date.now();
  for (const r of Object.values(D.recs)) {
    r._s = now;
    r._t = Math.max(+r._t || 0, now);
  }
  const cur = await citeste(env, cod);
  for (const id of Object.keys(cur.recs)) if (!D.recs[id]) D.dels[id] = { t: now, s: now };
  D.t = now;
  await env.LIC.put(cheie(cod), JSON.stringify(D));
  return true;
}
__name(restaureaza, "restaureaza");
async function cont(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
    return J({ error: "json" }, 400);
  }
  const w = await cine(env, b);
  if (w.err) return w.err;
  const l = w.a.lic;
  switch (b.actiune) {
    case "dispozitive":
      return J({ ok: true, max: l ? +l.maxDev || (l.manual ? 2 : 3) : 0, dev: l ? (l.dev || []).map((d) => ({ id: d.id, nume: d.nume || "", prim: d.prim, ultim: d.ultim, eu: d.id === String(b.dev) })) : [] });
    case "scoate": {
      if (!l) return J({ ok: false });
      const id = String(b.id || "");
      if (id === String(b.dev)) return J({ ok: false, motiv: "acesta" }, 400);
      const L = await getLic(env, l.cod);
      L.dev = (L.dev || []).filter((d) => d.id !== id);
      await putLic(env, L);
      return J({ ok: true });
    }
    case "copii":
      return J({ ok: true, copii: await copii(env, w.cod) });
    case "restaureaza": {
      const z = String(b.zi || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(z)) return J({ ok: false }, 400);
      return J({ ok: await restaureaza(env, w.cod, z, true) });
    }
    case "anuleaza": {
      const ok = await restaureaza(env, w.cod, "inainte");
      return J({ ok });
    }
  }
  return J({ error: "actiune" }, 400);
}
__name(cont, "cont");
async function problema(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const text = String(b.text || "").trim().slice(0, 4e3);
  if (text.length < 3) return J({ error: "text" }, 400);
  const ip = req.headers.get("cf-connecting-ip") || "?";
  if (env.LIC) {
    const k = "ipq:" + ip + ":" + zi();
    const n = +(await env.LIC.get(k) || 0);
    if (n >= 20) return J({ error: "prea_multe" }, 429);
    await env.LIC.put(k, String(n + 1), { expirationTtl: 2 * 86400 });
  }
  let cod = "", nume = "";
  if (b.code) {
    const a = await auth(env, b.code);
    if (a.lic) {
      cod = a.lic.cod;
      nume = a.lic.nume || "";
    }
  }
  const rec = { data: (/* @__PURE__ */ new Date()).toISOString(), text, ecran: String(b.ecran || "").slice(0, 80), versiune: String(b.versiune || "").slice(0, 20), disp: String(b.disp || "").slice(0, 160), contact: String(b.contact || "").slice(0, 120), cod, nume, stare: "nou" };
  const id = "pb:" + Date.now() + ":" + Math.random().toString(36).slice(2, 6);
  if (env.LIC) await env.LIC.put(id, JSON.stringify(rec), { expirationTtl: 730 * 86400 });
  let trimis = false;
  if (emailOn(env)) trimis = await trimiteEmail(env, { to: env.FEEDBACK_TO || "contact@adevio.ro", subiect: "Problem\u0103 raportat\u0103" + (nume ? " \u2013 " + nume : "") + " (" + rec.ecran + ")", html: `<p><b>${esc(nume || "F\u0103r\u0103 cod")}</b>${cod ? " \xB7 " + esc(cod) : ""}</p><p>Ecran: ${esc(rec.ecran)} \xB7 versiunea ${esc(rec.versiune)}</p><p>Dispozitiv: ${esc(rec.disp)}</p>${rec.contact ? `<p>Contact: ${esc(rec.contact)}</p>` : ""}<div style="white-space:pre-wrap;background:#f4f1ec;border-radius:10px;padding:10px">${esc(text)}</div>`, text }).catch(() => false);
  if (!env.LIC && !trimis) return J({ error: "neconfigurat" }, 503);
  return J({ ok: true });
}
__name(problema, "problema");

// plata.js
var SITE = "https://adevio.ro";
var PLANS = {
  deviz: { nume: "Deviz", m: 20, y: 200, citiri: 50, dev: 2 },
  meserias: { nume: "Meseria\u0219", m: 29, y: 290, citiri: 200, dev: 2 },
  firma: { nume: "Firm\u0103", m: 59, y: 590, citiri: 1e3, dev: 3 },
  // codurile vechi (Basic / Pro / Business) merg mai departe, pe pachetul nou echivalent; nu se mai vând
  basic: { nume: "Meseria\u0219", m: 29, y: 290, citiri: 200, dev: 2, vechi: "meserias" },
  pro: { nume: "Firm\u0103", m: 59, y: 590, citiri: 1e3, dev: 3, vechi: "firma" },
  business: { nume: "Firm\u0103", m: 59, y: 590, citiri: 1e3, dev: 3, vechi: "firma" }
};
var planNou = /* @__PURE__ */ __name((p) => PLANS[p]?.vechi || p, "planNou");
var GRATUIT = { citiri: 5, dev: 1 };
var PROBA = { citiri: 100, zile: 30, lucrari: null };
var EXTRA = { citiri: 100, pret: 19 };
var GRATIE = 3 * 864e5;
var J2 = /* @__PURE__ */ __name((o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }), "J");
var nowIso = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toISOString(), "nowIso");
var luna = /* @__PURE__ */ __name((d = /* @__PURE__ */ new Date()) => d.toISOString().slice(0, 7), "luna");
var tva = /* @__PURE__ */ __name((env) => Math.max(0, +(env.TVA_PROC || 0) || 0), "tva");
var cuTva = /* @__PURE__ */ __name((env, lei) => Math.round(lei * (1 + tva(env) / 100) * 100) / 100, "cuTva");
var platiActive = /* @__PURE__ */ __name((env) => String(env.PLATI_ACTIVE || "") === "1" && !!env.STRIPE_SECRET_KEY && !!env.LIC, "platiActive");
var probaActiva = /* @__PURE__ */ __name((env) => !!env.LIC && (env.CONT_GRATUIT !== void 0 ? String(env.CONT_GRATUIT) === "1" : env.PROBA_ACTIVA !== void 0 ? String(env.PROBA_ACTIVA) === "1" : String(env.PLATI_ACTIVE || "") === "1"), "probaActiva");
var esc2 = /* @__PURE__ */ __name((s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]), "esc");
var fmtLei = /* @__PURE__ */ __name((v) => Number(v).toLocaleString("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " lei", "fmtLei");
var fmtData = /* @__PURE__ */ __name((iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleDateString("ro-RO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Bucharest" });
}, "fmtData");
var ALF = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function codNou() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  let s = "";
  for (const x of b) s += ALF[x % ALF.length];
  return "ADV-" + s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8);
}
__name(codNou, "codNou");
var normCod = /* @__PURE__ */ __name((c) => String(c || "").trim().toUpperCase().replace(/\s+/g, ""), "normCod");
var kv = {
  async get(env, k) {
    const t = await env.LIC.get(k);
    return t ? JSON.parse(t) : null;
  },
  put(env, k, v, ttl) {
    return env.LIC.put(k, JSON.stringify(v), ttl ? { expirationTtl: ttl } : void 0);
  }
};
var getLic = /* @__PURE__ */ __name((env, cod) => env.LIC ? kv.get(env, "lic:" + normCod(cod)) : null, "getLic");
var putLic = /* @__PURE__ */ __name((env, l) => kv.put(env, "lic:" + l.cod, l), "putLic");
var ziRo = /* @__PURE__ */ __name((iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Bucharest" }), "ziRo");
var sfZi = /* @__PURE__ */ __name((iso) => {
  const z = ziRo(iso);
  const t = Date.parse(z + "T23:59:59+02:00");
  return isNaN(t) ? new Date(iso).getTime() : t;
}, "sfZi");
var oprit = /* @__PURE__ */ __name((l) => !!l && (l.stare === "anulat" || !!l.anulareLa), "oprit");
var finalAcces = /* @__PURE__ */ __name((l) => oprit(l) ? sfZi(l.expira) : new Date(l.expira).getTime() + GRATIE, "finalAcces");
var ziDupa = /* @__PURE__ */ __name((iso) => new Date(sfZi(iso) + 1e3).toISOString(), "ziDupa");
async function auth(env, code) {
  const c = normCod(code);
  if (!c) return { ok: false, motiv: "cod" };
  if (env.COD_TEST && c === normCod(env.COD_TEST)) return { ok: true, plan: "test", limita: null };
  if (!env.LIC) return { ok: false, motiv: "cod" };
  const l = await getLic(env, c);
  if (!l || l.stare === "asteapta") return { ok: false, motiv: "cod" };
  if (!(finalAcces(l) > Date.now())) return { ok: false, motiv: "expirat", lic: l };
  if (l.stare === "blocat") return { ok: false, motiv: "cod", lic: l };
  const plan = planEfectiv(l);
  return { ok: true, plan, lic: l, limita: limita(l, plan) };
}
__name(auth, "auth");
function planEfectiv(l) {
  if (l.plan === "gratuit") return l.probaPana && Date.parse(l.probaPana) > Date.now() ? "proba" : "gratuit";
  return planNou(l.plan);
}
__name(planEfectiv, "planEfectiv");
var limita = /* @__PURE__ */ __name((l, p = planEfectiv(l)) => l.nelimitat ? null : p === "proba" ? PROBA.citiri : p === "gratuit" ? GRATIE_CIT() : PLANS[p]?.citiri || 0, "limita");
var GRATIE_CIT = /* @__PURE__ */ __name(() => GRATUIT.citiri, "GRATIE_CIT");
var cheieCitiri = /* @__PURE__ */ __name((l, p = planEfectiv(l)) => "use:" + l.cod + ":" + (p === "proba" ? "total" : luna()), "cheieCitiri");
var azi = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toISOString().slice(0, 10), "azi");
async function pool(env, cod) {
  let P = [];
  try {
    P = JSON.parse(await env.LIC.get("pool:" + cod) || "[]");
  } catch (e) {
  }
  return P.filter((x) => x && x.n > 0 && x.exp >= azi()).sort((a, b) => a.exp.localeCompare(b.exp));
}
__name(pool, "pool");
var poolSave = /* @__PURE__ */ __name((env, cod, P) => env.LIC.put("pool:" + cod, JSON.stringify(P), { expirationTtl: 400 * 86400 }), "poolSave");
async function adaugaCitiri(env, cod, n) {
  const P = await pool(env, cod);
  const d = /* @__PURE__ */ new Date();
  d.setFullYear(d.getFullYear() + 1);
  P.push({ n, exp: d.toISOString().slice(0, 10), cump: azi() });
  await poolSave(env, cod, P);
}
__name(adaugaCitiri, "adaugaCitiri");
var cheiePool = /* @__PURE__ */ __name((l, p) => "pooluse:" + l.cod + ":" + (p === "proba" ? "total" : luna()), "cheiePool");
async function citiri(env, a) {
  if (!a.lic) return { folosite: 0, limita: null, extra: 0 };
  const u = +(await env.LIC.get(cheieCitiri(a.lic, a.plan)) || 0);
  const vechi = a.plan === "proba" ? 0 : +(await env.LIC.get("extra:" + a.lic.cod + ":" + luna()) || 0);
  const P = await pool(env, a.lic.cod);
  const rest = P.reduce((s, x) => s + x.n, 0);
  const folPool = +(await env.LIC.get(cheiePool(a.lic, a.plan)) || 0);
  return { folosite: u, limita: a.limita, extra: vechi + rest + folPool, cumparate: rest, expiraCumparate: P[0]?.exp || null };
}
__name(citiri, "citiri");
async function numara(env, a, n = 1) {
  if (!a.lic) return;
  const k = cheieCitiri(a.lic, a.plan);
  const u0 = +(await env.LIC.get(k) || 0), u = u0 + n;
  await env.LIC.put(k, String(u), { expirationTtl: a.plan === "proba" ? 400 * 86400 : 70 * 86400 });
  if (a.limita == null) return;
  const vechi = a.plan === "proba" ? 0 : +(await env.LIC.get("extra:" + a.lic.cod + ":" + luna()) || 0);
  const prag = a.limita + vechi;
  let dinPool = Math.max(0, u - prag) - Math.max(0, u0 - prag);
  if (dinPool <= 0) return;
  const P = await pool(env, a.lic.cod);
  let luat = 0;
  for (const x of P) {
    if (dinPool <= 0) break;
    const t = Math.min(x.n, dinPool);
    x.n -= t;
    dinPool -= t;
    luat += t;
  }
  await poolSave(env, a.lic.cod, P.filter((x) => x.n > 0));
  if (luat) {
    const kp = cheiePool(a.lic, a.plan);
    await env.LIC.put(kp, String(+(await env.LIC.get(kp) || 0) + luat), { expirationTtl: a.plan === "proba" ? 400 * 86400 : 70 * 86400 });
  }
}
__name(numara, "numara");
function form(o, pre = "", out = []) {
  for (const [k, v] of Object.entries(o)) {
    if (v === void 0 || v === null) continue;
    const key = pre ? pre + "[" + k + "]" : k;
    if (typeof v === "object") form(v, key, out);
    else out.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(v)));
  }
  return out.join("&");
}
__name(form, "form");
async function stripe(env, method, path, params) {
  const r = await fetch("https://api.stripe.com/v1/" + path + (method === "GET" && params ? "?" + form(params) : ""), { method, headers: { authorization: "Bearer " + env.STRIPE_SECRET_KEY, "content-type": "application/x-www-form-urlencoded", "stripe-version": "2025-03-31.basil" }, body: method === "GET" ? void 0 : form(params || {}) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error("stripe " + r.status + ": " + (d.error?.message || ""));
    e.stripe = d.error || {};
    e.status = r.status;
    throw e;
  }
  return d;
}
__name(stripe, "stripe");
var hex = /* @__PURE__ */ __name((b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""), "hex");
async function semnaturaOk(secret, body, header, acum = Date.now()) {
  const p = {};
  for (const part of String(header || "").split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    (p[k] = p[k] || []).push(v);
  }
  const t = +(p.t || [])[0];
  if (!t || !p.v1) return false;
  if (Math.abs(acum / 1e3 - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(t + "." + body)));
  return p.v1.some((v) => v.length === sig.length && [...v].reduce((a, c, i) => a | c.charCodeAt(0) ^ sig.charCodeAt(i), 0) === 0);
}
__name(semnaturaOk, "semnaturaOk");
var OB = { tok: "", exp: 0 };
async function oblioTok(env) {
  if (OB.tok && OB.exp > Date.now() + 6e4) return OB.tok;
  const r = await fetch("https://www.oblio.eu/api/authorize/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ client_id: env.OBLIO_EMAIL, client_secret: env.OBLIO_SECRET }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("oblio token " + r.status + " " + (d.statusMessage || ""));
  OB = { tok: d.access_token, exp: Date.now() + (+d.expires_in || 3600) * 1e3 };
  return OB.tok;
}
__name(oblioTok, "oblioTok");
async function oblio(env, method, path, body) {
  const tok = await oblioTok(env);
  const r = await fetch("https://www.oblio.eu/api/" + path, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: body ? JSON.stringify(body) : void 0 });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.status && +d.status !== 200) throw new Error("oblio " + path + " " + r.status + " " + (d.statusMessage || ""));
  return d;
}
__name(oblio, "oblio");
var oblioOk = /* @__PURE__ */ __name((env) => !!(env.OBLIO_EMAIL && env.OBLIO_SECRET && env.OBLIO_CIF && env.OBLIO_SERIE), "oblioOk");
async function factura(env, lic, { suma, denumire, um, cheie: cheie3 }) {
  if (!oblioOk(env)) return null;
  const c = lic.client || {};
  const cui = String(c.cui || "").replace(/^RO/i, "").replace(/\D/g, "");
  const prod = { name: denumire, price: suma, measuringUnit: um || "buc", quantity: 1, vatIncluded: 1, productType: "Serviciu" };
  if (env.OBLIO_TVA_NUME) {
    prod.vatName = env.OBLIO_TVA_NUME;
    prod.vatPercentage = tva(env);
  }
  const body = {
    cif: env.OBLIO_CIF,
    seriesName: env.OBLIO_SERIE,
    language: "RO",
    currency: "RON",
    issueDate: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
    client: { name: c.nume || lic.nume || lic.email || "Client Adevio", cif: cui || void 0, address: c.adresa || void 0, city: c.oras || void 0, state: c.judet || void 0, country: c.tara === "RO" || !c.tara ? "Romania" : c.tara, email: lic.email || void 0, save: 1, autocomplete: cui ? 1 : 0 },
    products: [prod],
    collect: { type: "Card", documentNumber: String(cheie3 || "").slice(-20) || void 0 },
    idempotencyKey: cheie3,
    sendEmail: 0,
    mentions: "Pl\u0103tit online cu cardul. Cod Adevio: " + lic.cod
  };
  const d = await oblio(env, "POST", "docs/invoice", body);
  const f = { serie: d.data?.seriesName, nr: d.data?.number, link: d.data?.link, spv: null };
  if (String(env.OBLIO_SPV || "") === "1" && f.nr) {
    try {
      const s = await oblio(env, "POST", "docs/einvoice", { cif: env.OBLIO_CIF, seriesName: f.serie, number: f.nr });
      f.spv = s.data?.code ?? null;
    } catch (e) {
      console.log("spv", String(e));
      f.spv = "eroare";
    }
  }
  return f;
}
__name(factura, "factura");
var emailOn = /* @__PURE__ */ __name((env) => !!(env.BREVO_API_KEY || env.RESEND_API_KEY), "emailOn");
async function trimiteEmail(env, { to, subiect, html, text, atasament, replyTo }) {
  if (!emailOn(env) || !to) {
    console.log("email sarit", emailOn(env), !!to);
    return false;
  }
  const from = env.EMAIL_FROM || "Adevio <contact@adevio.ro>";
  const rt = replyTo || "contact@adevio.ro";
  if (env.BREVO_API_KEY) {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(from);
    const body2 = { sender: m ? { name: m[1] || "Adevio", email: m[2] } : { name: "Adevio", email: from }, to: [{ email: to }], replyTo: { email: rt }, subject: subiect, htmlContent: html, textContent: text || void 0 };
    if (atasament) body2.attachment = [{ name: atasament.filename, content: atasament.content }];
    const go = /* @__PURE__ */ __name((b) => fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(b) }), "go");
    let r2 = await go(body2);
    if (!r2.ok) {
      console.log("brevo", r2.status, (await r2.text()).slice(0, 200));
      if (atasament) {
        delete body2.attachment;
        r2 = await go(body2);
      }
    }
    return r2.ok;
  }
  const body = { from, to: [to], reply_to: rt, subject: subiect, html, text };
  if (atasament) body.attachments = [atasament];
  const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    console.log("email", r.status, (await r.text()).slice(0, 200));
    if (atasament) {
      delete body.attachments;
      const r2 = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
      return r2.ok;
    }
    return false;
  }
  return true;
}
__name(trimiteEmail, "trimiteEmail");
var cadru = /* @__PURE__ */ __name((titlu, corp) => `<!doctype html><html lang="ro"><body style="margin:0;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#1d1a16"><div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="font-size:22px;font-weight:700;margin-bottom:14px">Adevio</div><div style="background:#fff;border-radius:14px;padding:22px;line-height:1.55;font-size:15px"><h1 style="font-size:20px;margin:0 0 12px">${titlu}</h1>${corp}</div><p style="font-size:12px;color:#7a7268;margin:14px 4px">Prime\u0219ti acest e-mail pentru c\u0103 ai un cont Adevio. \xCEntreb\u0103ri: r\u0103spunde la acest e-mail sau scrie la contact@adevio.ro.<br><a href="${SITE}" style="color:#7a7268">adevio.ro</a></p></div></body></html>`, "cadru");
var btn = /* @__PURE__ */ __name((href, t) => `<p style="margin:18px 0"><a href="${href}" style="display:inline-block;background:#f26b1d;color:#1d1a16;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:10px">${t}</a></p>`, "btn");
var cutieCod = /* @__PURE__ */ __name((cod) => `<div style="font-family:Consolas,Menlo,monospace;font-size:19px;letter-spacing:1px;font-weight:700;background:#f4f1ec;border-radius:10px;padding:14px;text-align:center;margin:12px 0">${esc2(cod)}</div>`, "cutieCod");
var pasiActivare = /* @__PURE__ */ __name((cod) => `<p><b>Cum \xEEl folose\u0219ti:</b></p><ol style="padding-left:20px;margin:0 0 6px"><li>Apas\u0103 butonul de mai jos pe telefonul sau calculatorul pe care lucrezi. Codul se pune singur.</li><li>Sau deschide aplica\u021Bia \u2192 <b>Cont \u2192 Abonament</b>, scrie codul \u0219i apas\u0103 \u201EActiveaz\u0103\u201D.</li></ol>${btn(SITE + "/app/?cod=" + encodeURIComponent(cod), "Deschide Adevio cu codul meu")}<p style="font-size:13px;color:#7a7268">Po\u021Bi folosi acela\u0219i cod pe toate dispozitivele tale. P\u0103streaz\u0103 e-mailul acesta.</p>`, "pasiActivare");
var linieFactura = /* @__PURE__ */ __name((f) => f?.link ? `<p>Factura <b>${esc2(f.serie || "")} ${esc2(f.nr || "")}</b>: <a href="${esc2(f.link)}">descarc\u0103 PDF</a> (e ata\u0219at\u0103 \u0219i aici).</p>` : "<p>Factura \xEE\u021Bi vine separat, \xEEn cel mult 2 zile lucr\u0103toare.</p>", "linieFactura");
var atasFact = /* @__PURE__ */ __name((f) => f?.link ? { filename: "Factura-" + (f.serie || "") + "-" + (f.nr || "") + ".pdf", path: f.link } : null, "atasFact");
var mail = {
  bunVenit: /* @__PURE__ */ __name((l, suma, f) => ({ subiect: "Mul\u021Bumim! Codul t\u0103u Adevio " + PLANS[l.plan].nume, html: cadru("Mul\u021Bumim pentru abonament!", `<p>Bun\u0103${l.nume ? ", " + esc2(l.nume.split(" ")[0]) : ""},</p><p>Plata de <b>${fmtLei(suma)}</b> pentru <b>Adevio ${PLANS[l.plan].nume}</b> (${l.perioada === "y" ? "anual" : "lunar"}) a fost primit\u0103. Abonamentul e activ p\xE2n\u0103 pe <b>${fmtData(l.expira)}</b> \u0219i se re\xEEnnoie\u0219te automat.</p><p>Codul t\u0103u de utilizare:</p>${cutieCod(l.cod)}${pasiActivare(l.cod)}${linieFactura(f)}<p>Ai inclus <b>${PLANS[l.plan].citiri}</b> de citiri automate pe lun\u0103 (bonuri, facturi, PDF).</p>`), text: `Mul\u021Bumim! Plata de ${fmtLei(suma)} pentru Adevio ${PLANS[l.plan].nume} a fost primit\u0103. Codul t\u0103u: ${l.cod}. \xCEl pui \xEEn aplica\u021Bie la Cont \u2192 Abonament sau deschizi ${SITE}/app/?cod=${l.cod}. Activ p\xE2n\u0103 pe ${fmtData(l.expira)}.${f?.link ? " Factura: " + f.link : ""}`, atasament: atasFact(f) }), "bunVenit"),
  reinnoire: /* @__PURE__ */ __name((l, suma, f) => ({ subiect: "Abonamentul Adevio a fost re\xEEnnoit", html: cadru("Abonament re\xEEnnoit", `<p>Am primit plata de <b>${fmtLei(suma)}</b> pentru <b>Adevio ${PLANS[l.plan].nume}</b>. Abonamentul e activ p\xE2n\u0103 pe <b>${fmtData(l.expira)}</b>.</p><p>Codul t\u0103u r\u0103m\xE2ne acela\u0219i: <b>${esc2(l.cod)}</b>.</p>${linieFactura(f)}`), text: `Am primit plata de ${fmtLei(suma)} pentru Adevio ${PLANS[l.plan].nume}. Activ p\xE2n\u0103 pe ${fmtData(l.expira)}. Codul r\u0103m\xE2ne ${l.cod}.${f?.link ? " Factura: " + f.link : ""}`, atasament: atasFact(f) }), "reinnoire"),
  extra: /* @__PURE__ */ __name((l, suma, f) => ({ subiect: "Ai primit 100 de citiri \xEEn plus", html: cadru("100 de citiri \xEEn plus", `<p>Am primit plata de <b>${fmtLei(suma)}</b>. Pe codul <b>${esc2(l.cod)}</b> ai acum <b>${EXTRA.citiri}</b> de citiri automate \xEEn plus, valabile 12 luni. Se folosesc dup\u0103 ce termini citirile din pachetul t\u0103u.</p>${linieFactura(f)}`), text: `Am primit plata de ${fmtLei(suma)}. Ai 100 de citiri \xEEn plus pe codul ${l.cod}, valabile 12 luni.${f?.link ? " Factura: " + f.link : ""}`, atasament: atasFact(f) }), "extra"),
  esuat: /* @__PURE__ */ __name((l) => ({ subiect: "Plata pentru Adevio nu a trecut", html: cadru("Plata nu a trecut", `<p>Nu am putut \xEEncasa re\xEEnnoirea abonamentului <b>Adevio ${PLANS[l.plan]?.nume || ""}</b>. Banca mai \xEEncearc\u0103 automat \xEEn zilele urm\u0103toare.</p><p>Ca s\u0103 nu r\u0103m\xE2i f\u0103r\u0103 acces, verific\u0103 sau schimb\u0103 cardul din aplica\u021Bie: <b>Cont \u2192 Abonament \u2192 Cardul \u0219i facturile</b>.</p>${btn(SITE + "/app/#setari", "Deschide contul")}<p style="font-size:13px;color:#7a7268">Datele tale nu se pierd. Abonamentul r\u0103m\xE2ne activ p\xE2n\u0103 pe ${fmtData(l.expira)}.</p>`), text: `Plata pentru re\xEEnnoirea Adevio nu a trecut. Verific\u0103 cardul \xEEn aplica\u021Bie: Cont \u2192 Abonament. Activ p\xE2n\u0103 pe ${fmtData(l.expira)}.` }), "esuat"),
  oprit: /* @__PURE__ */ __name((l) => ({ subiect: "Abonamentul Adevio a fost oprit", html: cadru("Ne pare r\u0103u c\u0103 pleci", `<p>Bun\u0103${l.nume ? ", " + esc2(l.nume.split(" ")[0]) : ""},</p><p>Am oprit abonamentul <b>Adevio ${PLANS[l.plan]?.nume || ""}</b>, a\u0219a cum ai cerut. <b>Nu se mai ia niciun ban de pe card.</b></p><p>Po\u021Bi folosi toate func\u021Biile aplica\u021Biei p\xE2n\u0103 pe <b>${fmtData(l.expira)} inclusiv</b>. \xCEncep\xE2nd cu <b>${fmtData(ziDupa(l.expira))}</b> nu mai po\u021Bi folosi func\u021Biile aplica\u021Biei (lucr\u0103ri noi, devize, citiri automate). Lucr\u0103rile \u0219i documentele f\u0103cute r\u0103m\xE2n pe dispozitivul t\u0103u.</p><p><b>Ne aju\u021Bi cu o p\u0103rere?</b> Ce nu a mers, ce \u021Bi-a lipsit, ce te-ar face s\u0103 revii? R\u0103spunde direct la acest e-mail sau scrie \xEEn 2 minute aici. Citim tot \u0219i \xEEmbun\u0103t\u0103\u021Bim aplica\u021Bia dup\u0103 p\u0103rerile voastre.</p>${btn(SITE + "/?feedback=1", "Spune-ne ce s\u0103 \xEEmbun\u0103t\u0103\u021Bim")}<p style="font-size:13px;color:#7a7268">Te-ai r\u0103zg\xE2ndit? P\xE2n\u0103 pe ${fmtData(l.expira)} reporne\u0219ti abonamentul din aplica\u021Bie: Cont \u2192 Abonament \u2192 Reporne\u0219te abonamentul. Dup\u0103 aceast\u0103 dat\u0103 te po\u021Bi reabona oric\xE2nd de pe adevio.ro.</p>`), text: `Am oprit abonamentul Adevio. Nu se mai ia niciun ban de pe card. Ai acces la toate func\u021Biile p\xE2n\u0103 pe ${fmtData(l.expira)} inclusiv; din ${fmtData(ziDupa(l.expira))} nu mai po\u021Bi folosi func\u021Biile aplica\u021Biei. Datele r\u0103m\xE2n pe dispozitivul t\u0103u. Ne spui ce s\u0103 \xEEmbun\u0103t\u0103\u021Bim? R\u0103spunde la acest e-mail sau intr\u0103 pe ${SITE}/?feedback=1` }), "oprit"),
  repornit: /* @__PURE__ */ __name((l) => ({ subiect: "Abonamentul Adevio continu\u0103", html: cadru("Ne bucur\u0103m c\u0103 r\u0103m\xE2i!", `<p>Abonamentul <b>Adevio ${PLANS[l.plan]?.nume || ""}</b> a fost repornit \u0219i se re\xEEnnoie\u0219te normal pe <b>${fmtData(l.expira)}</b>. Codul t\u0103u r\u0103m\xE2ne <b>${esc2(l.cod)}</b>.</p>`), text: `Abonamentul Adevio a fost repornit \u0219i se re\xEEnnoie\u0219te pe ${fmtData(l.expira)}.` }), "repornit"),
  pasiOprire: /* @__PURE__ */ __name(() => ({ subiect: "Cum opre\u0219ti abonamentul Adevio", html: cadru("Cum opre\u0219ti abonamentul", `<p>Bun\u0103,</p><p>Am primit mesajul t\u0103u. Abonamentul se opre\u0219te din aplica\u021Bie, \xEEn mai pu\u021Bin de un minut:</p><ol style="padding-left:20px"><li>Deschide aplica\u021Bia Adevio (adevio.ro/app) pe telefonul sau calculatorul pe care lucrezi.</li><li>Apas\u0103 <b>Cont</b> (omule\u021Bul din dreapta sus).</li><li>La <b>Abonament</b>, apas\u0103 <b>Opre\u0219te abonamentul</b>.</li><li>Confirm\u0103 cu <b>Da, opre\u0219te abonamentul</b>.</li></ol><p>Nu se mai ia niciun ban de pe card. Folose\u0219ti aplica\u021Bia p\xE2n\u0103 la sf\xE2r\u0219itul perioadei deja pl\u0103tite, iar datele tale r\u0103m\xE2n pe dispozitiv. Prime\u0219ti imediat un e-mail de confirmare.</p>${btn(SITE + "/app/#setari", "Deschide Cont \u2192 Abonament")}<p>Nu g\u0103se\u0219ti butonul sau nu ai acces la aplica\u021Bie? R\u0103spunde la acest e-mail cu codul t\u0103u Adevio (\xEEncepe cu ADV-) sau cu e-mailul folosit la plat\u0103 \u0219i oprim noi abonamentul \xEEn cel mult o zi lucr\u0103toare.</p><p style="font-size:13px;color:#7a7268">Pa\u0219ii sunt \u0219i aici: ${SITE}/oprire-abonament.html</p>`), text: `Abonamentul se opre\u0219te din aplica\u021Bie: deschide adevio.ro/app \u2192 Cont \u2192 Abonament \u2192 Opre\u0219te abonamentul \u2192 Da, opre\u0219te abonamentul. Nu se mai ia niciun ban de pe card; folose\u0219ti aplica\u021Bia p\xE2n\u0103 la sf\xE2r\u0219itul perioadei pl\u0103tite. Nu g\u0103se\u0219ti butonul? R\u0103spunde la acest e-mail cu codul t\u0103u Adevio sau e-mailul folosit la plat\u0103. Pa\u0219i: ${SITE}/oprire-abonament.html` }), "pasiOprire"),
  incheiat: /* @__PURE__ */ __name((l) => ({ subiect: "Abonamentul Adevio s-a \xEEncheiat", html: cadru("Abonament \xEEncheiat", `<p>Abonamentul <b>Adevio ${PLANS[l.plan]?.nume || ""}</b> nu se mai re\xEEnnoie\u0219te. Po\u021Bi folosi aplica\u021Bia cu toate func\u021Biile p\xE2n\u0103 pe <b>${fmtData(l.expira)}</b>.</p><p>Datele tale r\u0103m\xE2n pe dispozitiv. Te po\u021Bi reabona oric\xE2nd de pe site.</p>${btn(SITE + "/#preturi", "Vezi pachetele")}`), text: `Abonamentul Adevio nu se mai re\xEEnnoie\u0219te. Ai acces p\xE2n\u0103 pe ${fmtData(l.expira)}. Te po\u021Bi reabona de pe ${SITE}/#preturi.` }), "incheiat"),
  proba: /* @__PURE__ */ __name((l) => ({ subiect: "Codul t\u0103u Adevio", html: cadru("Bine ai venit \xEEn Adevio!", `<p>Contul t\u0103u Adevio e gata. \xCEn primele ${PROBA.zile} de zile ai tot ce are pachetul Firm\u0103, cu ${PROBA.citiri} de citiri automate (bonuri, facturi, PDF).</p><p>Dup\u0103 ${PROBA.zile} de zile r\u0103m\xE2i pe <b>Gratuit</b>, f\u0103r\u0103 s\u0103 pl\u0103te\u0219ti \u0219i f\u0103r\u0103 s\u0103 pierzi nimic: devize \u0219i oferte nelimitate, calculatoarele \u0219i ${GRATUIT.citiri} citiri pe lun\u0103. C\xE2nd vrei facturi, logo sau stoc, alegi un pachet, cu acela\u0219i cod.</p><p>Codul t\u0103u:</p>${cutieCod(l.cod)}${pasiActivare(l.cod)}`), text: `Codul t\u0103u Adevio: ${l.cod}. ${PROBA.zile} de zile ai tot ce are Firm\u0103, apoi r\u0103m\xE2i pe Gratuit. \xCEl pui \xEEn aplica\u021Bie la Cont \u2192 Abonament sau deschizi ${SITE}/app/?cod=${l.cod}.` }), "proba")
};
var descriere = /* @__PURE__ */ __name((l) => "Abonament Adevio " + PLANS[l.plan].nume + " - " + (l.perioada === "y" ? "1 an" : "1 lun\u0103"), "descriere");
async function clientDinSesiune(env, ses) {
  const cd = ses.customer_details || {};
  const a = cd.address || {};
  const cf = (ses.custom_fields || []).find((f) => f.key === "cui");
  const fn = (ses.custom_fields || []).find((f) => f.key === "firma");
  return { nume: (fn?.text?.value || "").trim() || cd.name || "", cui: (cf?.text?.value || "").trim(), adresa: [a.line1, a.line2].filter(Boolean).join(", "), oras: a.city || "", judet: a.state || "", tara: a.country || "RO", email: cd.email || "", persoana: cd.name || "" };
}
__name(clientDinSesiune, "clientDinSesiune");
async function asiguraClient(env, l) {
  if (l.client || !l.sub) return;
  try {
    const s = await stripe(env, "GET", "checkout/sessions", { subscription: l.sub, limit: 1 });
    const ses = s.data?.[0];
    if (ses) {
      l.client = await clientDinSesiune(env, ses);
      l.email = l.email || l.client.email;
      l.nume = l.nume || l.client.persoana;
    }
  } catch (e) {
    console.log("client", String(e));
  }
}
__name(asiguraClient, "asiguraClient");
async function onCheckoutGata(env, ses) {
  const md = ses.metadata || {};
  const cod = normCod(md.cod);
  if (!cod) return;
  await kv.put(env, "ses:" + ses.id, cod, 90 * 86400);
  const client = await clientDinSesiune(env, ses);
  if (ses.mode === "subscription") {
    const l = await getLic(env, cod) || { cod, plan: md.plan, perioada: md.perioada, stare: "asteapta", creat: nowIso(), plati: [] };
    l.client = client;
    l.email = l.email || client.email;
    l.nume = l.nume || client.persoana;
    l.customer = ses.customer || l.customer;
    l.sub = ses.subscription || l.sub;
    if (l.sub) await kv.put(env, "sub:" + l.sub, cod);
    await putLic(env, l);
    return;
  }
  if (ses.mode === "payment" && md.tip === "citiri" && ses.payment_status === "paid") {
    const l = await getLic(env, cod);
    if (!l) return;
    if (await env.LIC.get("plcit:" + ses.id)) return;
    await env.LIC.put("plcit:" + ses.id, "1", { expirationTtl: 90 * 86400 });
    await adaugaCitiri(env, cod, EXTRA.citiri);
    const suma = (ses.amount_total || 0) / 100;
    let f = null;
    try {
      f = await factura(env, { ...l, client: l.client || client }, { suma, denumire: "Pachet " + EXTRA.citiri + " citiri automate Adevio", um: "buc", cheie: ses.id });
    } catch (e) {
      console.log("factura extra", String(e));
    }
    l.plati = [...l.plati || [], { data: nowIso(), suma, tip: "citiri", factura: f, ref: ses.id }].slice(-60);
    await putLic(env, l);
    const m = mail.extra(l, suma, f);
    await trimiteEmail(env, { to: l.email || client.email, ...m });
  }
}
__name(onCheckoutGata, "onCheckoutGata");
var subDin = /* @__PURE__ */ __name((inv) => inv.subscription || inv.parent?.subscription_details?.subscription || inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription || null, "subDin");
var metaDin = /* @__PURE__ */ __name((inv) => inv.subscription_details?.metadata || inv.parent?.subscription_details?.metadata || inv.lines?.data?.[0]?.metadata || {}, "metaDin");
async function onFacturaPlatita(env, inv) {
  const sub = subDin(inv);
  if (!sub) return;
  let md = metaDin(inv);
  if (!md.cod) {
    try {
      md = (await stripe(env, "GET", "subscriptions/" + sub)).metadata || {};
    } catch (e) {
      console.log("sub", String(e));
    }
  }
  const cod = normCod(md.cod || await kv.get(env, "sub:" + sub));
  if (!cod) throw new Error("fara cod pentru " + sub);
  const l = await getLic(env, cod) || { cod, creat: nowIso(), plati: [] };
  const prima = l.stare === "asteapta" || !l.stare || inv.billing_reason === "subscription_create";
  l.plan = md.plan || l.plan;
  l.perioada = md.perioada || l.perioada;
  if (!PLANS[l.plan]) throw new Error("plan necunoscut " + l.plan);
  const end = Math.max(...(inv.lines?.data || []).map((x) => +x.period?.end || 0), 0);
  l.expira = new Date((end || Date.now() / 1e3 + (l.perioada === "y" ? 366 : 31) * 86400) * 1e3).toISOString();
  l.stare = "activ";
  l.sub = sub;
  l.customer = inv.customer || l.customer;
  l.email = l.email || inv.customer_email || "";
  l.nume = l.nume || inv.customer_name || "";
  await asiguraClient(env, l);
  await kv.put(env, "sub:" + sub, cod);
  const suma = (inv.amount_paid || 0) / 100;
  let f = null;
  if (suma > 0) {
    try {
      f = await factura(env, l, { suma, denumire: descriere(l), um: l.perioada === "y" ? "an" : "luna", cheie: inv.id });
    } catch (e) {
      console.log("factura", String(e));
    }
  }
  l.plati = [...l.plati || [], { data: nowIso(), suma, tip: prima ? "abonament" : "reinnoire", factura: f, ref: inv.id }].slice(-60);
  await putLic(env, l);
  const m = prima ? mail.bunVenit(l, suma, f) : mail.reinnoire(l, suma, f);
  await trimiteEmail(env, { to: l.email, ...m });
}
__name(onFacturaPlatita, "onFacturaPlatita");
async function licDinSub(env, sub) {
  const cod = sub && await kv.get(env, "sub:" + sub);
  return cod ? getLic(env, cod) : null;
}
__name(licDinSub, "licDinSub");
async function webhook(req, env) {
  if (!env.STRIPE_WEBHOOK_SECRET || !env.LIC || !env.STRIPE_SECRET_KEY) return J2({ error: "neconfigurat" }, 503);
  const body = await req.text();
  if (!await semnaturaOk(env.STRIPE_WEBHOOK_SECRET, body, req.headers.get("stripe-signature"))) return J2({ error: "semnatura" }, 400);
  const ev = JSON.parse(body);
  if (await env.LIC.get("evt:" + ev.id)) return J2({ ok: true, dublura: true });
  const o = ev.data?.object || {};
  try {
    switch (ev.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await onCheckoutGata(env, o);
        break;
      case "invoice.paid":
        await onFacturaPlatita(env, o);
        break;
      case "invoice.payment_failed": {
        const l = await licDinSub(env, subDin(o));
        if (l && o.billing_reason !== "subscription_create") {
          await trimiteEmail(env, { to: l.email, ...mail.esuat(l) });
        }
        break;
      }
      case "customer.subscription.updated": {
        const l = await licDinSub(env, o.id);
        if (l) {
          const pleaca = !!(o.cancel_at_period_end || o.cancel_at);
          if (pleaca) {
            l.anulareLa = l.expira;
            if (!l.emailOprire) {
              l.emailOprire = true;
              await putLic(env, l);
              await trimiteEmail(env, { to: l.email, ...mail.oprit(l) });
            } else await putLic(env, l);
          } else {
            const era = !!l.anulareLa;
            l.anulareLa = null;
            l.emailOprire = false;
            await putLic(env, l);
            if (era && !l.emailRepornit) await trimiteEmail(env, { to: l.email, ...mail.repornit(l) });
            if (l.emailRepornit) {
              l.emailRepornit = false;
              await putLic(env, l);
            }
          }
        }
        break;
      }
      case "customer.subscription.deleted": {
        const l = await licDinSub(env, o.id);
        if (l) {
          const anuntat = !!l.emailOprire;
          l.stare = "anulat";
          l.anulareLa = l.anulareLa || l.expira;
          await putLic(env, l);
          if (!anuntat) await trimiteEmail(env, { to: l.email, ...mail.incheiat(l) });
        }
        break;
      }
    }
  } catch (e) {
    console.log("webhook", ev.type, String(e));
    return J2({ error: "procesare", detaliu: String(e).slice(0, 200) }, 500);
  }
  await env.LIC.put("evt:" + ev.id, "1", { expirationTtl: 30 * 86400 });
  return J2({ ok: true });
}
__name(webhook, "webhook");
async function checkout(req, env) {
  if (!platiActive(env)) return J2({ error: "inchis" }, 403);
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const tip = b.tip === "citiri" ? "citiri" : "abonament";
  const ret = SITE + "/multumim.html?s={CHECKOUT_SESSION_ID}";
  if (tip === "citiri") {
    const a = await auth(env, b.code);
    if (!a.ok || !a.lic) return J2({ error: "cod" }, 401);
    const p2 = {
      mode: "payment",
      locale: "ro",
      success_url: ret,
      cancel_url: SITE + "/app/#setari",
      customer: a.lic.customer || void 0,
      customer_email: a.lic.customer ? void 0 : a.lic.email || void 0,
      line_items: { 0: { quantity: 1, price_data: { currency: "ron", unit_amount: Math.round(cuTva(env, EXTRA.pret) * 100), product_data: { name: EXTRA.citiri + " citiri automate \xEEn plus (valabile 12 luni)" } } } },
      metadata: { cod: a.lic.cod, tip: "citiri" },
      payment_intent_data: { metadata: { cod: a.lic.cod, tip: "citiri" } }
    };
    const s2 = await stripe(env, "POST", "checkout/sessions", p2);
    return J2({ url: s2.url });
  }
  const plan = PLANS[b.plan] && !PLANS[b.plan].vechi ? b.plan : null;
  const per = b.perioada === "y" ? "y" : "m";
  if (!plan) return J2({ error: "plan" }, 400);
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email || "")) ? String(b.email).trim() : void 0;
  const cod = codNou();
  const md = { cod, plan, perioada: per };
  await env.LIC.put("lic:" + cod, JSON.stringify({ cod, plan, perioada: per, stare: "asteapta", creat: nowIso(), plati: [] }), { expirationTtl: 3 * 86400 });
  const p = {
    mode: "subscription",
    locale: "ro",
    success_url: ret,
    cancel_url: SITE + "/#preturi",
    customer_email: email,
    billing_address_collection: "required",
    line_items: { 0: { quantity: 1, price_data: { currency: "ron", unit_amount: Math.round(cuTva(env, PLANS[plan][per]) * 100), recurring: { interval: per === "y" ? "year" : "month" }, product_data: { name: "Adevio " + PLANS[plan].nume + (per === "y" ? " (anual)" : " (lunar)") } } } },
    custom_fields: { 0: { key: "firma", type: "text", optional: true, label: { type: "custom", custom: "Denumirea firmei (pentru factur\u0103 pe firm\u0103)" } }, 1: { key: "cui", type: "text", optional: true, label: { type: "custom", custom: "CUI firm\u0103 (pentru factur\u0103 pe firm\u0103)" } } },
    metadata: md,
    subscription_data: { metadata: md }
  };
  if (String(env.STRIPE_TERMENI || "") === "1") p.consent_collection = { terms_of_service: "required" };
  if (env.STRIPE_COUPON_LANSARE && plan !== "firma") p.discounts = { 0: { coupon: env.STRIPE_COUPON_LANSARE } };
  else p.allow_promotion_codes = true;
  let s;
  try {
    s = await stripe(env, "POST", "checkout/sessions", p);
  } catch (e) {
    if (p.discounts && /coupon|discount|redemption/i.test(String(e.stripe?.message || e.message))) {
      delete p.discounts;
      p.allow_promotion_codes = true;
      s = await stripe(env, "POST", "checkout/sessions", p);
    } else throw e;
  }
  return J2({ url: s.url, lansare: !!p.discounts });
}
__name(checkout, "checkout");
async function sesiune(url, env) {
  if (!platiActive(env)) return J2({ error: "inchis" }, 403);
  const id = String(url.searchParams.get("s") || "");
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return J2({ error: "sesiune" }, 400);
  const s = await stripe(env, "GET", "checkout/sessions/" + id);
  if (s.status !== "complete") return J2({ gata: false, stare: s.status });
  const cod = normCod(s.metadata?.cod);
  const l = cod ? await getLic(env, cod) : null;
  const activ = !!l && (s.mode === "payment" || l.stare === "activ");
  return J2({ gata: true, activ, tip: s.metadata?.tip || "abonament", cod, plan: l?.plan || s.metadata?.plan, perioada: l?.perioada || s.metadata?.perioada, expira: l?.expira || null, email: s.customer_details?.email || "" });
}
__name(sesiune, "sesiune");
async function portal(req, env) {
  if (!platiActive(env)) return J2({ error: "inchis" }, 403);
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const l = await getLic(env, b.code);
  if (!l?.customer) return J2({ error: "cod" }, 404);
  const s = await stripe(env, "POST", "billing_portal/sessions", { customer: l.customer, return_url: SITE + "/app/#setari", locale: "ro" });
  return J2({ url: s.url });
}
__name(portal, "portal");
async function opreste(req, env, repornire = false) {
  if (!env.STRIPE_SECRET_KEY || !env.LIC) return J2({ error: "inchis" }, 403);
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const l = await getLic(env, b.code);
  if (!l || !l.sub || l.stare === "asteapta") return J2({ error: "cod" }, 404);
  if (l.stare === "anulat") return J2({ error: repornire ? "incheiat" : "deja", expira: l.expira }, 409);
  if (!repornire && l.anulareLa) return J2({ ok: true, deja: true, expira: l.expira, ultimaZi: ziRo(l.expira) });
  if (repornire && !l.anulareLa) return J2({ ok: true, deja: true });
  await stripe(env, "POST", "subscriptions/" + l.sub, { cancel_at_period_end: repornire ? "false" : "true" });
  if (repornire) {
    l.anulareLa = null;
    l.emailOprire = false;
    l.emailRepornit = true;
    await putLic(env, l);
    await trimiteEmail(env, { to: l.email, ...mail.repornit(l) });
  } else {
    l.anulareLa = l.expira;
    l.emailOprire = true;
    l.motivOprire = String(b.motiv || "").slice(0, 500);
    await putLic(env, l);
    await trimiteEmail(env, { to: l.email, ...mail.oprit(l) });
  }
  return J2({ ok: true, expira: l.expira, ultimaZi: ziRo(l.expira) });
}
__name(opreste, "opreste");
async function emailPrimit(message, env) {
  const H = /* @__PURE__ */ __name((k) => message.headers.get(k) || "", "H");
  const adr = /* @__PURE__ */ __name((v) => {
    const m2 = /<([^>]+)>/.exec(v) || /([^\s<>"]+@[^\s<>"]+)/.exec(v);
    return m2 ? m2[1].trim().toLowerCase() : "";
  }, "adr");
  let to = adr(H("reply-to")) || adr(H("x-original-from")) || adr(H("from"));
  if (!to || /@adevio\.ro$/.test(to)) to = adr(message.from);
  if (/zoho/i.test(H("from") + " " + message.from) || /verif|confirm/i.test(H("subject"))) {
    console.log("mesaj de verificare", H("subject"));
    if (env.EMAIL_COPIE) {
      try {
        await message.forward(env.EMAIL_COPIE);
      } catch (e) {
        console.log("forward", String(e));
      }
    }
    return;
  }
  const auto = /auto-(replied|generated)/i.test(H("auto-submitted")) || /bulk|list|junk/i.test(H("precedence")) || /no-?reply|mailer-daemon|postmaster|bounce/i.test(to);
  if (!to || auto || /@adevio\.ro$/.test(to)) {
    console.log("email primit ignorat", to, auto);
    return;
  }
  if (env.LIC) {
    const k = "ard:" + to;
    if (await env.LIC.get(k)) {
      console.log("deja raspuns", to);
      return;
    }
    await env.LIC.put(k, "1", { expirationTtl: 3 * 86400 });
  }
  const subj = H("subject").replace(/^(re|fwd?|tr):\s*/i, "");
  const m = mail.pasiOprire();
  const ok = await trimiteEmail(env, { to, ...m, subiect: subj ? ("Re: " + subj).slice(0, 150) : m.subiect });
  console.log("pasi oprire trimisi", to, ok);
}
__name(emailPrimit, "emailPrimit");
var maxDev = /* @__PURE__ */ __name((l, p = planEfectiv(l)) => +l.maxDev || (p === "gratuit" ? GRATUIT.dev : p === "proba" ? 2 : p === "test" ? 20 : PLANS[p]?.dev || 2), "maxDev");
async function licenta(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const a = await auth(env, b.code);
  const plati = platiActive(env);
  if (!a.ok) {
    return J2({ ok: false, motiv: a.motiv, plati, ...a.lic ? { plan: a.lic.plan, expira: a.lic.expira } : {} }, a.motiv === "expirat" ? 402 : 401);
  }
  const l = a.lic;
  if (l) {
    const dev = String(b.dev || "").slice(0, 40);
    if (dev) {
      l.dev = Array.isArray(l.dev) ? l.dev : [];
      const max = maxDev(l, a.plan);
      let d = l.dev.find((x) => x.id === dev);
      const now = nowIso();
      if (d && l.dev.indexOf(d) >= max) return J2({ ok: false, motiv: "dispozitive", max, plati, plan: a.plan }, 403);
      if (!d) {
        if (l.dev.length >= max) return J2({ ok: false, motiv: "dispozitive", max, plati, plan: a.plan }, 403);
        d = { id: dev, nume: String(b.devNume || "").slice(0, 80), prim: now, ultim: now };
        l.dev.push(d);
        await putLic(env, l);
      } else if (Date.now() - Date.parse(d.ultim || 0) > 36e5) {
        d.ultim = now;
        if (b.devNume) d.nume = String(b.devNume).slice(0, 80);
        await putLic(env, l);
      }
    }
  }
  const u = await citiri(env, a);
  return J2({ ok: true, plati, oblio: !!l?.oblio, nume: l?.nume || "", bunVenit: !!l?.manual, maxDev: l ? maxDev(l, a.plan) : null, probaPana: l?.plan === "gratuit" ? l.probaPana || null : null, plan: a.plan, perioada: l?.perioada || null, expira: l?.expira || null, ultimaZi: l?.expira ? ziRo(l.expira) : null, poateOpri: !!(l?.sub && l.stare === "activ"), stare: l?.stare || "activ", anulareLa: l?.anulareLa || null, poatePortal: !!l?.customer, citiri: u, lucrari: null, email: l?.email ? l.email.replace(/^(.).*(@.*)$/, "$1\u2026$2") : "" });
}
__name(licenta, "licenta");
async function proba(req, env) {
  if (!probaActiva(env)) return J2({ error: "inchis" }, 403);
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const email = String(b.email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email) || email.length > 120) return J2({ error: "email" }, 400);
  const ip = req.headers.get("cf-connecting-ip") || "?";
  const ki = "ipp:" + ip + ":" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const n = +(await env.LIC.get(ki) || 0);
  if (n >= 5) return J2({ error: "prea_multe" }, 429);
  await env.LIC.put(ki, String(n + 1), { expirationTtl: 2 * 86400 });
  const ex = await kv.get(env, "prb:" + email);
  let l = ex ? await getLic(env, ex) : null;
  if (!l) {
    const cod = codNou();
    l = { cod, plan: "gratuit", perioada: null, stare: "activ", email, nume: String(b.nume || "").slice(0, 80), noutati: !!b.noutati, creat: nowIso(), probaPana: platiActive(env) ? new Date(Date.now() + PROBA.zile * 864e5).toISOString() : null, expira: "2099-12-31T21:00:00.000Z", dev: [], plati: [] };
    await putLic(env, l);
    await kv.put(env, "prb:" + email, cod);
  } else if (b.noutati && !l.noutati) {
    l.noutati = true;
    await putLic(env, l);
  }
  if (emailOn(env)) {
    const ok = await trimiteEmail(env, { to: email, ...mail.proba(l) });
    return J2({ ok, trimis: true, retrimis: !!ex });
  }
  if (ex) return J2({ error: "exista" }, 409);
  return J2({ ok: true, trimis: false, retrimis: false, cod: l.cod });
}
__name(proba, "proba");
function stare(env) {
  return J2({ activ: platiActive(env), proba: probaActiva(env), lansare: !!env.STRIPE_COUPON_LANSARE, configurat: { stripe: !!env.STRIPE_SECRET_KEY, webhook: !!env.STRIPE_WEBHOOK_SECRET, kv: !!env.LIC, oblio: oblioOk(env), spv: String(env.OBLIO_SPV || "") === "1", email: emailOn(env), tva: tva(env) }, preturi: Object.fromEntries(Object.entries(PLANS).filter(([k, p]) => !p.vechi).map(([k, p]) => [k, { m: p.m, y: p.y, citiri: p.citiri }])) });
}
__name(stare, "stare");
async function admin(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  if (!env.COD_TEST || normCod(b.code) !== normCod(env.COD_TEST)) return J2({ error: "cod" }, 401);
  switch (b.actiune) {
    case "cod": {
      if (!env.LIC) return J2({ error: "fara_kv" }, 503);
      const plan = PLANS[b.plan] && !PLANS[b.plan].vechi || b.plan === "gratuit" ? b.plan : "firma";
      const zile = Math.min(3660, Math.max(1, +b.zile || 30));
      const l = { cod: codNou(), plan, perioada: null, stare: "activ", manual: true, tester: !!b.tester, email: String(b.email || ""), nume: String(b.nume || ""), contact: String(b.contact || "").slice(0, 120), nota: String(b.nota || "").slice(0, 300), nelimitat: !!b.nelimitat, maxDev: Math.min(20, Math.max(1, +b.maxDev || 2)), dev: [], creat: nowIso(), expira: b.faraExpirare || plan === "gratuit" ? "2099-12-31T21:00:00.000Z" : new Date(Date.now() + zile * 864e5).toISOString(), ...plan === "gratuit" ? { probaPana: new Date(Date.now() + PROBA.zile * 864e5).toISOString() } : {}, plati: [] };
      await putLic(env, l);
      let trimis = false;
      if (b.trimite && l.email) trimis = await trimiteEmail(env, { to: l.email, ...plan === "gratuit" ? mail.proba(l) : { subiect: "Codul t\u0103u Adevio", html: cadru("Codul t\u0103u Adevio", `<p>Ai acces la Adevio ${esc2(PLANS[plan]?.nume || "")} p\xE2n\u0103 pe <b>${fmtData(l.expira)}</b>.</p>${cutieCod(l.cod)}${pasiActivare(l.cod)}`), text: "Codul t\u0103u Adevio: " + l.cod } });
      return J2({ ok: true, cod: l.cod, plan, expira: l.expira, trimis });
    }
    case "conturi": {
      if (!env.LIC) return J2({ error: "fara_kv" }, 503);
      const ks = [];
      let cur;
      do {
        const r = await env.LIC.list({ prefix: "lic:", cursor: cur, limit: 1e3 });
        ks.push(...r.keys);
        cur = r.list_complete ? null : r.cursor;
      } while (cur && ks.length < 1e4);
      const out = [];
      for (const k of ks) {
        const l = JSON.parse(await env.LIC.get(k.name) || "null");
        if (!l || l.manual || !l.email) continue;
        const ult = (l.dev || []).map((d) => d.ultim || "").sort().pop() || "";
        out.push({ cod: l.cod, email: l.email, nume: l.nume || "", plan: l.plan, planEf: planEfectiv(l), stare: l.stare, creat: l.creat, ultim: ult, dev: (l.dev || []).length, noutati: !!l.noutati, plati: (l.plati || []).length });
      }
      out.sort((a, b2) => String(b2.creat).localeCompare(String(a.creat)));
      return J2({ ok: true, conturi: out });
    }
    case "info": {
      const l = await getLic(env, b.cod);
      return J2(l ? { ok: true, lic: l } : { ok: false });
    }
    case "lista": {
      if (!env.LIC) return J2({ error: "fara_kv" }, 503);
      const ks = [];
      let cur;
      do {
        const r = await env.LIC.list({ prefix: "lic:", cursor: cur, limit: 1e3 });
        ks.push(...r.keys);
        cur = r.list_complete ? null : r.cursor;
      } while (cur && ks.length < 3e3);
      const out = [];
      for (const k of ks) {
        const l = JSON.parse(await env.LIC.get(k.name) || "null");
        if (!l) continue;
        if (b.doarManuale && !l.manual) continue;
        const pe = planEfectiv(l);
        const u = +(await env.LIC.get(cheieCitiri(l, pe)) || 0);
        const si = await info(env, l.cod).catch(() => null);
        out.push({ cod: l.cod, nume: l.nume || "", contact: l.contact || l.email || "", nota: l.nota || "", plan: l.plan, stare: l.stare, manual: !!l.manual, tester: !!l.tester, nelimitat: !!l.nelimitat, oblio: !!l.oblio, expira: l.expira, creat: l.creat, planEf: pe, maxDev: maxDev(l, pe), dev: l.dev || [], citiri: u, sync: si });
      }
      out.sort((a, b2) => String(b2.creat).localeCompare(String(a.creat)));
      return J2({ ok: true, coduri: out });
    }
    case "seteaza": {
      const l = await getLic(env, b.cod);
      if (!l) return J2({ ok: false });
      if (b.maxDev != null) l.maxDev = Math.min(20, Math.max(1, +b.maxDev || 1));
      if (b.nume != null) l.nume = String(b.nume).slice(0, 80);
      if (b.contact != null) l.contact = String(b.contact).slice(0, 120);
      if (b.nota != null) l.nota = String(b.nota).slice(0, 300);
      if (b.nelimitat != null) l.nelimitat = !!b.nelimitat;
      if (b.oblio != null) l.oblio = !!b.oblio;
      await putLic(env, l);
      return J2({ ok: true, lic: l });
    }
    case "scoateDev": {
      const l = await getLic(env, b.cod);
      if (!l) return J2({ ok: false });
      l.dev = (l.dev || []).filter((d) => d.id !== b.dev);
      await putLic(env, l);
      return J2({ ok: true, dev: l.dev });
    }
    case "probleme": {
      if (!env.LIC) return J2({ error: "fara_kv" }, 503);
      const r = await env.LIC.list({ prefix: "pb:", limit: 1e3 });
      const out = [];
      for (const k of r.keys.slice(-150)) out.push({ id: k.name, ...JSON.parse(await env.LIC.get(k.name) || "{}") });
      return J2({ ok: true, probleme: out.reverse() });
    }
    case "problemaRezolvata": {
      const t = await env.LIC.get(String(b.id || ""));
      if (!t) return J2({ ok: false });
      const o = JSON.parse(t);
      o.stare = b.redeschide ? "nou" : "rezolvat";
      await env.LIC.put(String(b.id), JSON.stringify(o), { expirationTtl: 730 * 86400 });
      return J2({ ok: true });
    }
    case "feedback": {
      if (!env.LIC) return J2({ error: "fara_kv" }, 503);
      const r = await env.LIC.list({ prefix: "fb:", limit: 1e3 });
      const out = [];
      for (const k of r.keys.slice(-150)) out.push(JSON.parse(await env.LIC.get(k.name) || "{}"));
      return J2({ ok: true, feedback: out.reverse() });
    }
    case "copii":
      return J2({ ok: true, copii: await copii(env, normCod(b.cod)) });
    case "copie": {
      const t = await copie(env, normCod(b.cod), String(b.zi || ""));
      return t ? new Response(t, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="adevio-' + normCod(b.cod) + "-" + String(b.zi || "") + '.json"' } }) : J2({ ok: false }, 404);
    }
    case "restaureaza":
      return J2({ ok: await restaureaza(env, normCod(b.cod), String(b.zi || "")) });
    case "blocheaza": {
      const l = await getLic(env, b.cod);
      if (!l) return J2({ ok: false });
      l.stare = b.deblocheaza ? "activ" : "blocat";
      await putLic(env, l);
      return J2({ ok: true, stare: l.stare });
    }
    case "tva": {
      if (!oblioOk(env)) return J2({ error: "fara_oblio" }, 503);
      return J2(await oblio(env, "GET", "nomenclature/vat_rates?cif=" + encodeURIComponent(env.OBLIO_CIF)));
    }
    case "serii": {
      if (!oblioOk(env)) return J2({ error: "fara_oblio" }, 503);
      return J2(await oblio(env, "GET", "nomenclature/series?cif=" + encodeURIComponent(env.OBLIO_CIF)));
    }
    case "email": {
      const ok = await trimiteEmail(env, { to: String(b.email || ""), subiect: "Test e-mail Adevio", html: cadru("Test reu\u0219it", "<p>Dac\u0103 vezi acest mesaj, trimiterea e-mailurilor din Adevio func\u021Bioneaz\u0103.</p>"), text: "Test reu\u0219it." });
      return J2({ ok });
    }
    case "previzualizare": {
      const l = { cod: "ADV-TEST-COD0-0000", plan: "pro", perioada: "m", expira: new Date(Date.now() + 30 * 864e5).toISOString(), email: "", nume: "Ion Popescu" };
      const f = { serie: "ADV", nr: "0001", link: SITE };
      const m = (mail[b.tip] || mail.bunVenit)(l, 48, f);
      return new Response(m.html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
  }
  return J2({ error: "actiune" }, 400);
}
__name(admin, "admin");
async function feedback(req, env) {
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
  }
  const stele = Math.round(+b.stele || 0);
  if (stele < 1 || stele > 5) return J2({ error: "stele" }, 400);
  const pro = String(b.pro || "").trim().slice(0, 3e3), contra = String(b.contra || "").trim().slice(0, 3e3), idei = String(b.idei || "").trim().slice(0, 3e3);
  const email = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(b.email || "").trim()) ? String(b.email).trim().slice(0, 120) : "";
  const nume = String(b.nume || "").trim().slice(0, 80), sursa = b.sursa === "app" ? "aplica\u021Bie" : "site", ver = String(b.versiune || "").slice(0, 20);
  if (String(b.web || "")) return J2({ ok: true });
  if (env.LIC) {
    const ip = req.headers.get("cf-connecting-ip") || "?";
    const k = "ipf:" + ip + ":" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const n = +(await env.LIC.get(k) || 0);
    if (n >= 10) return J2({ error: "prea_multe" }, 429);
    await env.LIC.put(k, String(n + 1), { expirationTtl: 2 * 86400 });
  }
  const plan = b.code ? (await auth(env, b.code)).plan || "" : "";
  const rec = { data: nowIso(), stele, pro, contra, idei, email, nume, sursa, ver, plan };
  if (env.LIC) await env.LIC.put("fb:" + Date.now() + ":" + Math.random().toString(36).slice(2, 6), JSON.stringify(rec), { expirationTtl: 730 * 86400 });
  const st = "\u2605".repeat(stele) + "\u2606".repeat(5 - stele);
  const bloc = /* @__PURE__ */ __name((t, v) => v ? `<p style="margin:14px 0 4px"><b>${t}</b></p><div style="white-space:pre-wrap;background:#f4f1ec;border-radius:10px;padding:10px">${esc2(v)}</div>` : "", "bloc");
  const html = cadru("Feedback nou: " + st, `<p style="font-size:26px;color:#f26b1d;margin:0">${st}</p><p class="m">${stele} din 5 \xB7 din ${sursa}${ver ? " (v" + esc2(ver) + ")" : ""}${plan ? " \xB7 pachet " + esc2(PLANS[plan]?.nume || plan) : ""}</p>${bloc("Ce \xEEi place", pro)}${bloc("Ce nu \xEEi place", contra)}${bloc("Ce ar vrea s\u0103 ad\u0103ug\u0103m", idei)}<p style="margin-top:16px">${email ? "De la: " + esc2(nume ? nume + " \xB7 " : "") + '<a href="mailto:' + esc2(email) + '">' + esc2(email) + "</a>. Apas\u0103 \u201ER\u0103spunde\u201D ca s\u0103-i scrii direct." : "F\u0103r\u0103 e-mail (nu se poate r\u0103spunde)."}</p>`);
  const to = env.FEEDBACK_TO || "contact@adevio.ro";
  let ok = false;
  if (emailOn(env)) {
    ok = await trimiteEmail(env, { to, replyTo: email || void 0, subiect: "Feedback " + st + " (" + sursa + ")" + (nume ? " \u2013 " + nume : ""), html, text: `${stele}/5 din ${sursa}
Place: ${pro}
Nu place: ${contra}
Idei: ${idei}
E-mail: ${email || "-"}` });
    if (!ok) console.log("feedback email");
  }
  console.log("feedback", stele, sursa, ok ? "trimis" : "salvat");
  if (!ok && !env.LIC) return J2({ error: "neconfigurat" }, 503);
  return J2({ ok: true });
}
__name(feedback, "feedback");

// cont-do.js
import { DurableObject } from "cloudflare:workers";
var BUC = 4e5;
var MAX2 = 24 * 1024 * 1024;
var zi2 = /* @__PURE__ */ __name(() => (/* @__PURE__ */ new Date()).toLocaleDateString("en-CA", { timeZone: "Europe/Bucharest" }), "zi");
var gol = /* @__PURE__ */ __name(() => ({ t: 0, recs: {}, dels: {} }), "gol");
var ContSync = class extends DurableObject {
  static {
    __name(this, "ContSync");
  }
  constructor(ctx, env) {
    super(ctx, env);
    this.D = null;
    this.cod = null;
    this.coada = Promise.resolve();
    this.rezumatLa = 0;
  }
  // toate operațiile unui cont trec pe rând
  rand(fn) {
    const p = this.coada.then(fn, fn);
    this.coada = p.catch(() => {
    });
    return p;
  }
  async citesteTxt() {
    const n = await this.ctx.storage.get("n");
    if (n == null) return null;
    if (!n) return "";
    const keys = Array.from({ length: n }, (_, i) => "d" + i);
    let txt = "";
    for (let i = 0; i < keys.length; i += 100) {
      const m = await this.ctx.storage.get(keys.slice(i, i + 100));
      for (const k of keys.slice(i, i + 100)) txt += m.get(k) || "";
    }
    return txt;
  }
  async scrieTxt(txt) {
    const n0 = await this.ctx.storage.get("n") || 0;
    const o = {};
    let n = 0;
    for (let i = 0; i < txt.length; i += BUC) o["d" + n++] = txt.slice(i, i + BUC);
    o.n = n;
    const ks = Object.keys(o);
    for (let i = 0; i < ks.length; i += 100) {
      const part = {};
      for (const k of ks.slice(i, i + 100)) part[k] = o[k];
      await this.ctx.storage.put(part);
    }
    if (n0 > n) await this.ctx.storage.delete(Array.from({ length: n0 - n }, (_, i) => "d" + (n + i)));
  }
  async incarca(cod) {
    this.cod = cod;
    if (this.D) return this.D;
    const txt = await this.citesteTxt();
    if (txt != null) {
      this.D = txt ? JSON.parse(txt) : gol();
      return this.D;
    }
    const raw = await this.env.LIC.get("sync:" + cod);
    this.D = raw ? JSON.parse(raw) : gol();
    await this.scrieTxt(raw || JSON.stringify(this.D));
    if (raw) {
      try {
        await this.env.LIC.put("sync:" + cod, raw, { expirationTtl: 30 * 86400 });
      } catch (e) {
        console.log("kv vechi", String(e));
      }
    }
    return this.D;
  }
  async rezumat(txt, fortat) {
    const now = Date.now();
    if (!fortat && now - this.rezumatLa < 5 * 6e4) return;
    this.rezumatLa = now;
    try {
      await this.env.LIC.put("synci:" + this.cod, JSON.stringify({ marime: txt.length, inregistrari: Object.keys(this.D.recs).length, ultima: this.D.t }));
    } catch (e) {
      console.log("rezumat", String(e));
    }
  }
  // copia zilei = cum erau datele la începutul zilei, înainte de prima modificare de azi
  async copieZi(txtVechi) {
    if (!txtVechi) return;
    const z = zi2();
    if (await this.ctx.storage.get("snapd") === z) return;
    await this.env.LIC.put("snap:" + this.cod + ":" + z, txtVechi, { expirationTtl: 8 * 86400 });
    await this.ctx.storage.put("snapd", z);
  }
  sync(cod, b) {
    return this.rand(async () => {
      const D = await this.incarca(cod);
      const now = Date.now();
      let schimbat = false;
      const vechi = JSON.stringify(D);
      for (const r of Array.isArray(b.recs) ? b.recs : []) {
        if (!r || !r.id || typeof r.id !== "string") continue;
        const cur = D.recs[r.id], t = +r._t || 0;
        const dl = D.dels[r.id];
        if (dl && dl.t >= t) continue;
        if (!cur || t >= (+cur._t || 0)) {
          D.recs[r.id] = { ...r, _s: now };
          if (dl) delete D.dels[r.id];
          schimbat = true;
        }
      }
      for (const x of Array.isArray(b.del) ? b.del : []) {
        const id = String(x && x.id || ""), t = +(x && x.t) || now;
        if (!id) continue;
        const cur = D.recs[id];
        if (!cur || (+cur._t || 0) <= t) {
          delete D.recs[id];
          D.dels[id] = { t, s: now };
          schimbat = true;
        }
      }
      for (const [id, v] of Object.entries(D.dels)) if (now - (v.s || 0) > 120 * 864e5) delete D.dels[id];
      if (schimbat) {
        D.t = now;
        const txt = JSON.stringify(D);
        if (txt.length > MAX2) {
          this.D = JSON.parse(vechi);
          return { error: "prea_mare", marime: txt.length, _status: 413 };
        }
        await this.scrieTxt(txt);
        try {
          await this.copieZi(vechi === JSON.stringify(gol()) ? "" : vechi);
        } catch (e) {
          console.log("copie", String(e));
        }
        await this.rezumat(txt);
      }
      const since = +b.since || 0;
      return { ok: true, t: now, recs: Object.values(D.recs).filter((r) => (r._s || 0) > since), del: Object.entries(D.dels).filter(([, v]) => (v.s || 0) > since).map(([id, v]) => ({ id, t: v.t })), total: Object.keys(D.recs).length };
    });
  }
  sterge(cod) {
    return this.rand(async () => {
      this.cod = cod;
      await this.ctx.storage.deleteAll();
      this.D = gol();
      await this.scrieTxt(JSON.stringify(this.D));
      await this.env.LIC.delete("sync:" + cod);
      await this.env.LIC.delete("synci:" + cod);
      await this.env.LIC.delete("snapd:" + cod);
      const l = await this.env.LIC.list({ prefix: "snap:" + cod + ":" });
      for (const k of l.keys) await this.env.LIC.delete(k.name);
      return { ok: true };
    });
  }
  // readuce copia unei zile (sau „inainte” = starea de dinaintea ultimei readuceri); cu pastreaza=true, starea de acum se păstrează întâi ca „inainte”
  restaureaza(cod, z, pastreaza) {
    return this.rand(async () => {
      const D0 = await this.incarca(cod);
      const t = await this.env.LIC.get("snap:" + cod + ":" + z);
      if (!t) return { ok: false };
      if (pastreaza) await this.env.LIC.put("snap:" + cod + ":inainte", JSON.stringify(D0), { expirationTtl: 8 * 86400 });
      const D = JSON.parse(t), now = Date.now();
      for (const r of Object.values(D.recs)) {
        r._s = now;
        r._t = Math.max(+r._t || 0, now);
      }
      for (const id of Object.keys(D0.recs)) if (!D.recs[id]) D.dels[id] = { t: now, s: now };
      D.t = now;
      this.D = D;
      const txt = JSON.stringify(D);
      await this.scrieTxt(txt);
      await this.rezumat(txt, true);
      return { ok: true };
    });
  }
  info(cod) {
    return this.rand(async () => {
      const D = await this.incarca(cod);
      return { marime: JSON.stringify(D).length, inregistrari: Object.keys(D.recs).length, ultima: D.t };
    });
  }
};

// oblio.js
var J3 = /* @__PURE__ */ __name((o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }), "J");
var API = "https://www.oblio.eu/api";
var curat = /* @__PURE__ */ __name((s, n = 200) => String(s == null ? "" : s).trim().slice(0, n), "curat");
async function cine2(env, b) {
  const a = await auth(env, b.code);
  if (!a.ok) return { err: J3({ ok: false, motiv: a.motiv || "cod" }, 401) };
  const l = a.lic;
  if (!l) return { err: J3({ ok: false, motiv: "cod" }, 401) };
  if (l.stare === "blocat") return { err: J3({ ok: false, motiv: "blocat" }, 403) };
  if (!(l.dev || []).some((d) => d.id === String(b.dev || ""))) return { err: J3({ ok: false, motiv: "dispozitiv" }, 403) };
  if (!l.oblio) return { err: J3({ ok: false, motiv: "inactiv" }, 403) };
  return { l };
}
__name(cine2, "cine");
var cheie2 = /* @__PURE__ */ __name((l) => "oblio:" + l.cod, "cheie");
async function cfg(env, l) {
  const t = await env.LIC.get(cheie2(l));
  return t ? JSON.parse(t) : null;
}
__name(cfg, "cfg");
async function token(env, c, nou) {
  const kt = "oblio_t:" + c.email;
  if (!nou) {
    const t = await env.LIC.get(kt);
    if (t) return t;
  }
  const r = await fetch(API + "/authorize/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: c.email, client_secret: c.secret }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("autentificare");
  await env.LIC.put(kt, d.access_token, { expirationTtl: Math.max(60, (+d.expires_in || 3600) - 300) });
  return d.access_token;
}
__name(token, "token");
async function cere(env, c, metoda, cale, corp) {
  for (let i = 0; i < 2; i++) {
    const t = await token(env, c, i > 0);
    const r = await fetch(API + cale, { method: metoda, headers: { authorization: "Bearer " + t, "content-type": "application/json" }, body: corp ? JSON.stringify(corp) : void 0 });
    if (r.status === 401 && i === 0) continue;
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok && (d.status == null || d.status === 200), status: r.status, d };
  }
}
__name(cere, "cere");
var mesaj = /* @__PURE__ */ __name((x) => curat(x?.d?.statusMessage || x?.d?.message || "Eroare Oblio " + (x?.status || ""), 300), "mesaj");
async function oblio2(req, env) {
  if (req.method !== "POST") return J3({ error: "metoda" }, 405);
  let b = {};
  try {
    b = await req.json();
  } catch (e) {
    return J3({ error: "json" }, 400);
  }
  const w = await cine2(env, b);
  if (w.err) return w.err;
  const l = w.l;
  try {
    switch (b.actiune) {
      case "stare": {
        const c = await cfg(env, l);
        return J3({ ok: true, conectat: !!c, email: c ? c.email.replace(/^(.).*(@.*)$/, "$1\u2022\u2022\u2022$2") : "", cif: c?.cif || "", serie: c?.serie || "", spvAuto: !!c?.spvAuto, serii: c?.serii || [] });
      }
      case "conecteaza": {
        const c = { email: curat(b.email, 120), secret: curat(b.secret, 200), cif: curat(b.cif, 20).replace(/^RO/i, "").replace(/\s/g, "") };
        if (!c.email || !c.secret || !c.cif) return J3({ ok: false, mesaj: "Completeaz\u0103 e-mailul, cheia \u0219i CIF-ul firmei." }, 400);
        try {
          await token(env, c, true);
        } catch (e) {
          return J3({ ok: false, mesaj: "Oblio nu a acceptat e-mailul sau cheia. Verific\u0103-le \xEEn Oblio, la Set\u0103ri \u2192 Date cont." }, 400);
        }
        const s = await cere(env, c, "GET", "/nomenclature/series?cif=" + encodeURIComponent(c.cif));
        if (!s.ok) return J3({ ok: false, mesaj: "Conectarea a mers, dar Oblio nu g\u0103se\u0219te firma cu CIF " + c.cif + ": " + mesaj(s) }, 400);
        const serii = (s.d.data || []).filter((x) => !x.type || /factur/i.test(x.type)).map((x) => ({ nume: curat(x.name, 20), urm: x.next || "" }));
        const v = await cere(env, c, "GET", "/nomenclature/vat_rates?cif=" + encodeURIComponent(c.cif));
        c.tva = (v.ok ? v.d.data || [] : []).map((x) => ({ nume: curat(x.name, 40), p: +x.percent || 0, implicit: !!x.default }));
        c.serii = serii;
        c.serie = serii[0]?.nume || "";
        c.spvAuto = false;
        await env.LIC.put(cheie2(l), JSON.stringify(c));
        return J3({ ok: true, serii, serie: c.serie });
      }
      case "seteaza": {
        const c = await cfg(env, l);
        if (!c) return J3({ ok: false }, 400);
        if (b.serie != null) c.serie = curat(b.serie, 20);
        if (b.spvAuto != null) c.spvAuto = !!b.spvAuto;
        await env.LIC.put(cheie2(l), JSON.stringify(c));
        return J3({ ok: true });
      }
      case "deconecteaza": {
        await env.LIC.delete(cheie2(l));
        return J3({ ok: true });
      }
      case "trimite": {
        const c = await cfg(env, l);
        if (!c) return J3({ ok: false, mesaj: "Oblio nu e conectat." }, 400);
        const f = b.factura || {};
        if (!Array.isArray(f.products) || !f.products.length || !f.client?.name) return J3({ ok: false, mesaj: "Factura nu are client sau produse." }, 400);
        const tva2 = c.tva || [];
        const nume = /* @__PURE__ */ __name((p) => {
          const g = tva2.find((x) => Math.abs(x.p - p) < 0.01);
          return g ? g.nume : (tva2.find((x) => x.implicit) || {}).nume;
        }, "nume");
        const corp = {
          cif: c.cif,
          seriesName: c.serie,
          issueDate: curat(f.issueDate, 10) || void 0,
          dueDate: curat(f.dueDate, 10) || void 0,
          language: "RO",
          precision: 2,
          currency: "RON",
          client: { name: curat(f.client.name, 200), cif: curat(f.client.cif, 30), rc: curat(f.client.rc, 40), code: curat(f.client.code, 30), address: curat(f.client.address, 200), city: curat(f.client.city, 80), state: curat(f.client.state, 80), country: "Romania", email: curat(f.client.email, 120), phone: curat(f.client.phone, 40), vatPayer: f.client.vatPayer ? 1 : 0, save: 1 },
          products: f.products.slice(0, 200).map((p) => ({ name: curat(p.name, 250), measuringUnit: curat(p.measuringUnit || "buc", 20), quantity: +p.quantity || 1, price: +p.price || 0, currency: "RON", vatIncluded: 0, vatPercentage: +p.vatPercentage || 0, vatName: nume(+p.vatPercentage || 0), productType: p.serviciu ? "Serviciu" : void 0, save: 0 })),
          mentions: curat(f.mentions, 500) || void 0,
          idempotencyKey: curat(f.id, 60) || void 0
        };
        const r = await cere(env, c, "POST", "/docs/invoice", corp);
        if (!r.ok) return J3({ ok: false, mesaj: mesaj(r) }, 400);
        const d = r.d.data || {};
        let spv = null;
        if (c.spvAuto) {
          const s = await cere(env, c, "POST", "/docs/einvoice", { cif: c.cif, seriesName: d.seriesName, number: d.number });
          spv = s.ok ? s.d.data || {} : { eroare: mesaj(s) };
        }
        return J3({ ok: true, serie: d.seriesName, numar: d.number, link: d.link, spv });
      }
      case "spv": {
        const c = await cfg(env, l);
        if (!c) return J3({ ok: false, mesaj: "Oblio nu e conectat." }, 400);
        const s = await cere(env, c, "POST", "/docs/einvoice", { cif: c.cif, seriesName: curat(b.serie, 20), number: curat(b.numar, 20) });
        if (!s.ok) return J3({ ok: false, mesaj: mesaj(s) }, 400);
        return J3({ ok: true, spv: s.d.data || {} });
      }
    }
  } catch (e) {
    return J3({ ok: false, mesaj: "Nu am putut vorbi cu Oblio acum. \xCEncearc\u0103 din nou." }, 502);
  }
  return J3({ error: "actiune" }, 400);
}
__name(oblio2, "oblio");

// worker.js
var J4 = /* @__PURE__ */ __name((o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }), "J");
var MODEL = "claude-sonnet-5-5";
var MODEL_IEFTIN = "claude-haiku-5-5";
var PRET = { "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5] };
async function apel(env, model, content) {
  const t0 = Date.now();
  let r;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 16e3, messages: [{ role: "user", content }] }) });
  } catch (e) {
    return { ok: false, status: 0, detail: String(e), text: "", ms: Date.now() - t0, cost: 0 };
  }
  let d = {};
  try {
    d = await r.json();
  } catch (e) {
  }
  const u = d.usage || {}, p = PRET[model] || [0, 0], usd = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1]) / 1e6;
  return { ok: r.ok, status: r.status, detail: d?.error?.message || "", text: (d.content || []).filter((c) => c.type === "text").map((c) => c.text).join(""), ms: Date.now() - t0, cost: { usd: +usd.toFixed(5), intrare: u.input_tokens || 0, iesire: u.output_tokens || 0 } };
}
__name(apel, "apel");
function paginiPdf(b64) {
  try {
    const t = atob(String(b64 || ""));
    const m = t.match(/\/Type\s*\/Page(?!s)/g);
    return m ? m.length : 1;
  } catch (e) {
    return 1;
  }
}
__name(paginiPdf, "paginiPdf");
function verificaBon(text) {
  let o = null;
  try {
    const t = String(text || "").replace(/```json|```/g, "");
    o = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  } catch (e) {
    return { bun: false, motiv: "format" };
  }
  const L = Array.isArray(o.linii) ? o.linii : [];
  if (!L.length) return { bun: false, motiv: "fara_produse" };
  if (L.some((l) => l.pret_unitar == null || l.sigur === false)) return { bun: false, motiv: "nesigur", linii: L.length };
  const tot = Number(o.total);
  if (!isFinite(tot) || tot <= 0) return { bun: false, motiv: "fara_total", linii: L.length };
  const cu = o.preturi_cu_tva !== false;
  const suma = L.reduce((s, l) => {
    const v = (Number(l.cantitate) || 1) * (Number(l.pret_unitar) || 0);
    return s + (cu ? v : v * (1 + (Number(l.cota_tva) || 21) / 100));
  }, 0);
  const dif = Math.abs(suma - tot);
  return { bun: dif <= Math.max(1, tot * 0.01), motiv: "total", linii: L.length, suma: +suma.toFixed(2), total: tot, dif: +dif.toFixed(2) };
}
__name(verificaBon, "verificaBon");
var worker_default = {
  async email(message, env) {
    try {
      await emailPrimit(message, env);
    } catch (e) {
      console.log("email", String(e));
    }
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/") && (req.method === "GET" || req.method === "HEAD")) {
      const gazda = url.hostname, ok = gazda === "adevio.ro" || gazda === "localhost" || gazda === "127.0.0.1" || url.pathname.startsWith("/app/") || url.pathname === "/app";
      let cale = url.pathname;
      if (cale === "/index.html") cale = "/";
      else if (cale === "/app/index.html") cale = "/app/";
      else if (/^\/(?:ghid\/)?[a-z0-9-]+\.html$/.test(cale) && !/^\/(404|admin)\.html$/.test(cale)) cale = cale.slice(0, -5);
      if (!ok || cale !== url.pathname || gazda === "adevio.ro" && url.protocol === "http:") {
        const dest = (ok ? url.origin.replace(/^http:/, "https:") : "https://adevio.ro") + cale + url.search;
        return Response.redirect(dest, 301);
      }
    }
    if (url.pathname === "/api/ai/stare") return J4({ server: true, cod_test_setat: !!env.COD_TEST, cheie_setata: !!env.ANTHROPIC_API_KEY, model: MODEL, ieftin: MODEL_IEFTIN, mod: String(env.AI_MOD || "sonnet") });
    if (url.pathname === "/api/ai/test") {
      if (!env.COD_TEST || String(url.searchParams.get("cod") || "").trim() !== String(env.COD_TEST).trim()) return J4({ ok: false, pas: "cod", mesaj: "Codul din adres\u0103 nu se potrive\u0219te cu COD_TEST." }, 401);
      try {
        const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": env.ANTHROPIC_API_KEY || "", "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: MODEL, max_tokens: 10, messages: [{ role: "user", content: "R\u0103spunde doar: OK" }] }) });
        let d = {};
        try {
          d = await r.json();
        } catch (e) {
        }
        return J4({ ok: r.ok, pas: "claude", status: r.status, raspuns: r.ok ? (d.content || []).map((c) => c.text || "").join("") : "", eroare: d?.error?.type || "", mesaj: d?.error?.message || "" }, r.ok ? 200 : 502);
      } catch (e) {
        return J4({ ok: false, pas: "retea", mesaj: String(e) }, 502);
      }
    }
    if (url.pathname === "/api/sync" || url.pathname === "/api/sync/sterge" || url.pathname === "/api/problema" || url.pathname === "/api/cont" || url.pathname === "/api/oblio") {
      if (req.method !== "POST") return J4({ error: "metoda" }, 405);
      try {
        if (url.pathname === "/api/sync") return await sync(req, env);
        if (url.pathname === "/api/sync/sterge") return await sterge(req, env);
        if (url.pathname === "/api/cont") return await cont(req, env);
        if (url.pathname === "/api/oblio") return await oblio2(req, env);
        return await problema(req, env);
      } catch (e) {
        console.log("sync", String(e));
        return J4({ error: "server", detail: String(e.message || e).slice(0, 200) }, 502);
      }
    }
    if (url.pathname.startsWith("/api/plata/") || url.pathname === "/api/licenta" || url.pathname === "/api/proba" || url.pathname.startsWith("/api/feedback")) {
      const r = url.pathname;
      try {
        if (r === "/api/plata/stare") return stare(env);
        if (r === "/api/feedback/lista") {
          let b = {};
          try {
            b = await req.json();
          } catch (e) {
          }
          if (!env.COD_TEST || String(b.code || "").trim() !== String(env.COD_TEST).trim() || !env.LIC) return J4({ error: "cod" }, 401);
          const l = await env.LIC.list({ prefix: "fb:", limit: 200 });
          const out = [];
          for (const k of l.keys.slice(-100)) out.push(JSON.parse(await env.LIC.get(k.name) || "{}"));
          return J4({ feedback: out.reverse() });
        }
        if (req.method !== "POST" && r !== "/api/plata/sesiune") return J4({ error: "metoda" }, 405);
        if (r === "/api/plata/webhook") return await webhook(req, env);
        if (r === "/api/plata/checkout") return await checkout(req, env);
        if (r === "/api/plata/sesiune") return await sesiune(url, env);
        if (r === "/api/plata/portal") return await portal(req, env);
        if (r === "/api/plata/opreste") return await opreste(req, env, false);
        if (r === "/api/plata/reporneste") return await opreste(req, env, true);
        if (r === "/api/plata/admin") return await admin(req, env);
        if (r === "/api/licenta") return await licenta(req, env);
        if (r === "/api/proba") return await proba(req, env);
        if (r === "/api/feedback") return await feedback(req, env);
      } catch (e) {
        console.log("plata", r, String(e));
        return J4({ error: "server", detail: String(e.message || e).slice(0, 200) }, 502);
      }
      return J4({ error: "necunoscut" }, 404);
    }
    if (url.pathname === "/api/anaf/cui" || url.pathname === "/api/anaf/valid") {
      if (req.method !== "POST") return J4({ error: "metoda" }, 405);
      let b;
      try {
        b = await req.json();
      } catch (e) {
        return J4({ error: "cerere" }, 400);
      }
      if (!(await auth(env, b.code)).ok) return J4({ error: "cod" }, 401);
      const H = { "user-agent": "Adevio/1.0 (+https://adevio.ro)", "accept": "application/json" };
      if (url.pathname === "/api/anaf/cui") {
        const cui = String(b.cui || "").replace(/\D/g, "");
        if (!cui || cui.length > 10) return J4({ error: "cui" }, 400);
        let r2;
        try {
          r2 = await fetch("https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva", { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify([{ cui: +cui, data: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) }]) });
        } catch (e) {
          return J4({ error: "retea", detail: String(e) }, 502);
        }
        const t2 = await r2.text();
        let d2 = null;
        try {
          d2 = JSON.parse(t2);
        } catch (e) {
        }
        console.log("anaf cui", r2.status);
        if (!r2.ok || !d2) return J4({ error: "anaf", status: r2.status, detail: t2.slice(0, 200) }, 502);
        const f = (d2.found || [])[0];
        if (!f) return J4({ found: false });
        const g = f.date_generale || {}, a = f.adresa_sediu_social || {}, v = f.inregistrare_scop_Tva || {};
        const strada = [a.sdenumire_Strada, a.snumar_Strada ? "nr. " + a.snumar_Strada : "", a.sdetalii_Adresa].filter((x) => String(x || "").trim()).join(", ");
        return J4({ found: true, cui: String(g.cui || cui), nume: g.denumire || "", regcom: g.nrRegCom || "", adresa: g.adresa || "", strada, localitate: a.sdenumire_Localitate || "", judet: a.sdenumire_Judet || "", judetCod: a.scod_JudetAuto || "", codPostal: a.scod_Postal || g.codPostal || "", tel: g.telefon || "", tva: !!v.scpTVA, efactura: !!g.statusRO_e_Factura, stare: g.stare_inregistrare || "" });
      }
      const xml = String(b.xml || "");
      if (!xml || xml.length > 2e6) return J4({ error: "xml" }, 400);
      let r;
      try {
        r = await fetch("https://webservicesp.anaf.ro/prod/FCTEL/rest/validare/FACT1", { method: "POST", headers: { ...H, "content-type": "text/plain" }, body: xml });
      } catch (e) {
        return J4({ error: "retea", detail: String(e) }, 502);
      }
      const t = await r.text();
      let d = null;
      try {
        d = JSON.parse(t);
      } catch (e) {
      }
      console.log("anaf valid", r.status);
      if (!r.ok || !d) return J4({ error: "anaf", status: r.status, detail: t.slice(0, 300) }, 502);
      return J4({ stare: d.stare || "", mesaje: (d.Messages || d.messages || []).map((m) => m.message || m.mesaj || JSON.stringify(m)), trace: d.trace_id || "" });
    }
    if (url.pathname === "/api/ai") {
      if (req.method !== "POST") return J4({ error: "metoda" }, 405);
      let b;
      try {
        b = await req.json();
      } catch (e) {
        return J4({ error: "cerere" }, 400);
      }
      if (!env.COD_TEST && !env.LIC) return J4({ error: "lipsa_cod_server" }, 500);
      if (!env.ANTHROPIC_API_KEY) return J4({ error: "lipsa_cheie_server" }, 500);
      const A = await auth(env, b.code);
      if (!A.ok) return J4({ error: A.motiv === "expirat" ? "expirat" : "cod" }, A.motiv === "expirat" ? 402 : 401);
      const U = await citiri(env, A);
      const imgs = Array.isArray(b.images) ? b.images.slice(0, 4) : [];
      const nCit = Math.max(1, imgs.reduce((s, i) => s + (i.media_type === "application/pdf" ? Math.max(1, Math.ceil(paginiPdf(i.data) / 3)) : 1), 0));
      if (A.limita != null && U.folosite + nCit > A.limita + U.extra) return J4({ error: "limita", citiri: U, plan: A.plan, necesare: nCit }, 429);
      const size = imgs.reduce((s, i) => s + String(i.data || "").length, 0);
      if (size > 9e6) return J4({ error: "mare" }, 413);
      const content = [...imgs.map((i) => i.media_type === "application/pdf" ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: String(i.data || "") } } : { type: "image", source: { type: "base64", media_type: /^image\/(jpeg|png|webp|gif)$/.test(i.media_type) ? i.media_type : "image/jpeg", data: String(i.data || "") } }), { type: "text", text: String(b.prompt || "").slice(0, 9e4) }];
      const bon = b.tip === "bon";
      if (bon && b.compara && A.plan === "test") {
        const [x, y] = await Promise.all([apel(env, MODEL, content), apel(env, MODEL_IEFTIN, content)]);
        if (!x.ok && !y.ok) return J4({ error: "ai", status: x.status, detail: x.detail }, 502);
        const vx = verificaBon(x.text), vy = verificaBon(y.text);
        try {
          await numara(env, A, nCit);
        } catch (e) {
        }
        return J4({ text: x.ok ? x.text : y.text, model: x.ok ? MODEL : MODEL_IEFTIN, comparatie: [{ model: MODEL, nume: "Sonnet (acum)", ok: x.ok, text: x.text, ms: x.ms, cost: x.cost, verif: vx }, { model: MODEL_IEFTIN, nume: "Haiku (mai ieftin)", ok: y.ok, text: y.text, ms: y.ms, cost: y.cost, verif: vy, arTrimiteLaSonnet: !vy.bun }] });
      }
      const auto = String(env.AI_MOD || "sonnet") === "auto" && bon;
      let r = await apel(env, auto ? MODEL_IEFTIN : MODEL, content), folosit = auto ? MODEL_IEFTIN : MODEL, recitit = false;
      if (auto && (!r.ok || !verificaBon(r.text).bun)) {
        const r2 = await apel(env, MODEL, content);
        if (r2.ok || !r.ok) {
          r = r2;
          folosit = MODEL;
          recitit = true;
        }
      }
      console.log("ai", folosit, recitit ? "recitit" : "", r.status, size, r.cost);
      if (!r.ok) return J4({ error: "ai", status: r.status, detail: r.detail }, 502);
      const text = r.text;
      try {
        await numara(env, A, nCit);
      } catch (e) {
        console.log("numara", String(e));
      }
      return J4({ text, model: folosit, recitit, citiri: A.limita != null ? { ...U, folosite: U.folosite + nCit } : null });
    }
    return env.ASSETS.fetch(req);
  }
};

// ../../../tmp/claude-0/s/294421750847/scratchpad/wr/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../tmp/claude-0/s/294421750847/scratchpad/wr/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-yDjTxD/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = worker_default;

// ../../../tmp/claude-0/s/294421750847/scratchpad/wr/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-yDjTxD/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  ContSync,
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=worker.js.map
