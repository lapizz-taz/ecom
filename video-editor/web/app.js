const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const state = { files: [], project: null, style: null, aspect: "9:16", wordsCut: new Set(), wordsText: {}, render: null,
  taps: [], answers: {}, ytPlayer: null };

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.detail || `Request failed (${r.status})`);
  return j;
}
const post = (p, body) => api(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function status(el, text, cls = "", progress = null) {
  el.className = "status " + cls;
  el.innerHTML = `${text}${progress !== null ? `<div class="bar"><i style="width:${Math.round(progress * 100)}%"></i></div>` : ""}`;
}

async function waitJob(job, el) {
  while (true) {
    const j = await api(`/api/jobs/${job.id}`);
    if (j.status === "done") { status(el, ""); return j.result; }
    if (j.status === "error") { status(el, j.error, "err"); throw new Error(j.error); }
    status(el, j.message, "", j.progress);
    await new Promise(r => setTimeout(r, 900));
  }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------- health ----------
api("/api/health").then(h => {
  if (!h.whisper) {   // English-only install: no Bangla speech model
    const sel = $("#language"); sel.innerHTML = '<option value="en">English</option>'; sel.disabled = true;
  }
  $("#health").textContent = `Speech: ${h.parakeet ? "Parakeet (English) + " : ""}${h.whisper ? "Whisper " + h.whisper + " (Bangla)" : "English only"} · ` +
    (h.claude ? "Claude reads unusual change requests" : "Change requests: built-in rules");
}).catch(() => {});

// ---------- 1. footage ----------
const drop = $("#drop");
["dragover", "dragenter"].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach(e => drop.addEventListener(e, () => drop.classList.remove("over")));
drop.addEventListener("drop", ev => { ev.preventDefault(); setFiles([...ev.dataTransfer.files]); });
$("#files").addEventListener("change", ev => setFiles([...ev.target.files]));
function setFiles(fs) {
  state.files = fs.filter(f => f.type.startsWith("video/") || /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(f.name));
  $("#upload").disabled = !state.files.length;
  $("strong", drop).textContent = state.files.length ? state.files.map((f, i) => (i ? "+ " : "") + f.name).join("  ") : "Drop your clip here";
}
$("#upload").onclick = async () => {
  const el = $("#footage-status");
  const fd = new FormData();
  state.files.forEach(f => fd.append("files", f));
  fd.append("language", $("#language").value);
  $("#upload").disabled = true;
  try {
    status(el, "Uploading…");
    const r = await uploadWithProgress("/api/projects", fd, p => status(el, "Uploading…", "", p));
    state.project = r.project;
    history.replaceState(null, "", "#p=" + r.project.id);
    await waitJob(r.job, el);
    state.project = await api(`/api/projects/${state.project.id}`);
    const t = state.project.transcript;
    status(el, `Ready. Heard ${t.words.length} words in ${t.language === "bn" ? "Bangla" : "English"}, ${t.duration.toFixed(0)} s of footage.`, "ok");
    refreshGo();
  } catch (e) { status(el, e.message, "err"); }
  $("#upload").disabled = false;
};
function uploadWithProgress(url, fd, onp) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open("POST", url);
    x.upload.onprogress = e => e.lengthComputable && onp(e.loaded / e.total);
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status < 300 ? res(j) : rej(new Error(j.detail || "Upload failed")); };
    x.onerror = () => rej(new Error("Upload failed"));
    x.send(fd);
  });
}

// ---------- 2. styles ----------
$$(".tab").forEach(t => t.onclick = () => {
  $$(".tab").forEach(x => x.classList.toggle("on", x === t));
  $$(".pane").forEach(p => p.classList.toggle("on", p.id === "pane-" + t.dataset.tab));
});

function tags(s) {
  const p = s.pacing, c = s.captions, z = s.zoom, col = s.color, m = s.music;
  const out = [`cut every ${p.target_shot_sec.toFixed(1)}s`];
  out.push(c.enabled ? `${c.words_per_caption} word${c.words_per_caption > 1 ? "s" : ""}${c.uppercase ? " CAPS" : ""}` : "no captions");
  if (z.punch_in) out.push(`zoom ${Math.round((z.scale - 1) * 100)}%`);
  if (s.transitions.kind !== "cut" && s.transitions.frequency > 0) out.push(s.transitions.kind);
  if (col.bw) out.push("b&w"); else if (col.bw_shots > 0.2) out.push("b&w cutaways");
  out.push(m.enabled ? `${m.genre} ${Math.round(m.bpm)}bpm` : "no music");
  return out.map(x => `<span>${esc(x)}</span>`).join("");
}
function swatch(s) {
  const c = s.color;
  const sat = c.bw ? 0 : Math.min(100, 45 * c.saturation);
  const hue = 30 + 30 * c.warmth;
  const cols = [`hsl(${hue - 20} ${sat}% 30%)`, `hsl(${hue} ${sat}% 50%)`, s.captions.highlight, s.captions.color];
  return `<div class="swatch">${cols.map(x => `<i style="background:${x}"></i>`).join("")}</div>`;
}
function styleCard(s) {
  const d = document.createElement("div");
  d.className = "style" + (state.style && state.style.id === s.id ? " on" : "");
  d.innerHTML = `${s.builtin ? "" : `<button class="del" title="Delete">×</button><div class="mine">My style</div>`}
    <h4>${esc(s.name)}</h4><p>${esc(s.description || "")}</p>${swatch(s)}<div class="tags">${tags(s)}</div>`;
  d.onclick = ev => { if (ev.target.classList.contains("del")) return; pickStyle(s); };
  const del = $(".del", d);
  if (del) del.onclick = async () => { if (confirm(`Delete “${s.name}”?`)) { await api(`/api/styles/${s.id}`, { method: "DELETE" }); loadStyles(); } };
  return d;
}
async function loadStyles() {
  const list = await api("/api/styles");
  const g = $("#styles");
  g.innerHTML = "";
  list.forEach(s => g.appendChild(styleCard(s)));
}
function pickStyle(s) {
  state.style = s;
  $$(".style").forEach(x => x.classList.remove("on"));
  $$(".style").forEach(x => { if ($("h4", x).textContent === s.name) x.classList.add("on"); });
  $("#chosen").innerHTML = `Style: <b>${esc(s.name)}</b>`;
  refreshGo();
}
loadStyles();

function showStyleResult(box, st) {
  const rep = (st.analysis && st.analysis.report) || [];
  box.innerHTML = `<div class="report"><b>${esc(st.name)}</b><ul>${rep.map(r => `<li>${esc(r)}</li>`).join("")}</ul>
    <div class="row"><button class="btn use">Use this style</button><input class="text name" value="${esc(st.name)}"><button class="btn ghost save">Save to my styles</button></div></div>`;
  $(".use", box).onclick = () => pickStyle(st);
  $(".save", box).onclick = async () => {
    const saved = await post("/api/styles", { style: st, name: $(".name", box).value });
    await loadStyles(); pickStyle(saved);
    $(".save", box).textContent = "Saved"; $(".save", box).disabled = true;
  };
  pickStyle(st);
}

$("#ref-file").addEventListener("change", async ev => {
  const f = ev.target.files[0]; if (!f) return;
  const el = $("#ref-status");
  const fd = new FormData(); fd.append("file", f); fd.append("name", "Like " + f.name.replace(/\.[^.]+$/, "").slice(0, 40));
  try {
    status(el, "Uploading the reference…");
    const job = await uploadWithProgress("/api/references/upload", fd, p => status(el, "Uploading the reference…", "", p));
    const st = await waitJob(job, el);
    status(el, "Style measured. The reference video has been deleted.", "ok");
    showStyleResult($("#ref-result"), st);
  } catch (e) { status(el, e.message, "err"); }
  ev.target.value = "";
});

// ---------- YouTube (embedded player only, nothing downloaded) ----------
let ytReady = null;
function loadYTApi() {
  if (ytReady) return ytReady;
  ytReady = new Promise(res => {
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s);
  });
  return ytReady;
}
$("#yt-load").onclick = async () => {
  const el = $("#yt-status");
  try {
    const info = await api("/api/youtube/id?url=" + encodeURIComponent($("#yt-url").value));
    $("#yt-box").hidden = false;
    state.taps = []; $("#yt-count").textContent = "0";
    $(".yt-player").style.aspectRatio = info.is_short ? "9 / 16" : "16 / 9";
    $(".yt-player").style.maxHeight = info.is_short ? "560px" : "";
    await loadYTApi();
    if (state.ytPlayer) state.ytPlayer.loadVideoById(info.id);
    else state.ytPlayer = new YT.Player("yt-player", { videoId: info.id, host: "https://www.youtube-nocookie.com",
      playerVars: { playsinline: 1, rel: 0 } });
    status(el, "Play the video and tap at every cut. Taps only count while it plays.");
  } catch (e) { status(el, e.message, "err"); }
};
function tap() {
  const p = state.ytPlayer;
  if (!p || !p.getPlayerState || p.getPlayerState() !== 1) return;
  state.taps.push(p.getCurrentTime());
  $("#yt-count").textContent = state.taps.length;
}
$("#yt-tap").onclick = tap;
document.addEventListener("keydown", ev => {
  if (ev.code === "Space" && $("#pane-youtube").classList.contains("on") && !$("#yt-box").hidden && document.activeElement.tagName !== "INPUT") {
    ev.preventDefault(); tap();
  }
});
$("#yt-reset").onclick = () => { state.taps = []; $("#yt-count").textContent = "0"; };
$$(".q").forEach(q => $$("b", q).forEach(b => b.onclick = () => {
  const on = !b.classList.contains("on");
  $$("b", q).forEach(x => x.classList.remove("on"));
  if (on) { b.classList.add("on"); state.answers[q.dataset.q] = b.dataset.v; } else delete state.answers[q.dataset.q];
}));
$("#yt-make").onclick = async () => {
  const el = $("#yt-status");
  try {
    const job = await post("/api/references/youtube", { url: $("#yt-url").value, taps: state.taps, answers: state.answers });
    const r = await waitJob(job, el);
    status(el, r.meta.title ? `Style made from “${r.meta.title}”.` : "Style made.", "ok");
    showStyleResult($("#yt-result"), r.style);
  } catch (e) { status(el, e.message, "err"); }
};

// ---------- 3. edit ----------
$$("#aspect button").forEach(b => b.onclick = () => {
  $$("#aspect button").forEach(x => x.classList.toggle("on", x === b)); state.aspect = b.dataset.a;
});
function refreshGo() { $("#go").disabled = !(state.project && state.project.transcript && state.style); }
$("#go").onclick = async () => {
  const el = $("#edit-status");
  $("#go").disabled = true;
  try {
    const job = await post(`/api/projects/${state.project.id}/render`, { style: state.style, aspect: state.aspect });
    const r = await waitJob(job, el);
    status(el, `Done: ${r.duration.toFixed(1)} s, ${r.shots} shots.`, "ok");
    await showResult();
  } catch (e) { status(el, e.message, "err"); }
  refreshGo();
};

async function showResult(n) {
  const p = state.project = await api(`/api/projects/${state.project.id}`);
  const r = n ? p.renders.find(x => x.n === n) : p.renders[p.renders.length - 1];
  state.render = r;
  $("#result").hidden = false;
  const url = `/api/projects/${p.id}/renders/${r.file}`;
  const v = $("#video");
  v.src = url + "?t=" + r.at; v.poster = url.replace(/\.mp4$/, ".jpg");
  $("#download").href = url + "?download=1";
  const vs = $("#versions");
  vs.innerHTML = "";
  [...p.renders].reverse().forEach(x => {
    const b = document.createElement("button");
    b.className = x.n === r.n ? "on" : "";
    b.textContent = `Version ${x.n} · ${x.aspect} · ${x.duration.toFixed(0)} s · ${x.note || x.style}`;
    b.onclick = () => showResult(x.n);
    vs.appendChild(b);
  });
  drawWords();
  $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
}

function drawWords() {
  const p = state.project, box = $("#words");
  const removed = new Set(p.edits.removed_words || []);
  state.wordsCut = new Set(removed); state.wordsText = {};
  box.innerHTML = "";
  p.transcript.words.forEach(w => {
    const s = document.createElement("span");
    s.textContent = (p.edits.text && p.edits.text[w.i]) || w.w;
    s.dataset.i = w.i;
    if (removed.has(w.i)) s.className = "cut";
    s.onclick = () => { s.classList.toggle("cut"); s.classList.contains("cut") ? state.wordsCut.add(w.i) : state.wordsCut.delete(w.i); wordsDirty(); };
    s.ondblclick = ev => {
      ev.preventDefault();
      s.classList.toggle("cut"); s.classList.contains("cut") ? state.wordsCut.add(w.i) : state.wordsCut.delete(w.i);
      const t = prompt("Correct this word", s.textContent);
      if (t !== null && t !== s.textContent) { s.textContent = t; s.classList.add("changed"); state.wordsText[w.i] = t; }
      wordsDirty();
    };
    box.appendChild(s); box.appendChild(document.createTextNode(" "));
  });
  $("#apply-words").disabled = true;
}
function wordsDirty() { $("#apply-words").disabled = false; }
$("#apply-words").onclick = async () => {
  const p = state.project, before = new Set(p.edits.removed_words || []);
  const removed = [...state.wordsCut].filter(i => !before.has(i));
  const restored = [...before].filter(i => !state.wordsCut.has(i));
  await api(`/api/projects/${p.id}/words`, { method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ removed, restored, text: state.wordsText }) });
  const el = $("#edit-status");
  try {
    const job = await post(`/api/projects/${p.id}/render`, { style: p.style, aspect: p.aspect });
    await waitJob(job, el);
    await showResult();
  } catch (e) { status(el, e.message, "err"); }
};

// highlight the word being spoken (maps player time → words of this version)
$("#video").addEventListener("timeupdate", () => {
  const p = state.project; if (!p || !p.edit) return;
  const t = $("#video").currentTime;
  const w = p.edit.words.find(x => x.s <= t && t <= x.e + 0.05);
  $$("#words span.now").forEach(x => x.classList.remove("now"));
  if (w) { const s = $(`#words span[data-i="${w.i}"]`); if (s) s.classList.add("now"); }
});

// ---------- changes in plain words ----------
function say(text, cls) { const d = document.createElement("div"); d.className = "msg " + cls; d.textContent = text; $("#chat").appendChild(d); $("#chat").scrollTop = 1e9; }
$$("#chips b").forEach(b => b.onclick = () => { $("#ask-text").value = b.textContent; $("#ask").requestSubmit(); });
$("#ask").onsubmit = async ev => {
  ev.preventDefault();
  const text = $("#ask-text").value.trim(); if (!text) return;
  $("#ask-text").value = "";
  say(text, "me");
  const v = $("#video");
  const playhead = v.currentTime > 0 ? v.currentTime : null;
  const el = $("#edit-status");
  try {
    const job = await post(`/api/projects/${state.project.id}/command`, { text, playhead });
    const r = await waitJob(job, el);
    say((r.notes || []).join(" ") || "Done.", "ai");
    await showResult();
  } catch (e) { say(e.message, "ai err"); }
};
$("#save-style").onclick = async () => {
  const name = prompt("Name for this style", (state.project.style.name || "My style").replace(/^Like /, "My "));
  if (!name) return;
  const saved = await post("/api/styles", { style: state.project.style, name });
  await loadStyles(); pickStyle(saved);
  say(`Saved “${saved.name}” to your styles.`, "ai");
};

// ---------- reopen a project from its link (#p=<id>) ----------
(async () => {
  const m = location.hash.match(/p=([\w-]+)/);
  if (!m) return;
  try {
    state.project = await api(`/api/projects/${m[1]}`);
    const t = state.project.transcript;
    if (t) status($("#footage-status"), `Project reopened: ${t.words.length} words in ${t.language === "bn" ? "Bangla" : "English"}.`, "ok");
    if (state.project.style) pickStyle(state.project.style);
    if (state.project.renders && state.project.renders.length) await showResult();
    refreshGo();
  } catch (e) { history.replaceState(null, "", location.pathname); }
})();
