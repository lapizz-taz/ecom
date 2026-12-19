// Home page: the paste-a-link box, its live steps, and the blurred reels that Pro unlocks.
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sym = c => ({ USD: "$", BDT: "৳", EUR: "€", GBP: "£", INR: "₹" }[(c || "USD").toUpperCase()] || (c + " "));
const money = (v, c) => sym(c) + Number(v || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
let ME = null, TRY = 6, timer = null;

$("#year").textContent = new Date().getFullYear();
document.querySelectorAll("[data-focus-gen]").forEach(a => a.addEventListener("click", e => {
  e.preventDefault(); scrollTo({ top: 0, behavior: "smooth" }); setTimeout(() => $("#gen-url").focus(), 450);
}));

fetch("/api/r/me").then(r => r.json()).then(m => {
  ME = m.user; TRY = m.try_count || 6;
  document.querySelectorAll(".brand-name").forEach(e => e.textContent = m.brand || "Reel Studio");
  if (m.brand) document.title = `${m.brand} · 50 product reels from one link`;
  if (m.plan) {
    document.querySelectorAll(".plan-price").forEach(e => e.textContent = money(m.plan.price, m.plan.currency));
    document.querySelectorAll(".plan-name").forEach(e => e.textContent = m.plan.name);
    document.querySelectorAll(".plan-reels").forEach(e => e.textContent = m.plan.reels || "Unlimited");
  }
  document.querySelectorAll(".try-count").forEach(e => e.textContent = TRY);
  if (ME) {
    const dash = ME.role === "admin" ? "/admin/" : "/app/";
    $("#nav-signin").hidden = true;
    $("#nav-start").textContent = "Open dashboard"; $("#nav-start").href = dash;
  }
  const last = localStorage.getItem("rs-try");
  if (last && location.hash !== "#new") follow(+last, true);
}).catch(() => {});

// ---------------- the generator ----------------
const ORDER = ["verify", "read", "audience", "write", "render"];
let shown = -1, target = 0, stepTimer = null, project = null;

function setTarget(i) { target = Math.max(target, i); if (!stepTimer) tick(); }
function tick() {
  // walk the steps one at a time, so each one is seen even when the server is fast
  if (shown >= target) { stepTimer = null; return; }
  shown++;
  ORDER.forEach((k, i) => {
    const li = $(`[data-s="${k}"]`);
    li.className = i < shown ? "ok" : i === shown ? "on" : "";
  });
  stepTimer = setTimeout(() => { stepTimer = null; tick(); }, 650);
}
function allDone() {
  clearTimeout(stepTimer); stepTimer = null;
  const finish = () => { if (shown < ORDER.length - 1) { setTarget(ORDER.length - 1); setTimeout(finish, 700); return; }
    ORDER.forEach(k => $(`[data-s="${k}"]`).className = "ok"); };
  finish();
}

$("#gen").addEventListener("submit", async e => {
  e.preventDefault();
  const url = $("#gen-url").value.trim(), err = $("#gen-err"), btn = $("#gen button");
  err.textContent = "";
  if (!/\.[a-z]{2,}|\d+\.\d+\.\d+\.\d+|localhost/i.test(url)) { err.textContent = "Paste the link of one product page, like yourstore.com/products/hoodie"; return; }
  btn.disabled = true;
  try {
    const r = await fetch("/api/r/try", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.detail || "Something went wrong. Try again.");
    if (j.full) { location.href = "/app/#project/" + j.id; return; }
    localStorage.setItem("rs-try", j.id);
    follow(j.id);
  } catch (x) { err.textContent = x.message; }
  finally { btn.disabled = false; }
});

function follow(id, resumed) {
  project = id; shown = -1; target = 0; clearTimeout(timer);
  const run = $("#run"); run.hidden = false;
  $("#run-product").innerHTML = `<div class="rp-img skel"></div><div class="rp-text"><div class="skel line w60"></div><div class="skel line w40"></div></div>`;
  $("#run-reels").innerHTML = ""; $("#unlock").hidden = true; $("#run-count").textContent = "";
  ORDER.forEach(k => $(`[data-s="${k}"]`).className = "");
  setTarget(0);
  if (!resumed) setTimeout(() => run.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  poll();
}

async function poll() {
  let p;
  try {
    const r = await fetch("/api/r/try/" + project);
    if (r.status === 404) { localStorage.removeItem("rs-try"); $("#run").hidden = true; return; }
    p = await r.json();
  } catch { timer = setTimeout(poll, 3000); return; }
  render(p);
  if (!["done", "error"].includes(p.status)) timer = setTimeout(poll, 2000);
}

function render(p) {
  const prod = p.product || {}, st = p.store || {};
  if (p.status === "error") {
    const li = $(`[data-s="${ORDER[Math.max(0, shown)]}"]`); li.className = "bad";
    $("#gen-err").textContent = p.message || "We could not read that page.";
    localStorage.removeItem("rs-try");
    return;
  }
  if (p.status !== "new") setTarget(1);
  if (prod.title) {
    setTarget(2);
    const img = (prod.images || [])[0];
    $("#run-product").innerHTML = `<div class="rp-img" style="background-image:url('${esc(img)}')"></div>
      <div class="rp-text"><b>${esc(prod.title)}</b><div class="rp-price">${prod.price != null ? money(prod.price, prod.currency || "BDT") : ""}${prod.compare_at > prod.price ? `<s>${money(prod.compare_at, prod.currency || "BDT")}</s>` : ""}</div>
      ${st.audience ? `<span class="rp-aud">${esc(st.audience)}</span>` : ""}</div>`;
  }
  if (["writing", "ai_clips", "rendering", "done"].includes(p.status)) setTarget(3);
  const reels = p.reels || [];
  if (reels.length) setTarget(4);
  const done = reels.filter(r => r.status === "done").length;
  if (reels.length) $("#run-count").textContent = `${done}/${reels.length}`;
  drawReels(reels);
  if (p.status === "done") {
    allDone();
    const u = $("#unlock"); u.hidden = false;
    $("#unlock-btn").href = ME && ME.role === "client" ? `/app/#project/${p.id}` : `/app/#signup?next=project/${p.id}`;
  }
}

function drawReels(reels) {
  const box = $("#run-reels");
  const n = Math.max(reels.length, TRY);
  if (box.children.length !== n + 1) {
    box.innerHTML = Array.from({ length: n }, (_, i) => `<div class="rr wait" data-i="${i}"><span class="n">#${String(i + 1).padStart(2, "0")}</span></div>`).join("")
      + `<div class="rr more">+${Math.max(0, 50 - n)}<small>more with Pro</small></div>`;
  }
  reels.forEach((r, i) => {
    const el = box.children[i];
    if (r.status === "done" && el.classList.contains("wait")) {
      el.classList.remove("wait");
      el.style.backgroundImage = `url('/api/r/reels/${r.id}/poster')`;
      el.innerHTML = `<div class="lock"><span><svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></span></div><span class="n">#${String(r.n).padStart(2, "0")}</span>`;
      el.onclick = () => {
        el.innerHTML = `<video src="/api/r/reels/${r.id}/preview" autoplay muted loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></video><span class="n">#${String(r.n).padStart(2, "0")}</span>`;
      };
    }
  });
}

// pause the showcase videos that are off screen
const io = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause()));
document.querySelectorAll(".phones video").forEach(v => io.observe(v));
