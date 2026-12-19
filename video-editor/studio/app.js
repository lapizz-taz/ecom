// Reel Studio dashboard: the client's dashboard at /app and the Super Admin at /admin (one app, two menus).
"use strict";
const ADMIN = location.pathname.startsWith("/admin");
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n, cur = "USD") => { try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n || 0); } catch { return (cur || "") + " " + n; } };
const date = t => t ? new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
const ago = t => { const s = Date.now() / 1000 - t; if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + " min ago"; if (s < 86400) return Math.floor(s / 3600) + " h ago"; return Math.floor(s / 86400) + " d ago"; };
const initials = u => ((u.name || u.email || "?").trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("") || "?").toUpperCase();
const domain = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

const I = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 10 5-3v10l-5-3"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6.5 15h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .7 3 2.6 3.5 5.5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/>',
  out: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  down: '<path d="M12 4v12M6 11l6 6 6-6M4 20h16"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/>',
  crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
};
const ic = (n, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24">${I[n] || ""}</svg>`;

let ME = null, CFG = {};
const state = { timers: [] };

async function api(path, opts = {}) {
  const o = { method: opts.method || "GET", headers: {} };
  if (opts.body !== undefined) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(opts.body); }
  const r = await fetch("/api/r" + path, o);
  let j = null; try { j = await r.json(); } catch { }
  if (r.status === 401 && !opts.quiet) { ME = null; go("login"); throw new Error("Please sign in."); }
  if (!r.ok) throw new Error((j && (typeof j.detail === "string" ? j.detail : j.detail?.[0]?.msg)) || "Something went wrong.");
  return j;
}
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => t.hidden = true, 2600); }
function go(h) { if (location.hash !== "#" + h) location.hash = h; else route(); }
function clearTimers() { state.timers.forEach(clearTimeout); state.timers = []; }
function later(fn, ms) { state.timers.push(setTimeout(fn, ms)); }

function modal(html, cls = "") {
  const d = $("#modal"), b = $(".modal-body", d);
  b.className = "modal-body " + cls; b.innerHTML = html;
  d.showModal();
  d.onclick = e => { if (e.target === d) closeModal(); };
  $$("[data-close]", b).forEach(x => x.onclick = closeModal);
  return b;
}
function closeModal() { const d = $("#modal"); $$("video", d).forEach(v => v.pause()); d.close(); }
function confirmBox(title, text, yes = "Yes", danger = false) {
  return new Promise(res => {
    const b = modal(`<h2>${esc(title)}</h2><p class="mute">${esc(text)}</p><div class="row end" style="margin-top:20px">
      <button class="btn ghost" data-no>Cancel</button><button class="btn ${danger ? "danger" : "dark"}" data-yes>${esc(yes)}</button></div>`);
    $("[data-no]", b).onclick = () => { closeModal(); res(false); };
    $("[data-yes]", b).onclick = () => { closeModal(); res(true); };
  });
}

// ---------- start ----------
async function boot() {
  try { CFG = await api("/me", { quiet: true }); } catch { CFG = {}; }
  ME = CFG.user;
  document.title = (ADMIN ? "Super Admin · " : "") + (CFG.brand || "Reel Studio");
  if (ME && ADMIN && ME.role !== "admin") { location.href = "/app/"; return; }
  if (ME && !ADMIN && ME.role === "admin") { location.href = "/admin/"; return; }
  window.addEventListener("hashchange", route);
  route();
}

const routes = {};
async function route() {
  clearTimers();
  if (ME) { try { const c = await api("/me", { quiet: true }); CFG = c; ME = c.user; } catch { } }
  const h = location.hash.slice(1) || "", [path, qs] = h.split("?"), parts = path.split("/");
  const q = new URLSearchParams(qs || "");
  const name = parts[0];
  if (!ME) {
    if (ADMIN && CFG.setup_needed) return authPage("setup");
    if (name === "signup" && !ADMIN) return authPage("signup", q);
    return authPage("login", q);
  }
  if (["login", "signup", "setup", ""].includes(name)) return go(ADMIN ? "overview" : (q.get("next") || "home"));
  const fn = routes[name];
  if (!fn) return go(ADMIN ? "overview" : "home");
  shell(name, parts[1]);
  Promise.resolve(fn(parts[1], q)).catch(e => { $(".page").innerHTML = `<div class="empty"><div class="ic">${ic("help")}</div>${esc(e.message)}</div>`; });
}

// ---------- sign in / sign up / first admin ----------
function authPage(kind, q = new URLSearchParams()) {
  const brand = esc(CFG.brand || "Reel Studio");
  const next = q.get("next") || "";
  const title = { login: ADMIN ? "Super Admin" : "Welcome back", signup: "Create your account", setup: "Set up the Super Admin" }[kind];
  const lead = { login: ADMIN ? "Sign in to manage clients, videos and payments." : "Sign in to make and download your reels.",
    signup: next ? "Your reels are ready. Open a free account to keep them." : "Paste a product link and get 50 reels.",
    setup: "First time here. This account sees and manages everything." }[kind];
  const plan = CFG.plan || { price: 25, currency: "USD", reels: 100 };
  document.body.innerHTML = `<div class="auth">
    <div class="auth-form"><form id="af" autocomplete="on">
      <a href="/" class="side-logo" style="padding:0"><span class="mark"></span>${brand}${ADMIN ? '<span class="side-role">Admin</span>' : ""}</a>
      <h1>${title}</h1><p class="lead">${lead}</p>
      ${kind !== "login" ? `<div class="field"><label>Your name</label><input name="name" autocomplete="name" required></div>` : ""}
      ${kind === "signup" ? `<div class="field"><label>Brand or store <span class="dim">(optional)</span></label><input name="company" autocomplete="organization"></div>` : ""}
      <div class="field"><label>E-mail</label><input name="email" type="email" autocomplete="email" required></div>
      <div class="field"><label>Password</label><input name="password" type="password" autocomplete="${kind === "login" ? "current-password" : "new-password"}" minlength="${kind === "login" ? 1 : 8}" required>
        ${kind !== "login" ? '<div class="hint">At least 8 characters.</div>' : ""}</div>
      <div class="err" id="aerr"></div>
      <button class="btn dark full" style="padding:12px">${kind === "login" ? "Sign in" : kind === "signup" ? "Create account" : "Create Super Admin"}</button>
      ${!ADMIN && kind === "login" && CFG.signup_open ? `<div class="auth-switch">New here? <a class="link" href="#signup${next ? "?next=" + encodeURIComponent(next) : ""}">Create an account</a></div>` : ""}
      ${kind === "signup" ? `<div class="auth-switch">Have an account? <a class="link" href="#login${next ? "?next=" + encodeURIComponent(next) : ""}">Sign in</a></div>` : ""}
      ${!ADMIN && kind === "signup" && !CFG.signup_open ? `<div class="auth-switch err">New accounts are closed for now.</div>` : ""}
    </form></div>
    <div class="auth-side">
      <h2>${ADMIN ? 'Every client, video and payment. <span>In one place.</span>' : 'Paste a link. <span>Get 50 reels.</span>'}</h2>
      <div class="auth-reels">${[1, 2, 3].map(n => `<video src="/media/reel-0${n}.mp4" muted autoplay loop playsinline></video>`).join("")}</div>
      <ul>${ADMIN ? "<li>Clients, plans and payments</li><li>Every video, trials too</li><li>API keys and limits</li>"
      : `<li>Reads your product page by itself</li><li>50 different scripts, looks and music</li><li>Pro ${money(plan.price, plan.currency)} a month · ${plan.reels || "unlimited"} reels</li>`}</ul>
    </div></div><dialog id="modal"><div class="modal-body"></div></dialog><div id="toast" hidden></div>`;
  $("#af").onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)), btn = $("button", e.target);
    btn.disabled = true; $("#aerr").textContent = "";
    try {
      const r = await api("/" + kind, { method: "POST", body: f, quiet: true });
      if (r.role && ADMIN !== (r.role === "admin")) { location.href = r.role === "admin" ? "/admin/" : "/app/" + (next ? "#" + next : ""); return; }
      CFG = await api("/me"); ME = CFG.user;
      document.body.innerHTML = '<div id="root"></div><dialog id="modal"><div class="modal-body"></div></dialog><div id="toast" hidden></div>';
      go(ADMIN ? "overview" : (next || "home"));
    } catch (x) { $("#aerr").textContent = x.message; btn.disabled = false; }
  };
}

// ---------- the shell: sidebar, account menu ----------
function navFor() {
  if (ADMIN) return [
    { k: "overview", t: "Overview", i: "chart" },
    { k: "clients", t: "Clients", i: "users", count: "clients" },
    { k: "videos", t: "Videos", i: "video", count: "queued", cls: "o" },
    { k: "payments", t: "Payments", i: "receipt", tree: [["payments", "All payments"], ["plans", "Plans"]] },
    { k: "settings", t: "Settings", i: "gear", tree: [["settings", "API keys"], ["settings/limits", "Free tries & sign-up"], ["settings/brand", "Brand"]] },
  ];
  return [
    { k: "home", t: "Home", i: "home" },
    { k: "videos", t: "My videos", i: "video", count: "projects" },
    { k: "billing", t: "Subscription", i: "card" },
    { k: "account", t: "Account", i: "user" },
  ];
}
function shell(active, sub) {
  const brand = esc(CFG.brand || "Reel Studio"), s = ME.subscription;
  const cur = active + (sub ? "/" + sub : "");
  const items = navFor().map(n => {
    const on = n.k === active || (n.tree || []).some(([h]) => h.split("/")[0] === active) || (n.k === "videos" && active === "project") || (n.k === "clients" && active === "client");
    const tree = n.tree && on ? `<div class="tree">${n.tree.map(([h, t]) => `<a href="#${h}" class="${h === cur || (h === active && !sub && h === n.tree[0][0]) ? "on" : ""}">${t}</a>`).join("")}</div>` : "";
    return `<a class="nav-item ${n.tree ? "" : "top"} ${on ? "on" : ""}" href="#${n.tree ? n.tree[0][0] : n.k}">${ic(n.i)}${n.t}${n.count ? `<span class="count ${n.cls || ""}" data-count="${n.count}" hidden></span>` : ""}</a>${tree}`;
  }).join("");
  const plan = CFG.plan || {};
  const foot = ADMIN ? `<a class="nav-item" href="/editor/">${ic("scissors")}Video editor</a><a class="nav-item" href="/" target="_blank">${ic("link")}Home page</a>`
    : s ? `<div class="upgrade"><div class="row between"><b>${esc(s.plan)}</b><span class="tag pro">PRO</span></div>
        <p>${s.reels ? `${s.used} of ${s.reels} reels this month` : `${s.used} reels this month`}</p>
        ${s.reels ? `<div class="bar"><i style="width:${Math.min(100, s.used / s.reels * 100)}%"></i></div>` : ""}</div>`
      : `<div class="upgrade"><div class="ic">${ic("crown")}</div><b>Get ${esc(plan.name || "Pro")}</b>
        <p>Watch and download every reel without blur. ${plan.price != null ? money(plan.price, plan.currency) + " a month." : ""}</p>
        <a class="btn dark full sm" href="#billing">Upgrade</a></div>`;
  $("#root").innerHTML = `<div class="shell">
    <aside class="side" id="side">
      <a class="side-logo" href="#${ADMIN ? "overview" : "home"}"><span class="mark"></span>${brand}${ADMIN ? '<span class="side-role">Admin</span>' : ""}</a>
      ${items}
      <div class="side-foot">${foot}
        <button class="me-btn" id="me-btn"><span class="avatar">${esc(initials(ME))}</span><span><div class="nm">${esc(ME.name || "Your account")}</div><div class="em">${esc(ME.email)}</div></span></button>
      </div>
    </aside>
    <main class="main"><div class="top-mobile"><button class="btn soft sm" id="burger">${ic("menu")}</button><b>${brand}</b><span class="avatar" id="me-btn2" style="width:30px;height:30px;font-size:12px">${esc(initials(ME))}</span></div>
      <div class="page"><div class="empty"><div class="spin"></div></div></div></main>
  </div>`;
  $("#me-btn").onclick = e => accountMenu(e.currentTarget);
  $("#me-btn2").onclick = e => accountMenu(e.currentTarget);
  $("#burger").onclick = () => $("#side").classList.toggle("open");
  $$(".side a").forEach(a => a.addEventListener("click", () => $("#side").classList.remove("open")));
  fillCounts();
}
async function fillCounts() {
  try {
    const set = (k, n) => { const el = $(`[data-count="${k}"]`); if (el && n) { el.textContent = n; el.hidden = false; } };
    if (ADMIN) { const o = await api("/admin/overview"); set("clients", o.clients); set("queued", o.queued); }
    else { const p = await api("/projects"); set("projects", p.length); }
  } catch { }
}
function accountMenu(anchor) {
  $(".menu")?.remove();
  const s = ME.subscription, r = anchor.getBoundingClientRect();
  const m = document.createElement("div");
  m.className = "menu";
  m.innerHTML = ADMIN
    ? `<a href="#account">${ic("user")}Profile</a><a href="#settings">${ic("gear")}Settings</a><a href="/editor/">${ic("scissors")}Video editor</a><a href="/" target="_blank">${ic("link")}Home page</a><hr><button data-out>${ic("out")}Sign out</button>`
    : `<a href="#account">${ic("user")}Profile</a><a href="#billing">${ic("card")}Subscription${s ? '<span class="tag pro">PRO</span>' : '<span class="tag pro" style="opacity:.8">GET PRO</span>'}</a><a href="#account">${ic("gear")}Settings</a><a href="/#faq">${ic("help")}Help center</a><hr><button data-out>${ic("out")}Sign out</button>`;
  document.body.appendChild(m);
  const mw = 250, top = r.top > 300 ? r.top - m.offsetHeight - 8 : r.bottom + 8;
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - mw - 8)) + "px"; m.style.top = top + "px";
  $("[data-out]", m).onclick = async () => { await api("/logout", { method: "POST" }).catch(() => { }); location.href = ADMIN ? "/admin/" : "/"; };
  $$("a", m).forEach(a => a.onclick = () => m.remove());
  setTimeout(() => document.addEventListener("click", function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener("click", off); } }), 0);
}
const page = () => $(".page");
const head = (title, fade, sub, right = "") => `<div class="band"><div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ""}</div><div class="row">${right}</div></div></div>`;
const stats = list => `<div class="stats">${list.map(s => `<div class="stat"><div class="lbl">${s[0]}</div><div class="val">${s[1]}</div>${s[2] ? `<div class="sub">${s[2]}</div>` : ""}</div>`).join("")}</div>`;

// ---------- shared: projects ----------
const STATUS = { new: ["Starting", ""], fetching: ["Reading the page", "b"], writing: ["Writing scripts", "b"], ai_clips: ["AI clips", "b"], rendering: ["Making videos", "o"], done: ["Ready", "g"], error: ["Failed", "r"] };
function statusTag(p) { const [t, c] = STATUS[p.status] || [p.status, ""]; return `<span class="tag ${c}">${t}</span>`; }
function projectCard(p) {
  const done = p.counts?.done || 0, total = p.count || 0, img = p.poster ? p.poster + "?v=" + (ADMIN || ME?.subscription ? "pro" : "try") : (p.product?.images || [])[0];
  return `<a class="prod" href="#project/${p.id}">
    <div class="cover" style="background-image:url('${esc(img || "")}')">${statusTag(p)}${p.trial ? '<span class="tag" style="left:auto;right:10px">Free try</span>' : ""}</div>
    <div class="body"><div class="t">${esc(p.product?.title || p.title || domain(p.url))}</div>
      <div class="meta">${done} of ${total} reels · ${ADMIN && p.client_email ? esc(p.client_company || p.client_name || p.client_email) + " · " : ""}${ago(p.created)}</div>
      <div class="bar"><i style="width:${total ? done / total * 100 : 0}%"></i></div></div></a>`;
}
function createBox(note = "", title = "Make reels from a product link") {
  return `<div class="create"><h2>${title}</h2><p>Paste a product page from Shopify or any website. We read it and make the reels.</p>
    <form class="paste" id="newp"><span class="mute">${ic("link")}</span><input name="url" placeholder="https://yourstore.com/products/…" required><button class="btn dark">${ic("spark")}Generate videos</button></form>
    <div class="opts">
      <div><label>How many</label><select name="count" form="newp">${[50, 30, 20, 10, 5].map(n => `<option>${n}</option>`).join("")}</select></div>
      <div><label>Size</label><select name="aspect" form="newp"><option value="9:16">9:16 Reels & TikTok</option><option value="1:1">1:1 Feed</option><option value="4:5">4:5 Feed</option><option value="16:9">16:9 YouTube</option></select></div>
      <div><label>Words</label><select name="lang" form="newp"><option value="en">English</option></select></div>
    </div>${ADMIN ? `<div class="pick"><label>For client</label><select name="client_id" form="newp" id="cl-pick"><option value="">Our own (no client)</option></select></div>` : ""}
    ${note ? `<div class="hint">${note}</div>` : ""}<div><span class="err" id="newp-err"></span></div></div>`;
}
function wireCreate() {
  const f = $("#newp"); if (!f) return;
  if (ADMIN) api("/admin/clients").then(cs => { $("#cl-pick").innerHTML += cs.map(c => `<option value="${c.id}">${esc(c.company || c.name || c.email)}</option>`).join(""); }).catch(() => { });
  f.onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f)); d.count = +d.count; d.client_id = d.client_id ? +d.client_id : null;
    const btn = $("button", f); btn.disabled = true; $("#newp-err").textContent = "";
    try {
      const r = !ADMIN && !ME.subscription ? await api("/try", { method: "POST", body: { url: d.url } }) : await api("/projects", { method: "POST", body: d });
      go("project/" + r.id);
    }
    catch (x) { $("#newp-err").textContent = x.message; btn.disabled = false; }
  };
}

routes.project = async (id) => {
  const p = await api("/projects/" + id);
  const prod = p.product || {}, paid = p.can_download, reels = p.reels || [];
  const done = reels.filter(r => r.status === "done").length, cur = prod.currency || "BDT";
  const working = !["done", "error"].includes(p.status) || reels.some(r => ["queued", "rendering", "waiting"].includes(r.status));
  const r169 = { "1:1": "r11", "4:5": "r45", "16:9": "r169" }[p.aspect] || "";
  let banner = "";
  if (!paid) banner = `<div class="banner"><div><b>${ic("lock")} These reels are blurred</b><p>Get ${esc(CFG.plan?.name || "Pro")} to watch them sharp, download them and make all ${p.trial ? 50 : p.count}.</p></div><a class="btn dark" href="#billing">Get ${esc(CFG.plan?.name || "Pro")} · ${money(CFG.plan?.price ?? 25, CFG.plan?.currency)}</a></div>`;
  else if (p.trial && !ADMIN) banner = `<div class="banner neutral"><div><b>This was a free try with ${p.count} reels</b><p>You have Pro now. Make the rest from this product: the ones you have stay.</p></div><button class="btn dark" id="make50">${ic("spark")}Make all 50</button></div>`;
  page().innerHTML = `<div class="band thin"><a class="back" href="#videos">${ic("back")}All videos</a></div>
    <div class="phead"><div class="img" style="background-image:url('${esc((prod.images || [])[0] || "")}')"></div>
      <div><div class="row">${statusTag(p)}${p.trial ? '<span class="tag">Free try</span>' : ""}<span class="mute" style="font-size:13px">${esc(domain(p.url))}</span></div>
        <h1 style="font-size:26px;margin-top:8px">${esc(prod.title || p.title || "Reading the page…")}</h1>
        <div class="price">${prod.price != null ? money(prod.price, cur) : ""}${prod.compare_at > prod.price ? `<s>${money(prod.compare_at, cur)}</s>` : ""}</div>
        <div class="chips">${p.store?.audience ? `<span class="chip">For ${esc(p.store.audience)}</span>` : ""}${(prod.features || []).slice(0, 4).map(f => `<span class="chip">${esc(f)}</span>`).join("")}</div>
        ${ADMIN ? `<div class="mute" style="font-size:13px;margin-top:10px">Client: ${p.client_email ? `<a class="link" href="#client/${p.client_id}">${esc(p.client_company || p.client_name || p.client_email)}</a>` : "none (our own or a visitor's try)"} · Script writer: ${esc(p.writer || "…")}</div>` : ""}
      </div>
      <div class="row acts">${paid && done ? `<a class="btn dark" href="/api/r/projects/${p.id}/zip">${ic("down")}Download all (${done})</a>` : ""}
        ${reels.some(r => r.status === "error") ? `<button class="btn ghost" id="retry">Retry failed</button>` : ""}
        <button class="btn ghost" id="delp" title="Delete">${ic("trash")}</button></div>
    </div>
    ${banner}
    <div class="card-head"><h2>Reels <span class="mute num" style="font-weight:500">${done} of ${p.count}</span></h2>${working ? `<span class="mute" style="font-size:13px">${esc(p.message || "Working…")}</span>` : ""}</div>
    ${p.count ? `<div class="bar" style="margin-bottom:18px"><i style="width:${done / p.count * 100}%"></i></div>` : ""}
    ${p.status === "error" ? `<div class="banner neutral"><div><b>We could not read that page</b><p>${esc(p.message || "")}</p></div></div>` : ""}
    <div class="reels">${reels.length ? reels.map(r => reelTile(r, paid, r169)).join("") : Array.from({ length: Math.min(p.count || 6, 12) }, () => `<div class="reel ${r169}"><div class="v loading"></div></div>`).join("")}</div>`;
  $$("[data-play]").forEach(el => el.onclick = () => play(+el.dataset.play, paid));
  $$("[data-cap]").forEach(el => el.onclick = () => { const r = reels.find(x => x.id == el.dataset.cap); navigator.clipboard.writeText(`${r.caption || ""}\n\n${(r.hashtags || []).join(" ")}`); toast("Caption copied"); });
  $$("[data-edit]").forEach(el => el.onclick = () => editReel(reels.find(x => x.id == el.dataset.edit), id));
  $$("[data-redo]").forEach(el => el.onclick = async () => { await api(`/reels/${el.dataset.redo}/rerender`, { method: "POST", body: {} }).catch(x => toast(x.message)); route(); });
  $("#retry") && ($("#retry").onclick = async () => { await api(`/projects/${id}/retry`, { method: "POST" }); route(); });
  $("#make50") && ($("#make50").onclick = async () => { try { await api(`/projects/${id}/full`, { method: "POST" }); toast("Making all 50"); route(); } catch (x) { toast(x.message); } });
  $("#delp").onclick = async () => { if (await confirmBox("Delete these reels?", "The product and all its reels are removed for good.", "Delete", true)) { await api("/projects/" + id, { method: "DELETE" }); go("videos"); } };
  const again = () => { if ($("#modal").open || $(".menu")) later(again, 4000); else route(); };
  if (working) later(again, 4000);
};
function reelTile(r, paid, cls) {
  const n = String(r.n).padStart(2, "0");
  if (r.status !== "done") return `<div class="reel ${cls}"><div class="v ${r.status === "error" ? "" : "loading"}"><span class="n">${n}</span><div class="wait">${r.status === "error" ? `<div>${esc(r.error || "Could not make this one.")}${ADMIN || paid ? `<br><button class="btn ghost sm" style="margin-top:8px" data-redo="${r.id}">Try again</button>` : ""}</div>` : r.status === "rendering" ? '<div><div class="spin"></div>Making…</div>' : "In line"}</div></div><div class="hook">${esc(r.hook || "")}</div></div>`;
  return `<div class="reel ${cls}"><div class="v" data-play="${r.id}" style="background-image:url('/api/r/reels/${r.id}/poster?v=${paid ? "pro" : "try"}')"><span class="n">${n}</span>
    ${paid ? `<div class="play"><span>${ic("play")}</span></div>` : `<div class="lock"><span>${ic("lock")}</span></div>`}</div>
    <div class="hook">${esc(r.hook || "")}</div>
    ${paid ? `<div class="acts"><a class="btn ghost sm" href="/api/r/reels/${r.id}/download" title="Download">${ic("down")}</a><button class="btn ghost sm" data-cap="${r.id}" title="Copy caption">${ic("copy")}</button><button class="btn ghost sm" data-edit="${r.id}" title="Edit words">${ic("edit")}</button></div>` : ""}</div>`;
}
function play(id, paid) {
  const b = modal(`<video src="/api/r/reels/${id}/preview?v=${paid ? "pro" : "try"}" controls autoplay playsinline></video>${paid ? "" : `<div style="position:absolute;left:0;right:0;bottom:0;padding:18px;background:linear-gradient(transparent,rgba(0,0,0,.8));color:#fff;text-align:center"><b>Blurred preview.</b> <a href="#billing" style="text-decoration:underline" data-close>Get ${esc(CFG.plan?.name || "Pro")}</a> to watch it sharp and download it.</div>`}`, "video");
  b.style.position = "relative";
}
function editReel(r, pid) {
  const looks = ["bold", "luxe", "fast", "price", "list", "ugc", "story", "clean"];
  const b = modal(`<h2>Edit reel ${String(r.n).padStart(2, "0")}</h2><p class="mute">Change the words or the look, then make it again.</p>
    <div style="margin:16px 0;max-height:50vh;overflow:auto">${(r.scenes || []).map((s, i) => `<div class="scene"><span class="role">${esc(s.role || "scene " + (i + 1))}</span><input data-i="${i}" value="${esc(s.text || "")}"></div>`).join("")}</div>
    <div class="field"><label>Look</label><select id="look">${looks.map(l => `<option ${l === r.look ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="row end"><button class="btn ghost" data-close>Cancel</button><button class="btn dark" id="save">Make it again</button></div>`);
  $("#save", b).onclick = async () => {
    const scenes = (r.scenes || []).map((s, i) => ({ ...s, text: $(`[data-i="${i}"]`, b).value }));
    try { await api(`/reels/${r.id}/rerender`, { method: "POST", body: { scenes, look: $("#look", b).value } }); closeModal(); toast("Making it again"); route(); }
    catch (x) { toast(x.message); }
  };
}
async function videoList(all) {
  const ps = await api("/projects");
  const draw = (f = "all", s = "", store = "") => {
    let list = ps.filter(p => (f === "all" || (f === "trial" ? p.trial : f === "working" ? !["done", "error"].includes(p.status) : !p.trial)) && (!store || domain(p.url) === store));
    if (s) list = list.filter(p => (p.product?.title + p.url + (p.client_email || "") + (p.client_company || "")).toLowerCase().includes(s.toLowerCase()));
    $("#plist").innerHTML = list.length ? list.map(projectCard).join("") : `<div class="empty" style="grid-column:1/-1"><div class="ic">${ic("video")}</div>No videos here yet.</div>`;
  };
  return { ps, draw };
}

// ---------- client pages ----------
routes.home = async () => {
  const [ps, b] = await Promise.all([api("/projects"), api("/billing")]);
  const s = b.subscription, done = ps.reduce((a, p) => a + (p.counts?.done || 0), 0);
  page().innerHTML = `<div class="band home-band">${createBox(s ? "" : `Free account: ${CFG.try_count || 6} blurred reels a link. <a class="link" href="#billing">Get ${esc(b.plan?.name || "Pro")}</a> to make 50 and download them.`,
      "Hello" + (ME.name ? ", " + esc(ME.name.split(" ")[0]) : "") + ". Paste a product link")}</div>`
    + `<div class="stack">` + stats([["Products", ps.length, ps.filter(p => !["done", "error"].includes(p.status)).length + " working now"],
    ["Reels made", done, "all time"],
    ["This month", s ? s.used : 0, s && s.reels ? `of ${s.reels} in your plan` : s ? "no limit" : "free tries only"],
    ["Plan", s ? esc(s.plan) : "Free", s ? "renews " + date(s.ends) : `<a class="link" href="#billing">Upgrade</a>`]])
    + `<div><div class="card-head"><h2>Recent videos</h2><a class="link" href="#videos">See all</a></div>
      <div class="products">${ps.slice(0, 6).map(projectCard).join("") || `<div class="empty" style="grid-column:1/-1"><div class="ic">${ic("video")}</div>Your reels will show here. Paste a link above to start.</div>`}</div></div></div>`;
  wireCreate();
  if (ps.some(p => !["done", "error"].includes(p.status))) later(() => routes.home(), 5000);
};
routes.videos = async () => {
  const { ps, draw } = await videoList();
  const stores = [...new Set(ps.map(p => domain(p.url)))].sort();
  page().innerHTML = head(ADMIN ? "Videos" : "My videos", ADMIN ? "all clients" : "", ADMIN ? `${ps.length} products, free tries included.` : "Every product you made reels for.",
    ADMIN ? `<a class="btn dark" href="#new">${ic("plus")}New</a>` : `<a class="btn dark" href="#home">${ic("plus")}New</a>`)
    + `<div class="toolbar"><div class="seg" id="seg">${[["all", "All"], ["paid", ADMIN ? "Clients" : "Full"], ["trial", "Free tries"], ["working", "Working"]].map(([k, t], i) => `<button data-f="${k}" class="${i ? "" : "on"}">${t}</button>`).join("")}</div>
      ${stores.length > 1 ? `<select id="store" aria-label="Store"><option value="">All stores (${stores.length})</option>${stores.map(d => `<option>${esc(d)}</option>`).join("")}</select>` : ""}<input id="q" placeholder="Search products"></div>
    <div class="products" id="plist"></div>`;
  let f = "all";
  draw();
  const redraw = () => draw(f, $("#q").value, $("#store")?.value || "");
  $$("#seg button").forEach(b => b.onclick = () => { $$("#seg button").forEach(x => x.classList.remove("on")); b.classList.add("on"); f = b.dataset.f; redraw(); });
  $("#q").oninput = redraw; $("#store") && ($("#store").onchange = redraw);
};
routes.new = async () => { page().innerHTML = head("New", "reels", "Make reels for one of your clients or for us.") + createBox(); wireCreate(); };
routes.billing = async (_, q) => {
  if (q.get("session")) {
    page().innerHTML = `<div class="empty"><div class="spin"></div>Checking your payment…</div>`;
    try { const r = await api("/billing/confirm", { method: "POST", body: { session_id: q.get("session") } }); CFG = await api("/me"); ME = CFG.user; toast(r.paid ? "Payment received. Pro is on." : "The payment is not finished yet."); }
    catch (x) { toast(x.message); }
    history.replaceState(null, "", "#billing"); return route();
  }
  const b = await api("/billing"), p = b.plan || { name: "Pro", price: 25, currency: "USD", reels: 100, days: 30 }, s = b.subscription;
  page().innerHTML = head("Subscription", s ? "active" : "", s ? `Your ${esc(s.plan)} runs until ${date(s.ends)}.` : "Watch every reel sharp and download them.")
    + `<div class="two"><div class="stack">
      ${s ? stats([["Plan", esc(s.plan)], ["Reels used", s.used, s.reels ? "of " + s.reels : "no limit"], ["Renews", date(s.ends)], ["Price", money(p.price, p.currency), "a month"]]) : ""}
      <div class="card"><div class="card-head"><h2>Payment history</h2></div>
      ${b.history.length ? `<div class="table"><table><tr><th>Period</th><th>Plan</th><th>Paid</th><th class="hide-sm">How</th></tr>${b.history.map(h => `<tr><td>${date(h.starts)} – ${date(h.ends)}</td><td>${esc(h.plan || "")}</td><td class="num">${money(h.amount, h.currency)}</td><td class="hide-sm">${esc(h.method)}</td></tr>`).join("")}</table></div>`
      : `<div class="empty" style="padding:24px">No payments yet.</div>`}</div></div>
      <div class="plan-card"><div class="row between"><b>${esc(p.name)}</b>${s ? '<span class="tag g">Active</span>' : ""}</div>
        <div class="amount">${money(p.price, p.currency)}<small> / ${p.days === 30 ? "month" : p.days + " days"}</small></div>
        <ul><li>${p.reels ? p.reels + " reels a month" : "No reel limit"}</li><li>Up to 50 reels from one link</li><li>Sharp videos, no watermark</li><li>Download one by one or all as a zip</li><li>Captions and hashtags</li><li>Edit the words and make it again</li></ul>
        ${b.card ? `<button class="btn dark full" id="pay">${s ? "Pay for the next month" : "Get " + esc(p.name)} by card</button>` : `<div style="color:#ccc;font-size:13.5px;background:rgba(255,255,255,.08);padding:12px;border-radius:12px">${esc(b.pay_note || "")}</div>`}
      </div></div>`;
  $("#pay") && ($("#pay").onclick = async e => { e.target.disabled = true; try { const r = await api("/billing/checkout", { method: "POST" }); location.href = r.url; } catch (x) { toast(x.message); e.target.disabled = false; } });
};
routes.account = async () => {
  page().innerHTML = head("Account", "settings", "Your details and password.")
    + `<div class="two"><form class="card" id="prof"><h2 style="margin-bottom:16px">Profile</h2>
      <div class="grid2"><div class="field"><label>Name</label><input name="name" value="${esc(ME.name)}"></div>
      <div class="field"><label>E-mail</label><input value="${esc(ME.email)}" disabled></div>
      ${ADMIN ? "" : `<div class="field"><label>Brand or store</label><input name="company" value="${esc(ME.company)}"></div><div class="field"><label>Phone</label><input name="phone" value="${esc(ME.phone)}"></div>`}</div>
      <div class="row end"><button class="btn dark">Save</button></div></form>
      <form class="card" id="pw"><h2 style="margin-bottom:16px">Password</h2>
      <div class="field"><label>Current password</label><input name="old" type="password" autocomplete="current-password" required></div>
      <div class="field"><label>New password</label><input name="new" type="password" minlength="8" autocomplete="new-password" required></div>
      <div class="row end"><button class="btn dark">Change password</button></div></form></div>`;
  $("#prof").onsubmit = async e => { e.preventDefault(); try { await api("/me", { method: "PATCH", body: Object.fromEntries(new FormData(e.target)) }); CFG = await api("/me"); ME = CFG.user; toast("Saved"); route(); } catch (x) { toast(x.message); } };
  $("#pw").onsubmit = async e => { e.preventDefault(); try { await api("/password", { method: "POST", body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); toast("Password changed"); } catch (x) { toast(x.message); } };
};

// ---------- Super Admin pages ----------
if (ADMIN) {
  routes.overview = async () => {
    const o = await api("/admin/overview");
    const inc = o.income.map(i => money(i.s, i.currency)).join(" + ") || money(0);
    const max = Math.max(1, ...o.signups);
    const svc = [["MetaMuse video", o.muse], ["Claude scripts", o.claude], ["Card payments (Stripe)", o.card]];
    page().innerHTML = head("Overview", "of your business", "Clients, money and videos at a glance.", `<a class="btn dark" href="#clients">${ic("plus")}Add client</a>`)
      + `<div class="stack">` + stats([["Clients", o.clients, `+${o.new_7d} in 7 days`], ["Paying now", o.paying, o.clients ? Math.round(o.paying / o.clients * 100) + "% of clients" : ""], ["Income, 30 days", inc], ["Reels made", o.reels, `${o.reels_30d} in 30 days`]])
      + `<div class="two"><div class="card"><div class="card-head"><h2>New clients <span class="fade">14 days</span></h2></div>
          <div class="chart">${o.signups.map((n, i) => `<i class="${i === o.signups.length - 1 ? "hi" : ""}" style="height:${Math.max(4, n / max * 100)}%" title="${n}"></i>`).join("")}</div><div class="chart-x"><span>14 days ago</span><span>today</span></div></div>
        <div class="card"><div class="card-head"><h2>Right now</h2></div><div class="status-list">
          <div><span>Free tries today</span><b class="num">${o.tries_today}</b></div>
          <div><span>Reels in line</span><b class="num">${o.queued}</b></div>
          <div><span>Reels failed</span>${o.failed ? `<span class="tag r">${o.failed}</span>` : '<b class="num">0</b>'}</div>
          <div style="border-top:1px solid var(--line);padding-top:10px"><b>Connections</b></div>
          ${svc.map(([t, on]) => `<div><span>${t}</span>${on ? '<span class="tag g">Connected</span>' : '<a class="tag o" href="#settings">Not set</a>'}</div>`).join("")}
        </div></div></div>
        <div><div class="card-head"><h2>Newest clients</h2><a class="link" href="#clients">All clients</a></div>${clientTable(o.recent)}</div></div>`;
    wireClientRows();
  };
  const clientTable = list => list.length ? `<div class="table"><table><tr><th>Client</th><th>Plan</th><th class="hide-sm">Reels</th><th class="hide-sm">Paid</th><th class="hide-sm">Joined</th></tr>
    ${list.map(c => `<tr class="click" data-cl="${c.id}"><td><div class="who"><span class="avatar">${esc(initials(c))}</span><div><b>${esc(c.company || c.name || c.email)}</b><span>${esc(c.email)}</span></div></div></td>
      <td>${c.disabled ? '<span class="tag r">Off</span>' : c.subscription ? `<span class="tag pro">${esc(c.subscription.plan)}</span> <span class="mute" style="font-size:12.5px">to ${date(c.subscription.ends)}</span>` : '<span class="tag">Free</span>'}</td>
      <td class="hide-sm num">${c.reels}</td><td class="hide-sm num">${money(c.paid)}</td><td class="hide-sm mute">${date(c.created)}</td></tr>`).join("")}</table></div>`
    : `<div class="empty"><div class="ic">${ic("users")}</div>No clients yet. They show here when they open an account on the home page.</div>`;
  const wireClientRows = () => $$("[data-cl]").forEach(r => r.onclick = () => go("client/" + r.dataset.cl));

  routes.clients = async () => {
    const cs = await api("/admin/clients");
    page().innerHTML = head("Clients", `${cs.length}`, "Everyone who opened an account.", `<button class="btn dark" id="addc">${ic("plus")}Add client</button>`)
      + `<div class="toolbar"><div class="seg" id="seg">${[["all", "All"], ["pro", "Pro"], ["free", "Free"], ["off", "Switched off"]].map(([k, t], i) => `<button data-f="${k}" class="${i ? "" : "on"}">${t}</button>`).join("")}</div><input id="q" placeholder="Search name, e-mail, brand"></div><div id="ct"></div>`;
    let f = "all";
    const draw = () => {
      const s = $("#q").value.toLowerCase();
      $("#ct").innerHTML = clientTable(cs.filter(c => (f === "all" || (f === "pro" ? c.subscription : f === "free" ? !c.subscription && !c.disabled : c.disabled)) && (c.email + c.name + c.company).toLowerCase().includes(s)));
      wireClientRows();
    };
    draw();
    $$("#seg button").forEach(b => b.onclick = () => { $$("#seg button").forEach(x => x.classList.remove("on")); b.classList.add("on"); f = b.dataset.f; draw(); });
    $("#q").oninput = draw;
    $("#addc").onclick = () => {
      const b = modal(`<h2>Add a client</h2><p class="mute">They sign in at /app with this e-mail and password.</p><form id="cf" style="margin-top:16px">
        <div class="grid2"><div class="field"><label>Name</label><input name="name"></div><div class="field"><label>Brand</label><input name="company"></div>
        <div class="field"><label>E-mail</label><input name="email" type="email" required></div><div class="field"><label>Phone</label><input name="phone"></div></div>
        <div class="field"><label>Password</label><input name="password" minlength="8" required></div><div class="err" id="cerr"></div>
        <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn dark">Add client</button></div></form>`);
      $("#cf", b).onsubmit = async e => { e.preventDefault(); try { const r = await api("/admin/clients", { method: "POST", body: Object.fromEntries(new FormData(e.target)) }); closeModal(); go("client/" + r.id); } catch (x) { $("#cerr", b).textContent = x.message; } };
    };
  };
  routes.client = async (id) => {
    const [c, plans] = await Promise.all([api("/admin/clients/" + id), api("/admin/plans")]);
    const s = c.subscription;
    page().innerHTML = `<div class="band"><a class="back" href="#clients">${ic("back")}Clients</a>`
      + `<div class="page-head" style="margin-top:12px"><div class="who"><span class="avatar" style="font-size:15px">${esc(initials(c))}</span><div><h1>${esc(c.company || c.name || c.email)}</h1><span>${esc(c.email)}${c.phone ? " · " + esc(c.phone) : ""} · joined ${date(c.created)}</span></div></div>
        <div class="row"><button class="btn dark" id="pro">${ic("crown")}${s ? "Add a month" : "Switch Pro on"}</button><button class="btn ghost" id="more">More</button></div></div></div>`
      + `<div class="stack">${stats([["Plan", s ? `<span class="tag pro">${esc(s.plan)}</span>` : c.disabled ? '<span class="tag r">Switched off</span>' : '<span class="tag">Free</span>', s ? "until " + date(s.ends) : ""], ["Reels this month", s ? s.used : 0, s && s.reels ? "of " + s.reels : ""], ["Reels made", c.reels, c.projects + " products"], ["Paid in total", money(c.paid)]])}
      <div><div class="card-head"><h2>Videos</h2></div><div class="products">${c.projects_list.map(p => projectCard({ ...p, client_email: null })).join("") || `<div class="empty" style="grid-column:1/-1">No videos yet.</div>`}</div></div>
      <div><div class="card-head"><h2>Payments</h2></div>${c.payments.length ? `<div class="table"><table><tr><th>Period</th><th>Plan</th><th>Amount</th><th class="hide-sm">How</th><th></th></tr>${c.payments.map(p => `<tr><td>${date(p.starts)} – ${date(p.ends)}</td><td>${esc(p.plan_name || "")}</td><td class="num">${money(p.amount, p.currency)}</td><td class="hide-sm">${esc(p.method)}${p.note ? ` <span class="mute">· ${esc(p.note)}</span>` : ""}</td><td><button class="btn ghost sm" data-delsub="${p.id}">${ic("trash")}</button></td></tr>`).join("")}</table></div>` : `<div class="empty" style="padding:24px">No payments.</div>`}</div></div>`;
    $("#pro").onclick = () => {
      const b = modal(`<h2>${s ? "Add a month" : "Switch Pro on"}</h2><p class="mute">For a payment you received yourself (bKash, bank, cash…). ${s ? "It starts when the current one ends." : "It starts now."}</p><form id="sf" style="margin-top:16px">
        <div class="grid2"><div class="field"><label>Plan</label><select name="plan_id">${plans.filter(p => p.active).map(p => `<option value="${p.id}">${esc(p.name)} · ${money(p.price, p.currency)}</option>`).join("")}</select></div>
        <div class="field"><label>Days</label><input name="days" type="number" min="1" value="30"></div>
        <div class="field"><label>Amount received</label><input name="amount" type="number" step="0.01" placeholder="the plan's price"></div>
        <div class="field"><label>How they paid</label><input name="method" placeholder="bKash, bank, cash…"></div></div>
        <div class="field"><label>Note</label><input name="note" placeholder="Transaction ID"></div>
        <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn dark">Save</button></div></form>`);
      $("#sf", b).onsubmit = async e => {
        e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
        try { await api(`/admin/clients/${id}/subscriptions`, { method: "POST", body: { plan_id: +d.plan_id, days: +d.days || null, amount: d.amount === "" ? null : +d.amount, method: d.method, note: d.note } }); closeModal(); toast("Pro is on"); route(); } catch (x) { toast(x.message); }
      };
    };
    $("#more").onclick = () => {
      const b = modal(`<h2>${esc(c.company || c.email)}</h2><form id="ef" style="margin-top:14px"><div class="grid2"><div class="field"><label>Name</label><input name="name" value="${esc(c.name)}"></div><div class="field"><label>Brand</label><input name="company" value="${esc(c.company)}"></div><div class="field"><label>Phone</label><input name="phone" value="${esc(c.phone)}"></div><div class="field"><label>New password</label><input name="password" minlength="8" placeholder="leave empty to keep"></div></div>
        <div class="row between"><div class="row"><button type="button" class="btn ${c.disabled ? "ghost" : "danger"}" id="dis">${c.disabled ? "Switch on" : "Switch off"}</button><button type="button" class="btn danger" id="del">${ic("trash")}Delete</button></div><button class="btn dark">Save</button></div></form>`);
      $("#ef", b).onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); if (!d.password) delete d.password; try { await api("/admin/clients/" + id, { method: "PATCH", body: d }); closeModal(); toast("Saved"); route(); } catch (x) { toast(x.message); } };
      $("#dis", b).onclick = async () => { await api("/admin/clients/" + id, { method: "PATCH", body: { disabled: !c.disabled } }); closeModal(); route(); };
      $("#del", b).onclick = async () => { closeModal(); if (await confirmBox("Delete this client?", "Their account, videos and payment records are removed for good.", "Delete", true)) { await api("/admin/clients/" + id, { method: "DELETE" }); go("clients"); } };
    };
    $$("[data-delsub]").forEach(el => el.onclick = async () => { if (await confirmBox("Remove this payment?", "The Pro time it gave is taken away too.", "Remove", true)) { await api("/admin/subscriptions/" + el.dataset.delsub, { method: "DELETE" }); route(); } });
  };
  routes.payments = async () => {
    const ps = await api("/admin/payments");
    const by = {}; ps.forEach(p => by[p.currency || "USD"] = (by[p.currency || "USD"] || 0) + p.amount);
    page().innerHTML = head("Payments", "", "Card payments and the ones you entered by hand.")
      + `<div class="stack">${stats([["Payments", ps.length], ["Total", Object.entries(by).map(([c, s]) => money(s, c)).join(" + ") || money(0)], ["By card", ps.filter(p => p.method === "Card").length], ["By hand", ps.filter(p => p.method !== "Card").length]])}
      ${ps.length ? `<div class="table"><table><tr><th>Client</th><th>Amount</th><th class="hide-sm">Plan</th><th class="hide-sm">How</th><th>Date</th></tr>${ps.map(p => `<tr class="click" data-cl="${p.user_id}"><td><div class="who"><span class="avatar">${esc(initials(p))}</span><div><b>${esc(p.company || p.name || p.email || "Deleted")}</b><span>${esc(p.email || "")}</span></div></div></td><td class="num">${money(p.amount, p.currency)}</td><td class="hide-sm">${esc(p.plan_name || "")}</td><td class="hide-sm">${esc(p.method)}</td><td class="mute">${date(p.created)}</td></tr>`).join("")}</table></div>` : `<div class="empty"><div class="ic">${ic("receipt")}</div>No payments yet.</div>`}</div>`;
    wireClientRows();
  };
  routes.plans = async () => {
    const ps = await api("/admin/plans");
    page().innerHTML = head("Plans", "", "What clients pay. The cheapest active plan is the one on the home page.", `<button class="btn dark" id="addp">${ic("plus")}New plan</button>`)
      + `<div class="products">${ps.map(p => `<div class="card" style="cursor:pointer" data-plan="${p.id}"><div class="row between"><b style="font-size:16px">${esc(p.name)}</b>${p.active ? '<span class="tag g">On sale</span>' : '<span class="tag">Hidden</span>'}</div>
        <div style="font-size:32px;font-weight:650;letter-spacing:-.04em;margin:10px 0 2px">${money(p.price, p.currency)}</div><div class="mute">every ${p.days} days · ${p.reels ? p.reels + " reels" : "no reel limit"}</div></div>`).join("")}</div>`;
    const edit = p => {
      p = p || { name: "", price: 25, currency: "USD", days: 30, reels: 100, active: 1 };
      const b = modal(`<h2>${p.id ? "Edit plan" : "New plan"}</h2><form id="pf" style="margin-top:14px"><div class="grid2">
        <div class="field"><label>Name</label><input name="name" value="${esc(p.name)}" required></div><div class="field"><label>Price</label><input name="price" type="number" step="0.01" value="${p.price}" required></div>
        <div class="field"><label>Currency</label><input name="currency" value="${esc(p.currency || "USD")}" maxlength="3"></div><div class="field"><label>Days</label><input name="days" type="number" value="${p.days}"></div>
        <div class="field"><label>Reels a period <span class="dim">(0 = no limit)</span></label><input name="reels" type="number" value="${p.reels}"></div>
        <div class="field"><label>On sale</label><label class="switch"><input type="checkbox" name="active" ${p.active ? "checked" : ""}><span></span></label></div></div>
        <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn dark">Save</button></div></form>`);
      $("#pf", b).onsubmit = async e => {
        e.preventDefault(); const f = e.target;
        const d = { name: f.name.value, price: +f.price.value, currency: f.currency.value, days: +f.days.value, reels: +f.reels.value, active: f.active.checked };
        try { await api("/admin/plans" + (p.id ? "/" + p.id : ""), { method: p.id ? "PATCH" : "POST", body: d }); closeModal(); CFG = await api("/me"); route(); } catch (x) { toast(x.message); }
      };
    };
    $("#addp").onclick = () => edit();
    $$("[data-plan]").forEach(el => el.onclick = () => edit(ps.find(p => p.id == el.dataset.plan)));
  };
  routes.settings = async (sub) => {
    const v = await api("/admin/settings");
    const secret = (k, label, hint) => `<div class="field"><label>${label} ${v[k].set ? `<span class="tag g">Saved ${esc(v[k].hint)}</span>` : '<span class="tag o">Not set</span>'}</label><input name="${k}" type="password" autocomplete="off" placeholder="${v[k].set ? "Leave empty to keep" : "Paste the key"}"><div class="hint">${hint}</div></div>`;
    const text = (k, label, hint = "", type = "text") => `<div class="field"><label>${label}</label><input name="${k}" type="${type}" value="${esc(v[k])}"><div class="hint">${hint}</div></div>`;
    const sw = (k, label, hint) => `<div class="row between" style="margin-bottom:14px"><div><b style="font-weight:500">${label}</b><div class="hint" style="margin:0">${hint}</div></div><label class="switch"><input type="checkbox" name="${k}" ${v[k] === "1" ? "checked" : ""}><span></span></label></div>`;
    const tabs = { "": "API keys", limits: "Free tries & sign-up", brand: "Brand" };
    let body;
    if (!sub) body = `<div class="card"><div class="card-head"><h2>MetaMuse <span class="fade">AI video</span></h2><button type="button" class="btn ghost sm" id="tmuse">Test the connection</button></div>
        ${secret("muse_api_key", "API key", "From your MetaMuse / Meta AI developer account.")}
        <div class="grid2">${text("muse_base_url", "API address")}${text("muse_model", "Model")}
        <div class="field"><label>Use AI clips</label><select name="muse_mode">${[["off", "Off: photos only"], ["hook", "First scene of each reel"], ["all", "Every scene"]].map(([k, t]) => `<option value="${k}" ${v.muse_mode === k ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        ${text("muse_clips", "Clips per product", "Shared between its reels, to keep the cost down.", "number")}${text("muse_seconds", "Seconds per clip", "", "number")}</div></div>
      <div class="card"><div class="card-head"><h2>Claude <span class="fade">scripts</span></h2>${v._claude ? '<span class="tag g">Connected</span>' : '<span class="tag">Built-in writer</span>'}</div>${secret("anthropic_api_key", "Anthropic API key", "Optional. Better, more varied scripts. Without it the built-in writer is used.")}</div>
      <div class="card"><div class="card-head"><h2>Stripe <span class="fade">card payments</span></h2>${v._card ? '<span class="tag g">Connected</span>' : '<span class="tag o">Off: Pro is switched on by hand</span>'}</div>
        ${secret("stripe_secret_key", "Secret key", "sk_live_… from the Stripe dashboard → Developers → API keys.")}
        ${secret("stripe_webhook_secret", "Webhook signing secret", `Add the endpoint <code>${location.origin}/api/r/billing/webhook</code> (events checkout.session.completed and invoice.paid), then paste its whsec_… here.`)}</div>`;
    else if (sub === "limits") body = `<div class="card">${sw("signup_open", "Clients can open accounts", "Off: only you add clients.")}${sw("muse_for_trials", "MetaMuse for free tries", "It costs money for every visitor who pastes a link.")}
        <div class="grid2">${text("try_count", "Reels in a free try", "Shown blurred until they pay.", "number")}${text("try_per_day", "Free tries per visitor a day", "", "number")}</div></div>`;
    else body = `<div class="card"><div class="grid2">${text("brand", "Brand name", "On the home page and the dashboard.")}${text("watermark", "Word on the blurred previews")}</div>
        <div class="field"><label>Payment note</label><textarea name="pay_note">${esc(v.pay_note)}</textarea><div class="hint">Shown on Subscription while card payments are off.</div></div></div>`;
    page().innerHTML = head("Settings", tabs[sub || ""], "") + `<form id="sf" class="stack">${body}<div class="row end"><span class="err" id="serr"></span><button class="btn dark">Save</button></div></form>`;
    $("#sf").onsubmit = async e => {
      e.preventDefault(); const vals = {};
      $$("input,select,textarea", e.target).forEach(el => { if (!el.name) return; if (el.type === "checkbox") vals[el.name] = el.checked ? "1" : "0"; else if (el.type === "password") { if (el.value) vals[el.name] = el.value; } else vals[el.name] = el.value; });
      try { await api("/admin/settings", { method: "PATCH", body: { values: vals } }); CFG = await api("/me"); toast("Saved"); route(); } catch (x) { $("#serr").textContent = x.message; }
    };
    $("#tmuse") && ($("#tmuse").onclick = async e => { e.target.disabled = true; e.target.textContent = "Testing… (up to a few minutes)"; try { const r = await api("/admin/settings/test-muse", { method: "POST" }); toast(`MetaMuse works: ${Math.round(r.bytes / 1024)} KB clip`); } catch (x) { toast(x.message); } e.target.disabled = false; e.target.textContent = "Test the connection"; });
  };
}

boot();
