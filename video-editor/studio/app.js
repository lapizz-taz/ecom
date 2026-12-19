// Reel Studio: paste a product link, get 50 reels. Super Admin runs it; clients watch and download.
const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
let ME = null, BRAND = "Reel Studio", PAY_NOTE = "", timer = null;

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (v, cur = "BDT") => v == null ? "" : (cur === "BDT" || !cur ? "৳" : cur + " ") + Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
const date = t => t ? new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
const ago = t => { const s = Date.now() / 1000 - t; return s < 3600 ? Math.max(1, Math.round(s / 60)) + " min ago" : s < 86400 ? Math.round(s / 3600) + " h ago" : date(t); };

async function api(path, opts = {}) {
  if (opts.body && typeof opts.body !== "string") { opts.body = JSON.stringify(opts.body); opts.headers = { "Content-Type": "application/json" }; }
  const r = await fetch(path, { credentials: "same-origin", ...opts });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.endsWith("/me")) { ME = null; location.hash = "#login"; }
  if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : (j.detail?.[0]?.msg || "Something went wrong"));
  return j;
}
const post = (p, b) => api(p, { method: "POST", body: b || {} });
const patch = (p, b) => api(p, { method: "PATCH", body: b });
const del = p => api(p, { method: "DELETE" });

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(t._t); t._t = setTimeout(() => t.hidden = true, 2600);
}
function modal(html, cls = "") {
  const d = $("#modal"), b = $(".modal-body", d);
  b.className = "modal-body " + cls; b.innerHTML = html; d.showModal();
  d.onclick = e => { if (e.target === d) close(); };
  const close = () => { d.close(); b.innerHTML = ""; };
  b.querySelectorAll("[data-close]").forEach(x => x.onclick = close);
  return { el: b, close };
}
function form(el, fn) {
  el.onsubmit = async e => {
    e.preventDefault();
    const btn = el.querySelector("button[type=submit]"), err = el.querySelector(".err");
    if (err) err.textContent = ""; if (btn) btn.disabled = true;
    try { await fn(Object.fromEntries(new FormData(el))); }
    catch (x) { if (err) err.textContent = x.message; else toast(x.message); }
    finally { if (btn) btn.disabled = false; }
  };
}

// ---------------- routing ----------------
async function route() {
  clearTimeout(timer);
  const me = await api("/api/r/me").catch(() => ({}));
  ME = me.user; BRAND = me.brand || BRAND; PAY_NOTE = me.pay_note || "";
  document.title = BRAND; $(".brand-name").textContent = BRAND;
  const [page, id] = location.hash.slice(1).split("/");
  if (me.setup_needed) return setup();
  if (!ME) return login();
  shell(page || "home");
  const admin = ME.role === "admin";
  if (page === "project") return project(+id);
  if (page === "clients" && admin) return clients();
  if (page === "client" && admin) return client(+id);
  if (page === "plans") return admin ? plansAdmin() : plansClient();
  if (page === "settings" && admin) return settings();
  if (page === "account") return account();
  return admin ? homeAdmin() : homeClient();
}
addEventListener("hashchange", route);

function shell(page) {
  $(".top").hidden = false;
  const links = ME.role === "admin"
    ? [["home", "Reels"], ["clients", "Clients"], ["plans", "Plans"], ["settings", "Settings"], ["editor", "Video editor"]]
    : [["home", "My reels"], ["plans", "Plans"], ["account", "Account"]];
  $(".nav").innerHTML = links.map(([k, t]) => k === "editor"
    ? `<a href="/editor/">${t}</a>` : `<a href="#${k}" class="${page === k || (page === "project" && k === "home") || (page === "client" && k === "clients") ? "on" : ""}">${t}</a>`).join("");
  $(".who-name").textContent = ME.name || ME.email;
  $("#logout").onclick = async () => { await post("/api/r/logout"); location.hash = "#login"; route(); };
}

// ---------------- sign-in ----------------
function authPage(title, sub, fields, button) {
  $(".top").hidden = true;
  view.innerHTML = `<div class="auth"><form class="card">
    <span class="mark" style="display:block;width:30px;height:30px"></span>
    <h1>${title}</h1><p>${sub}</p>${fields}<div class="err"></div>
    <button type="submit" style="width:100%;margin-top:4px">${button}</button></form></div>`;
  return $("form", view);
}
function setup() {
  form(authPage("Set up " + esc(BRAND), "Create the Super Admin account. Only you can make clients and reels.",
    `<div class="field"><label>Your name</label><input name="name" autocomplete="name"></div>
     <div class="field"><label>E-mail</label><input name="email" type="email" required autocomplete="email"></div>
     <div class="field"><label>Password</label><input name="password" type="password" minlength="8" required autocomplete="new-password"><div class="hint">At least 8 characters.</div></div>`,
    "Create Super Admin"), async v => { await post("/api/r/setup", v); location.hash = "#home"; route(); });
}
function login() {
  form(authPage("Sign in", "Your reels, ready to post.",
    `<div class="field"><label>E-mail</label><input name="email" type="email" required autocomplete="email"></div>
     <div class="field"><label>Password</label><input name="password" type="password" required autocomplete="current-password"></div>`,
    "Sign in"), async v => { await post("/api/r/login", v); location.hash = "#home"; route(); });
}

// ---------------- admin home ----------------
const STATUS = { new: "Waiting", fetching: "Reading the site", writing: "Writing scripts", ai_clips: "MetaMuse clips", rendering: "Making videos", done: "Ready", error: "Failed" };
function progress(p) {
  const c = p.counts || {}, total = Object.values(c).reduce((a, b) => a + b, 0) || p.count, done = (c.done || 0) + (c.error || 0);
  return { total, done: c.done || 0, pct: p.status === "done" ? 100 : Math.round(100 * done / Math.max(1, total)) };
}
function tagFor(p) {
  const cls = p.status === "done" ? "done" : p.status === "error" ? "error" : "work";
  return `<span class="tag ${cls}">${STATUS[p.status] || p.status}</span>`;
}
function projCard(p) {
  const pr = progress(p), img = p.poster || (p.product?.images || [])[0];
  return `<a class="proj" href="#project/${p.id}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<div class="ph"></div>`}
    <div style="flex:1;min-width:0"><div class="t">${esc(p.title || p.url)}</div>
    <div class="meta">${ME.role === "admin" ? esc(p.client_company || p.client_name || "No client") + " · " : ""}${pr.done} of ${pr.total} reels · ${ago(p.created)}</div>
    <div style="margin-top:8px">${tagFor(p)}</div>${p.status !== "done" && p.status !== "error" ? `<div class="bar"><i style="width:${pr.pct}%"></i></div>` : ""}</div></a>`;
}
async function homeAdmin() {
  const [o, projects, cl] = await Promise.all([api("/api/r/overview"), api("/api/r/projects"), api("/api/r/clients")]);
  view.innerHTML = `<div class="stack">
    <div class="stats">
      <div class="stat"><b>${o.reels}</b><span>Reels made</span></div>
      <div class="stat"><b>${o.queued}</b><span>In the queue</span></div>
      <div class="stat"><b>${o.clients}</b><span>Clients</span></div>
      <div class="stat"><b>${o.paying}</b><span>Paying now</span></div>
      <div class="stat"><b>${money(o.month_income)}</b><span>Income, 30 days</span></div>
    </div>
    <form class="card new" id="newp">
      <h2>Make reels from a product link</h2>
      <p class="lead">Paste a product page from Shopify, WooCommerce or any shop. We read the product, its photos and the shop, write the scripts and make the videos${o.muse ? " with MetaMuse" : ""}.</p>
      <div class="paste"><input name="url" placeholder="https://yourshop.com/products/…" required><button type="submit">Make reels</button></div>
      <div class="grid4" style="margin-top:12px">
        <div><label>For client</label><select name="client_id"><option value="">No client yet</option>${cl.map(c => `<option value="${c.id}">${esc(c.company || c.name || c.email)}</option>`).join("")}</select></div>
        <div><label>Language</label><select name="lang"><option value="en">English</option><option value="banglish">Banglish</option><option value="bn">Bangla</option></select></div>
        <div><label>Shape</label><select name="aspect"><option value="9:16">9:16 Reels, TikTok</option><option value="4:5">4:5 Feed</option><option value="1:1">1:1 Square</option><option value="16:9">16:9 YouTube</option></select></div>
        <div><label>Reels</label><input name="count" type="number" min="1" max="100" value="50"></div>
      </div>
      <div class="err" style="margin-top:8px"></div>
      ${!o.muse ? `<div class="hint">MetaMuse is not connected, so reels use the product's own photos with camera moves. Connect it in <a href="#settings">Settings</a>.</div>` : ""}
      ${!o.claude ? `<div class="hint">Scripts come from the built-in writer. Add a Claude key in Settings for scripts written for each product.</div>` : ""}
    </form>
    <div class="row between"><h2 style="margin:0">Products</h2><span class="mute">${projects.length}</span></div>
    ${projects.length ? `<div class="projects">${projects.map(projCard).join("")}</div>` : `<div class="card empty">Paste your first product link above.</div>`}
  </div>`;
  form($("#newp"), async v => {
    const r = await post("/api/r/projects", { url: v.url, client_id: v.client_id ? +v.client_id : null, lang: v.lang, aspect: v.aspect, count: +v.count || 50 });
    location.hash = "#project/" + r.id;
  });
  if (projects.some(p => !["done", "error"].includes(p.status))) timer = setTimeout(route, 4000);
}

// ---------------- client home ----------------
function paywall() {
  return `<div class="card paywall"><div><b>Your reels are ready to watch.</b><div class="mute" style="margin-top:4px">Downloads open with a subscription. ${esc(PAY_NOTE)}</div></div>
    <a href="#plans"><button>See plans</button></a></div>`;
}
async function homeClient() {
  const projects = await api("/api/r/projects");
  const s = ME.subscription;
  view.innerHTML = `<div class="stack">
    <div class="row between"><h1>My reels</h1>${s ? `<span class="tag paid">${esc(s.plan)} until ${date(s.ends)}</span>` : `<span class="tag unpaid">No subscription</span>`}</div>
    ${s ? "" : paywall()}
    ${projects.length ? `<div class="projects">${projects.map(projCard).join("")}</div>` : `<div class="card empty">Your reels will show here once our team makes them.</div>`}
  </div>`;
  if (projects.some(p => !["done", "error"].includes(p.status))) timer = setTimeout(route, 5000);
}

// ---------------- project ----------------
const RATIO = { "9:16": "", "1:1": "r11", "4:5": "r45", "16:9": "r169" };
async function project(id) {
  let p;
  try { p = await api("/api/r/projects/" + id); } catch (e) { view.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const admin = ME.role === "admin", pr = progress(p), prod = p.product || {}, st = p.store || {};
  const working = !["done", "error"].includes(p.status);
  const clientsList = admin ? await api("/api/r/clients") : [];
  view.innerHTML = `<div class="stack">
    <div class="phead">
      ${(prod.images || [])[0] ? `<img src="${esc(prod.images[0])}" alt="">` : `<img alt="">`}
      <div><a class="mute" href="#home" style="text-decoration:none">← ${admin ? "All products" : "My reels"}</a>
        <h1 style="margin-top:6px">${esc(p.title || p.url)}</h1>
        <div class="price">${money(prod.price, prod.currency)}${prod.compare_at > prod.price ? `<s>${money(prod.compare_at, prod.currency)}</s>` : ""}</div>
        <div class="chips">${st.name ? `<span class="chip">${esc(st.name)}</span>` : ""}${st.audience ? `<span class="chip">${esc(st.audience)}</span>` : ""}
          <span class="chip">${esc(p.aspect)}</span><span class="chip">${{ en: "English", banglish: "Banglish", bn: "Bangla" }[p.lang] || p.lang}</span>
          ${admin && p.writer ? `<span class="chip">Scripts: ${esc(p.writer)}</span>` : ""}${admin ? `<a class="chip" href="${esc(p.url)}" target="_blank" rel="noopener">Product page ↗</a>` : ""}</div>
        <div class="status-line">${tagFor(p)}<span>${working ? esc(p.message || "") : ""}${p.status === "error" ? esc(p.message) : ""}${p.status === "done" ? `${pr.done} reels${p.message ? " · " + esc(p.message) : ""}` : ""}</span>
          ${working ? `<div class="bar"><i style="width:${pr.pct}%"></i></div><span class="mono">${pr.done}/${pr.total}</span>` : ""}</div>
      </div>
      <div class="acts row" style="justify-content:flex-end">
        ${p.can_download && pr.done ? `<a href="/api/r/projects/${p.id}/zip"><button>Download all (${pr.done})</button></a>` : ""}
        ${admin ? `<select id="assign" style="width:auto"><option value="">No client</option>${clientsList.map(c => `<option value="${c.id}" ${c.id === p.client_id ? "selected" : ""}>${esc(c.company || c.name || c.email)}</option>`).join("")}</select>
          ${p.status === "error" || (p.counts?.error) ? `<button class="ghost" id="retry">Retry</button>` : ""}<button class="danger" id="delp">Delete</button>` : ""}
      </div>
    </div>
    ${!admin && !p.can_download && pr.done ? paywall() : ""}
    <div class="reels">${(p.reels || []).map(r => reelCard(r, p)).join("") || (working ? `<div class="card empty" style="grid-column:1/-1"><div class="spin"></div>${esc(p.message || "Starting…")}</div>` : "")}</div>
  </div>`;
  view.querySelectorAll("[data-play]").forEach(b => b.onclick = () => play(+b.dataset.play, p));
  view.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editReel(p.reels.find(r => r.id === +b.dataset.edit), p));
  view.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => { const r = p.reels.find(x => x.id === +b.dataset.copy); navigator.clipboard.writeText(`${r.caption}\n\n${(r.hashtags || []).join(" ")}`); toast("Caption copied"); });
  view.querySelectorAll("[data-again]").forEach(b => b.onclick = async () => { await post(`/api/r/reels/${b.dataset.again}/rerender`, {}); route(); });
  if (admin) {
    $("#assign").onchange = async e => { await patch(`/api/r/projects/${id}`, { client_id: e.target.value ? +e.target.value : null }); toast("Saved"); };
    $("#delp").onclick = async () => { if (confirm("Delete this product and all its reels?")) { await del(`/api/r/projects/${id}`); location.hash = "#home"; } };
    const rt = $("#retry"); if (rt) rt.onclick = async () => { await post(`/api/r/projects/${id}/retry`); route(); };
  }
  if (working) timer = setTimeout(route, 3000);
}
function reelCard(r, p) {
  const done = r.status === "done";
  const inside = done
    ? `<img src="/api/r/reels/${r.id}/poster" alt="" loading="lazy"><span class="play"></span>`
    : r.status === "error" ? `<div class="wait">Could not make this one.<br>${ME.role === "admin" ? esc(r.error).slice(0, 120) : ""}</div>`
      : `<div class="wait"><div><div class="spin"></div>${r.status === "rendering" ? "Making…" : "Waiting"}</div></div>`;
  return `<div class="reel ${RATIO[p.aspect] || ""}"><div class="v" ${done ? `data-play="${r.id}"` : ""}>${inside}<span class="n">#${String(r.n).padStart(2, "0")}</span></div>
    <div class="info"><div class="row" style="gap:6px"><span class="tag">${esc(r.look)}</span><span class="tag">${esc(r.angle)}</span></div>
    <div class="hook">${esc(r.hook)}</div>
    <div class="acts">${done && p.can_download ? `<a href="/api/r/reels/${r.id}/download" style="flex:1"><button class="sm" style="width:100%">Download</button></a>` : ""}
      ${done ? `<button class="ghost sm" data-copy="${r.id}" title="Copy caption">Caption</button>` : ""}
      ${ME.role === "admin" && (done || r.status === "error") ? `<button class="ghost sm" data-edit="${r.id}">Edit</button>` : ""}
      ${ME.role === "admin" && r.status === "error" ? `<button class="ghost sm" data-again="${r.id}">Retry</button>` : ""}</div></div></div>`;
}
function play(id, p) {
  const r = p.reels.find(x => x.id === id);
  const m = modal(`<video src="/api/r/reels/${id}/preview" controls autoplay playsinline></video>`, "video");
  const v = $("video", m.el); $("#modal").addEventListener("close", () => v.pause(), { once: true });
}
function editReel(r, p) {
  const looks = ["bold", "luxe", "fast", "price", "list", "ugc", "story", "clean"];
  const m = modal(`<form><h2>Edit reel #${r.n}</h2><p class="mute" style="margin-top:-6px">Change the words or the look, then make it again.</p>
    <div class="field"><label>Look</label><select name="look">${looks.map(l => `<option ${l === r.look ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    ${(r.scenes || []).map((s, i) => `<div class="scene"><span class="role">${esc(s.role)}</span><input name="t${i}" value="${esc(s.text)}"></div>`).join("")}
    <div class="err"></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button type="button" class="ghost" data-close>Cancel</button><button type="submit">Make it again</button></div></form>`);
  form($("form", m.el), async v => {
    const scenes = r.scenes.map((s, i) => ({ ...s, text: v["t" + i] }));
    await post(`/api/r/reels/${r.id}/rerender`, { scenes, look: v.look });
    m.close(); toast("Making it again"); route();
  });
}

// ---------------- clients ----------------
async function clients() {
  const list = await api("/api/r/clients");
  view.innerHTML = `<div class="stack"><div class="row between"><h1>Clients</h1><button id="addc">Add client</button></div>
    ${list.length ? `<div class="card tablecard"><table><tr><th>Client</th><th class="hide-sm">E-mail</th><th>Subscription</th><th class="hide-sm">Products</th><th class="hide-sm">Reels</th></tr>
    ${list.map(c => `<tr style="cursor:pointer" onclick="location.hash='#client/${c.id}'"><td><b style="font-weight:500">${esc(c.company || c.name)}</b>${c.company && c.name ? `<div class="mute">${esc(c.name)}</div>` : ""}</td>
      <td class="hide-sm mute">${esc(c.email)}</td><td>${c.subscription ? `<span class="tag paid">${esc(c.subscription.plan)} · ${date(c.subscription.ends)}</span>` : `<span class="tag unpaid">Not paid</span>`}</td>
      <td class="hide-sm mono">${c.projects}</td><td class="hide-sm mono">${c.reels}</td></tr>`).join("")}</table></div>`
      : `<div class="card empty">No clients yet. Add one, then paste their product links.</div>`}</div>`;
  $("#addc").onclick = () => {
    const m = modal(`<form><h2>Add client</h2>
      <div class="grid2"><div class="field"><label>Name</label><input name="name"></div><div class="field"><label>Business</label><input name="company"></div></div>
      <div class="grid2"><div class="field"><label>E-mail (signs in with it)</label><input name="email" type="email" required></div><div class="field"><label>Phone</label><input name="phone"></div></div>
      <div class="field"><label>Password</label><input name="password" required minlength="8" value="${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}"><div class="hint">Send it to them with the link to this site.</div></div>
      <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="button" class="ghost" data-close>Cancel</button><button type="submit">Add client</button></div></form>`);
    form($("form", m.el), async v => { const r = await post("/api/r/clients", v); m.close(); location.hash = "#client/" + r.id; });
  };
}
async function client(id) {
  const [list, subs, plans, projects] = await Promise.all([api("/api/r/clients"), api(`/api/r/clients/${id}/subscriptions`), api("/api/r/plans"), api("/api/r/projects")]);
  const c = list.find(x => x.id === id); if (!c) { view.innerHTML = `<div class="card empty">No such client.</div>`; return; }
  const mine = projects.filter(p => p.client_id === id);
  view.innerHTML = `<div class="stack"><a class="mute" href="#clients" style="text-decoration:none">← Clients</a>
    <div class="row between"><div><h1>${esc(c.company || c.name || c.email)}</h1><div class="mute">${esc(c.name)} · ${esc(c.email)}${c.phone ? " · " + esc(c.phone) : ""}</div></div>
      <div class="row"><button class="ghost" id="pw">New password</button><button class="danger" id="delc">Delete</button></div></div>
    <div class="card"><div class="row between"><h2 style="margin:0">Subscription</h2>${c.subscription ? `<span class="tag paid">${esc(c.subscription.plan)} until ${date(c.subscription.ends)}</span>` : `<span class="tag unpaid">Not paid: downloads are off</span>`}</div>
      <form id="paid" class="grid4" style="margin-top:14px;grid-template-columns:1.4fr 1fr 1fr 1.4fr auto">
        <div><label>Plan</label><select name="plan_id">${plans.filter(x => x.active).map(x => `<option value="${x.id}">${esc(x.name)}: ${money(x.price)} / ${x.days} days</option>`).join("")}</select></div>
        <div><label>Amount paid</label><input name="amount" type="number" step="any" placeholder="Plan price"></div>
        <div><label>Paid by</label><select name="method"><option>bKash</option><option>Nagad</option><option>Bank</option><option>Cash</option><option>Card</option></select></div>
        <div><label>Transaction ID or note</label><input name="note"></div>
        <button type="submit">Mark paid</button></form><div class="err" id="paiderr"></div>
      ${subs.length ? `<table style="margin-top:8px"><tr><th>Plan</th><th>From</th><th>Until</th><th>Paid</th><th class="hide-sm">Note</th><th></th></tr>${subs.map(s => `<tr><td>${esc(s.plan_name || "")}</td><td>${date(s.starts)}</td><td>${date(s.ends)}</td><td class="mono">${money(s.amount)} ${esc(s.method)}</td><td class="hide-sm mute">${esc(s.note)}</td><td><button class="linkbtn" data-dsub="${s.id}">Remove</button></td></tr>`).join("")}</table>` : ""}
    </div>
    <h2>Products</h2>${mine.length ? `<div class="projects">${mine.map(projCard).join("")}</div>` : `<div class="card empty">No products for this client yet. Paste a link on the Reels page and choose them.</div>`}</div>`;
  form($("#paid"), async v => { await post(`/api/r/clients/${id}/subscriptions`, { plan_id: +v.plan_id, amount: v.amount === "" ? null : +v.amount, method: v.method, note: v.note }); toast("Downloads are on"); route(); });
  view.querySelectorAll("[data-dsub]").forEach(b => b.onclick = async () => { if (confirm("Remove this payment?")) { await del(`/api/r/subscriptions/${b.dataset.dsub}`); route(); } });
  $("#delc").onclick = async () => { if (confirm("Delete this client, their products and reels?")) { await del(`/api/r/clients/${id}`); location.hash = "#clients"; } };
  $("#pw").onclick = async () => { const pw = prompt("New password for " + c.email + " (8 characters or more)"); if (pw) { try { await patch(`/api/r/clients/${id}`, { password: pw }); toast("Password changed"); } catch (e) { toast(e.message); } } };
}

// ---------------- plans ----------------
async function plansAdmin() {
  const plans = await api("/api/r/plans");
  view.innerHTML = `<div class="stack"><div class="row between"><h1>Plans</h1><button id="addp">Add plan</button></div>
    <div class="card tablecard"><table><tr><th>Plan</th><th>Price</th><th>Days</th><th>Reels</th><th>Shown</th><th></th></tr>
    ${plans.map(p => `<tr><td>${esc(p.name)}</td><td class="mono">${money(p.price)}</td><td class="mono">${p.days}</td><td class="mono">${p.reels || "No limit"}</td><td>${p.active ? `<span class="tag done">Yes</span>` : `<span class="tag">Hidden</span>`}</td><td><button class="linkbtn" data-ep="${p.id}">Edit</button></td></tr>`).join("")}</table></div>
    <div class="card"><h2>What clients see under the plans</h2><form id="pn"><textarea name="pay_note">${esc(PAY_NOTE)}</textarea><div class="row" style="justify-content:flex-end;margin-top:10px"><button type="submit">Save</button></div></form></div></div>`;
  const edit = p => {
    const m = modal(`<form><h2>${p ? "Edit plan" : "Add plan"}</h2>
      <div class="field"><label>Name</label><input name="name" required value="${esc(p?.name || "")}"></div>
      <div class="grid2"><div class="field"><label>Price (৳)</label><input name="price" type="number" step="any" required value="${p?.price ?? ""}"></div><div class="field"><label>Days</label><input name="days" type="number" required value="${p?.days ?? 30}"></div></div>
      <div class="grid2"><div class="field"><label>Reels a month (0 = no limit)</label><input name="reels" type="number" value="${p?.reels ?? 50}"></div><div class="field"><label>Shown to clients</label><select name="active"><option value="1">Yes</option><option value="0" ${p && !p.active ? "selected" : ""}>No</option></select></div></div>
      <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="button" class="ghost" data-close>Cancel</button><button type="submit">Save</button></div></form>`);
    form($("form", m.el), async v => {
      const b = { name: v.name, price: +v.price, days: +v.days, reels: +v.reels, active: v.active === "1" };
      p ? await patch(`/api/r/plans/${p.id}`, b) : await post("/api/r/plans", b); m.close(); route();
    });
  };
  $("#addp").onclick = () => edit(null);
  view.querySelectorAll("[data-ep]").forEach(b => b.onclick = () => edit(plans.find(p => p.id === +b.dataset.ep)));
  form($("#pn"), async v => { await patch("/api/r/settings", { values: v }); toast("Saved"); });
}
async function plansClient() {
  const plans = await api("/api/r/plans");
  const s = ME.subscription;
  view.innerHTML = `<div class="stack"><h1>Plans</h1>
    ${s ? `<div class="card"><span class="tag paid">${esc(s.plan)}</span> <span class="mute">Your downloads are open until ${date(s.ends)}.</span></div>` : ""}
    <div class="plans">${plans.map(p => `<div class="card plan"><b>${esc(p.name)}</b><div class="p">${money(p.price)}</div><div class="mute">every ${p.days} days</div>
      <div style="margin-top:12px">${p.reels ? `${p.reels} reels` : "Unlimited reels"}, full quality, no watermark, captions and hashtags</div></div>`).join("")}</div>
    <div class="card"><h2>How to pay</h2><div class="mute" style="white-space:pre-line">${esc(PAY_NOTE)}</div></div></div>`;
}

// ---------------- settings ----------------
async function settings() {
  const s = await api("/api/r/settings");
  const secret = (k, label, hint) => `<div class="field"><label>${label}</label><input name="${k}" type="password" autocomplete="off" placeholder="${s[k].set ? "Saved: " + esc(s[k].hint) + " (type to replace)" : "Not set"}"><div class="hint">${hint}</div></div>`;
  view.innerHTML = `<div class="stack" style="max-width:760px"><h1>Settings</h1>
    <form class="card" id="s1"><h2>MetaMuse video</h2>
      <p class="mute" style="margin-top:-4px">AI video clips of the product, made by Meta's Muse video model from the product photo. Without it, reels use the product photos with camera moves.</p>
      ${secret("muse_api_key", "API key", "Kept on this server only. Shown here as its first and last four characters.")}
      <div class="grid2"><div class="field"><label>API address</label><input name="muse_base_url" value="${esc(s.muse_base_url)}"></div>
        <div class="field"><label>Model</label><input name="muse_model" value="${esc(s.muse_model)}"></div></div>
      <div class="grid2"><div class="field"><label>Use it for</label><select name="muse_mode">
          <option value="off" ${s.muse_mode === "off" ? "selected" : ""}>Off</option>
          <option value="hook" ${s.muse_mode === "hook" ? "selected" : ""}>The opening shot of each reel</option>
          <option value="all" ${s.muse_mode === "all" ? "selected" : ""}>Every shot</option></select></div>
        <div class="field"><label>AI clips per product</label><input name="muse_clips" type="number" min="1" max="50" value="${esc(s.muse_clips)}"><div class="hint">Shared across that product's reels. Each clip is one paid MetaMuse video.</div></div></div>
      <div class="field" style="max-width:200px"><label>Seconds per clip</label><input name="muse_seconds" type="number" min="2" max="10" value="${esc(s.muse_seconds)}"></div>
      <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="button" class="ghost" id="tm">Test connection</button><button type="submit">Save</button></div></form>
    <form class="card" id="s2"><h2>Script writer</h2>
      <p class="mute" style="margin-top:-4px">${s._claude ? "Claude writes the scripts for each product." : "The built-in writer is used (10 selling angles × 5 hooks). With a Claude key, Claude writes every script from the product and the shop."}</p>
      ${secret("anthropic_api_key", "Claude API key", "From console.anthropic.com → API keys.")}
      <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="submit">Save</button></div></form>
    <form class="card" id="s3"><h2>Studio</h2>
      <div class="grid2"><div class="field"><label>Name shown to clients</label><input name="brand" value="${esc(s.brand)}"></div>
      <div class="field"><label>Word on previews</label><input name="watermark" value="${esc(s.watermark)}"><div class="hint">Clients without a subscription see it across the video.</div></div></div>
      <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="submit">Save</button></div></form>
    <form class="card" id="s4"><h2>Your password</h2><div class="grid2"><div class="field"><label>Current</label><input name="old" type="password" required></div><div class="field"><label>New</label><input name="new" type="password" minlength="8" required></div></div>
      <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="submit">Change password</button></div></form></div>`;
  const save = async v => { for (const k of ["muse_api_key", "anthropic_api_key"]) if (k in v && !v[k]) delete v[k]; await patch("/api/r/settings", { values: v }); toast("Saved"); route(); };
  ["#s1", "#s2", "#s3"].forEach(id => form($(id), save));
  form($("#s4"), async v => { await post("/api/r/password", v); toast("Password changed"); $("#s4").reset(); });
  $("#tm").onclick = async e => { e.target.disabled = true; e.target.textContent = "Making a test clip…"; try { const r = await post("/api/r/settings/test-muse"); toast(`MetaMuse works (${Math.round(r.bytes / 1024)} KB clip)`); } catch (x) { $("#s1 .err").textContent = x.message; } e.target.disabled = false; e.target.textContent = "Test connection"; };
}
async function account() {
  view.innerHTML = `<div class="stack" style="max-width:520px"><h1>Account</h1>
    <div class="card"><div>${esc(ME.name)}</div><div class="mute">${esc(ME.email)}${ME.company ? " · " + esc(ME.company) : ""}</div></div>
    <form class="card" id="pw"><h2>Change password</h2><div class="field"><label>Current</label><input name="old" type="password" required></div><div class="field"><label>New</label><input name="new" type="password" minlength="8" required></div>
    <div class="err"></div><div class="row" style="justify-content:flex-end"><button type="submit">Change password</button></div></form></div>`;
  form($("#pw"), async v => { await post("/api/r/password", v); toast("Password changed"); $("#pw").reset(); });
}

route();
