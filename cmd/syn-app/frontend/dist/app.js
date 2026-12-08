window.onerror = (msg, src, line) => toast(`Interface error: ${msg} (${String(src).split("/").pop()}:${line})`, "err");
window.onunhandledrejection = (e) => toast(String(e.reason?.message || e.reason), "err");

const go = () => window.go.main.App;
const rt = () => window.runtime;
const $  = (id) => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let state    = { repos: [], loggedIn: false, watching: false };
let selected = localStorage.getItem("selected");
let detail   = null;
let filter   = "";
let prefs    = { watchOnLaunch: false, startWithOS: false };
let hasEditor = false;
const busy   = new Set();

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (n) => `<svg><use href="#i-${n}"/></svg>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const fmtMins = (m) => m % 60 === 0 && m >= 60 ? `${m / 60} h` : `${m} min`;

// ============================================================ toast + log

function toast(msg, kind = "ok") {
  if (!msg) return;
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.innerHTML = icon(kind === "err" ? "alert" : "check") + `<span>${esc(msg)}</span>`;
  $("toasts").appendChild(t);
  const kill = () => { t.classList.add("out"); setTimeout(() => t.remove(), 220); };
  t.onclick = kill;
  setTimeout(kill, kind === "err" ? 7000 : 3500);
  while ($("toasts").children.length > 4) $("toasts").firstChild.remove();
}

function logLine(text) {
  if (!text) return;
  const box = $("log");
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
  const p = document.createElement("p");
  p.textContent = text;
  if (/\[ERROR\]|FAILED|CONFLICT|error/i.test(text))   p.className = "l-err";
  else if (/\[WARN\]/.test(text))                      p.className = "l-warn";
  else if (/pushed|pulled|committed|up to date/i.test(text)) p.className = "l-ok";
  box.appendChild(p);
  if (stick) box.scrollTop = box.scrollHeight;
  while (box.children.length > 800) box.firstChild.remove();
  $("sb-last").textContent = text.replace(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d\S* /, "");
}

// ============================================================ status model

function kind(r) {
  if (busy.has(r.name) || r.busy) return "busy";
  if (r.error || r.conflict)       return "bad";
  if (!r.enabled)                  return "idle";
  if (r.behind)                    return "behind";
  if (r.ahead)                     return "ahead";
  if (r.dirty)                     return "dirty";
  return "ok";
}

function missing(r) { return /no such file|cannot find|not found|does not exist|not a git/i.test(r.error || ""); }

// ============================================================ render

function render() {
  $("view-boot").classList.add("hidden");
  $("ver").textContent = state.version && state.version !== "dev" ? "v" + state.version.replace(/^v/, "") : state.version || "";
  $("view-signin").classList.toggle("hidden", state.loggedIn);
  $("view-main").classList.toggle("hidden", !state.loggedIn);
  $("statusbar").classList.toggle("hidden", !state.loggedIn);

  $("btn-watch").classList.toggle("on", state.watching);
  $("watch-label").textContent = state.watching ? "Auto-sync on" : "Auto-sync off";
  $("sb-acct").textContent = state.account ? `GitHub · ${state.account}` : "";

  if (selected && !state.repos.some(r => r.name === selected)) selected = null;
  if (!selected && state.repos.length) selected = state.repos[0].name;
  if (selected) localStorage.setItem("selected", selected);

  renderSidebar();
  const any = state.repos.length > 0;
  $("blank").classList.toggle("hidden", any);
  $("detail").classList.toggle("hidden", !any || !selected);
  $("btn-syncall").disabled = !any || busy.size > 0;
}

function renderSidebar() {
  const list = state.repos.filter(r => !filter || r.name.toLowerCase().includes(filter));
  $("repo-count").textContent = state.repos.length || "";
  $("side-list").innerHTML = list.length ? list.map(r => {
    const k = kind(r);
    const b = [];
    if (r.behind) b.push(`<span class="bdg in">↓${r.behind}</span>`);
    if (r.ahead)  b.push(`<span class="bdg out">↑${r.ahead}</span>`);
    if (r.changed) b.push(`<span class="bdg mod">${r.changed}</span>`);
    const sub = k === "busy" ? "syncing…"
      : r.error ? (missing(r) ? "folder missing" : "error")
      : r.conflict ? "conflict"
      : !r.enabled ? "paused" + (r.lastSync ? " · " + r.lastSync : "")
      : r.lastSync ? "synced " + r.lastSync : "never synced";
    return `
    <div class="item ${r.name === selected ? "sel" : ""} ${r.enabled ? "" : "off"}" data-name="${esc(r.name)}" title="${esc(r.path)}">
      <span class="item-dot ${k}"></span>
      <div class="item-body">
        <div class="item-name">${esc(r.name)}</div>
        <div class="item-sub ${k === "bad" ? "bad" : ""}">${esc(sub)}</div>
      </div>
      <span class="badges">${b.join("")}</span>
    </div>`;
  }).join("") : `<div class="side-empty">${state.repos.length ? "Nothing matches" : ""}</div>`;

  $$(".item", $("side-list")).forEach(el => el.onclick = () => select(el.dataset.name));

  const c = { ok: 0, need: 0, bad: 0 };
  state.repos.forEach(r => {
    const k = kind(r);
    if (k === "bad") c.bad++; else if (k === "ok" || k === "idle") c.ok++; else c.need++;
  });
  const s = [];
  if (c.ok)   s.push(`<span><i style="background:var(--ok)"></i>${c.ok} in sync</span>`);
  if (c.need) s.push(`<span><i style="background:var(--accent)"></i>${c.need} pending</span>`);
  if (c.bad)  s.push(`<span><i style="background:var(--err)"></i>${c.bad} need attention</span>`);
  $("summary").innerHTML = s.join("");
}

function renderDetail() {
  const d = detail;
  if (!d || d.name !== selected) return;
  const r = state.repos.find(x => x.name === d.name) || d;
  const isBusy = busy.has(d.name) || r.busy;

  $("d-name").textContent = d.name;
  const chips = [];
  if (d.branch) chips.push(`<span class="chip" title="${esc(d.tracking)}">${icon("branch")}${esc(d.branch)}</span>`);
  if (d.private) chips.push(`<span class="chip">${icon("lock")}private</span>`);
  chips.push(d.enabled ? `<span class="chip" title="Auto-sync interval">${icon("sync")}every ${fmtMins(d.interval)}</span>`
                       : `<span class="chip">${icon("pause")}paused</span>`);
  $("d-chips").innerHTML = chips.join("");
  $("d-path").textContent = d.path;
  $("t-gh").classList.toggle("hidden", !d.slug);
  $("t-code").classList.toggle("hidden", !hasEditor);

  const broken = !!d.error;
  ["d-pull", "d-push", "d-sync"].forEach(id => $(id).disabled = isBusy || broken);
  $("d-sync").classList.toggle("busy", isBusy);
  $("t-folder").disabled = $("t-term").disabled = $("t-code").disabled = missing(d);

  // hero
  let h;
  if (isBusy)            h = ["out", "sync", "Syncing…", "Committing, pulling and pushing."];
  else if (d.error)      h = missing(d)
      ? ["bad", "alert", "Folder not found", d.path, `<button class="btn" data-act="relocate">Locate…</button><button class="btn btn-danger" data-act="remove">Remove</button>`]
      : ["bad", "alert", "Something went wrong", d.error, "", true];
  else if (d.conflict)   h = ["bad", "alert", "Conflict — needs a manual fix", d.conflict, `<button class="btn" data-act="term">Open terminal</button>`, true];
  else if (d.behind && d.ahead) h = ["in", "sync", `Diverged: ${d.behind} to pull, ${d.ahead} to push`, "Sync rebases your commits on top of the remote.", act("sync", "Sync now")];
  else if (d.behind)     h = ["in", "down", `${plural(d.behind, "commit")} to pull`, `${d.tracking || "The remote"} has moved ahead.`, act("pull", `Pull ${d.behind}`)];
  else if (d.ahead)      h = ["out", "up", `${plural(d.ahead, "commit")} to push`, `Not on ${d.tracking || "the remote"} yet.`, act("push", `Push ${d.ahead}`)];
  else if (d.dirty)      h = ["dirty", "diff", `${plural(d.changed, "uncommitted change")}`, "Sync commits them and pushes.", `<button class="btn" data-act="diff">Review</button>` + act("sync", "Commit & sync")];
  else if (!d.enabled)   h = ["idle", "pause", "Up to date · auto-sync paused", d.lastSync ? `Last synced ${d.lastSync}.` : "Never synced by this app."];
  else                   h = ["ok", "check", "Up to date", d.lastSync ? `Last synced ${d.lastSync}.` : `In step with ${d.tracking || "its remote"}.`];
  $("d-hero").className = "hero " + h[0];
  $("d-hero").innerHTML = `<div class="hero-ic">${icon(h[1])}</div>
    <div class="hero-t"><b>${esc(h[2])}</b><span class="${h[5] ? "wrap" : ""}">${esc(h[3])}</span></div>${h[4] || ""}`;
  $$("[data-act]", $("d-hero")).forEach(b => b.onclick = () => ({
    relocate: relocate, remove: removeRepo, term: () => tool("OpenTerminal"),
    sync: () => op("Sync"), pull: () => op("Pull"), push: () => op("Push"), diff: () => showDiff(),
  })[b.dataset.act]());


  // pending
  const groups = [];
  if (d.incoming?.length) groups.push(group("in", "down", "From remote", d.incoming));
  if (d.outgoing?.length) groups.push(group("out", "up", "To remote", d.outgoing));
  $("pending-body").innerHTML = groups.length ? groups.join("")
    : `<div class="empty-line">${icon("check")}Nothing waiting in either direction.</div>`;

  // files
  const files = d.files || [];
  $("files-count").textContent = files.length || "";
  $("btn-diff").disabled = !files.length;
  $("files-body").innerHTML = files.length
    ? files.map(f => {
        const i = f.path.lastIndexOf("/");
        const name = `${esc(f.path.slice(0, i + 1))}<b>${esc(f.path.slice(i + 1))}</b>`;
        return `<div class="frow" data-path="${esc(f.path)}" title="${esc(f.path)} — click to see the diff">
          <span class="ftag ${esc(f.status)}">${esc(f.status[0].toUpperCase())}</span>
          <span class="fpath"><bdi>${name}</bdi></span></div>`;
      }).join("")
    : `<div class="empty-line">${icon("check")}Working tree is clean.</div>`;
  $$(".frow", $("files-body")).forEach(el => el.onclick = () => showDiff(el.dataset.path));

  $("p-files").classList.toggle("hidden", !files.length);
  $("p-pending").classList.toggle("hidden", !groups.length);
  $("panels").classList.toggle("single", !files.length && !groups.length);
  $("panels").classList.toggle("three", !!files.length && !!groups.length);
  $("panels").classList.toggle("hidden", !!d.error);

  // commits
  $("commits-body").innerHTML = d.commits?.length
    ? d.commits.map(c => `
      <div class="crow" title="${esc(c.author)}">
        <span class="chash">${esc(c.hash)}</span>
        <span class="csub">${esc(c.subject)}</span>
        <span class="cwhen">${esc(c.when)}</span>
      </div>`).join("")
    : `<div class="empty-line">No commits yet.</div>`;
}

const act = (a, label) => `<button class="btn btn-primary" data-act="${a}">${icon(a === "pull" ? "down" : a === "push" ? "up" : "sync")}${esc(label)}</button>`;

function group(cls, ic, label, lines) {
  return `<div class="pend-group">
    <div class="pend-head ${cls}">${icon(ic)} ${label} · ${lines.length}</div>
    ${lines.map(l => `<div class="pend-line" title="${esc(l)}">${esc(l)}</div>`).join("")}
  </div>`;
}

function setStat(id, n, cls) {
  const el = $(id);
  el.querySelector(".stat-n").textContent = n || 0;
  el.className = "stat " + (n ? cls : "zero");
}

// ============================================================ data

let refreshing = null;
async function refresh(fetch = false) {
  if (refreshing && !fetch) return refreshing;
  refreshing = (async () => {
    try {
      state = await go().GetState(fetch);
      state.repos ||= [];
      render();
      if (selected) await loadDetail();
    } catch (e) { toast(String(e), "err"); }
  })();
  try { await refreshing; } finally { refreshing = null; }
}

async function loadDetail() {
  const want = selected;
  try {
    const d = await go().GetDetail(want);
    if (want !== selected) return;
    detail = d;
    renderDetail();
  } catch (e) { toast(String(e), "err"); }
}

async function select(name) {
  if (name === selected && detail?.name === name) return;
  selected = name;
  render();
  const cached = state.repos.find(r => r.name === name);
  if (cached) { detail = { ...cached, commits: detail?.name === name ? detail.commits : [], files: [], incoming: [], outgoing: [] }; renderDetail(); }
  await loadDetail();
}

// ============================================================ actions

async function op(kindName, name = selected) {
  if (!name || busy.has(name)) return;
  busy.add(name);
  render(); renderDetail();
  try {
    const res = await go()[kindName](name);
    (res.lines || []).forEach(l => logLine("    " + l));
    if (res.error) toast(`${name}: ${res.error}`, "err");
    else           toast(`${name}: ${res.summary || "done"}`, "ok");
  } catch (e) { toast(String(e), "err"); }
  busy.delete(name);
  await refresh();
}

async function syncAll() {
  const b = $("btn-syncall");
  const names = state.repos.filter(r => r.enabled && !r.error).map(r => r.name);
  if (!names.length) return toast("Every repository is paused or broken.", "err");
  names.forEach(n => busy.add(n));
  b.classList.add("busy"); b.querySelector("span").textContent = "Syncing…";
  render(); renderDetail();
  try {
    const res = await go().SyncAll();
    const bad = res.filter(r => r.error);
    bad.forEach(r => toast(`${r.repo}: ${r.error}`, "err"));
    toast(bad.length ? `Synced ${res.length - bad.length} of ${res.length}` : `All ${res.length} repositories synced`, bad.length ? "err" : "ok");
  } catch (e) { toast(String(e), "err"); }
  busy.clear();
  b.classList.remove("busy"); b.querySelector("span").textContent = "Sync all";
  await refresh();
}

async function fetchAll() {
  const b = $("btn-fetch");
  if (b.classList.contains("busy")) return;
  b.classList.add("busy");
  await refresh(true);
  b.classList.remove("busy");
  toast("Checked every remote", "ok");
}

async function toggleWatch() {
  try {
    state.watching = await go().ToggleWatch();
    render();
    toast(state.watching ? "Auto-sync on — enabled repositories sync on their interval" : "Auto-sync off", "ok");
  } catch (e) { toast(String(e), "err"); }
}

async function tool(method) {
  if (!detail) return;
  try { await go()[method](detail.path); } catch (e) { toast(String(e), "err"); }
}

async function relocate() {
  try {
    const p = await go().Relocate(selected);
    if (p) { toast("Folder updated", "ok"); closeModals(); await refresh(true); }
  } catch (e) { toast(String(e), "err"); }
}

// ============================================================ modals

function openModal(id) { $(id).classList.remove("hidden"); const f = $(id).querySelector("input:not([type=checkbox]):not([type=number])"); if (f) setTimeout(() => f.focus(), 30); }
function closeModals() { $$(".modal").forEach(m => m.classList.add("hidden")); }
const anyModal = () => $$(".modal").some(m => !m.classList.contains("hidden"));

function confirmBox(title, text, yes = "Remove") {
  return new Promise(res => {
    $("cf-title").textContent = title;
    $("cf-text").textContent = text;
    $("cf-yes").textContent = yes;
    $("modal-confirm").classList.remove("hidden");
    const done = (v) => { $("modal-confirm").classList.add("hidden"); res(v); };
    $("cf-yes").onclick = () => done(true);
    $("cf-no").onclick = () => done(false);
    $("cf-yes").focus();
  });
}

// ---- repo settings
let cfgMins = 15;
function setIntervalUI(m) {
  cfgMins = m;
  let hit = false;
  $$("#cfg-interval button").forEach(b => { const on = +b.dataset.m === m; b.classList.toggle("on", on); hit ||= on; });
  $("cfg-custom").value = hit ? "" : m;
}
function openCfg() {
  if (!detail) return;
  $("cfg-title").textContent = detail.name;
  $("cfg-enabled").checked = detail.enabled;
  $("cfg-path").textContent = detail.path;
  $("cfg-path").title = detail.path;
  setIntervalUI(detail.interval);
  openModal("modal-cfg");
}
async function saveCfg() {
  try {
    const custom = parseInt($("cfg-custom").value, 10);
    const mins = custom > 0 ? custom : cfgMins;
    if (mins !== detail.interval) await go().SetInterval(selected, mins);
    const on = $("cfg-enabled").checked;
    if (on !== detail.enabled) await go().SetEnabled(selected, on);
    closeModals();
    toast("Saved", "ok");
    await refresh();
  } catch (e) { toast(String(e), "err"); }
}
async function removeRepo() {
  const name = selected;
  if (!await confirmBox(`Remove ${name}?`, "synchronize stops tracking it. The folder and its files stay exactly where they are.")) return;
  try {
    await go().RemoveRepo(name);
    closeModals();
    selected = null; detail = null;
    toast(`${name} removed`, "ok");
    await refresh();
  } catch (e) { toast(String(e), "err"); }
}

// ---- app settings
async function openApp() {
  try { prefs = await go().GetPrefs(); } catch {}
  $("pref-watch").checked = prefs.watchOnLaunch;
  $("pref-boot").checked = prefs.startWithOS;
  $("app-acct").textContent = state.account || "—";
  $("app-ident").textContent = state.identity || "—";
  $("app-dir").textContent = state.configDir || "";
  $("app-ver").textContent = state.version || "";
  openModal("modal-app");
}
async function savePrefs() {
  const next = { watchOnLaunch: $("pref-watch").checked, startWithOS: $("pref-boot").checked };
  try { await go().SetPrefs(next); prefs = next; }
  catch (e) { toast(String(e), "err"); $("pref-boot").checked = prefs.startWithOS; }
}
async function signOut() {
  if (!await confirmBox("Sign out of GitHub?", "The token is deleted from this computer. Your repositories stay registered.", "Sign out")) return;
  try {
    if (state.watching) await go().ToggleWatch();
    await go().SignOut();
    closeModals();
    await refresh();
  } catch (e) { toast(String(e), "err"); }
}

// ---- diff
async function showDiff(focus) {
  if (!selected) return;
  $("diff-title").textContent = `Uncommitted changes — ${selected}`;
  $("diff-files").innerHTML = "";
  $("diff-body").innerHTML = `<div class="diff-empty">Loading…</div>`;
  openModal("modal-diff");
  let out = "";
  try { out = await go().Diff(selected); }
  catch (e) { $("diff-body").innerHTML = `<div class="diff-empty">${esc(e)}</div>`; return; }
  if (!out.trim()) { $("diff-body").innerHTML = `<div class="diff-empty">No changes.</div>`; return; }

  const files = [];
  let cur = null;
  for (const l of out.split("\n")) {
    if (l.startsWith("diff --git")) {
      const m = l.match(/ b\/(.+)$/);
      cur = { path: m ? m[1] : l, lines: [], add: 0, del: 0 };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^(index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/.test(l)) {
      if (/^(new file|deleted file|rename)/.test(l)) cur.lines.push(`<span class="hdr">${esc(l)}</span>`);
      continue;
    }
    let c = "";
    if (l.startsWith("@@")) c = "hunk";
    else if (l.startsWith("+")) { c = "add"; cur.add++; }
    else if (l.startsWith("-")) { c = "del"; cur.del++; }
    else if (l.startsWith("Binary")) c = "hdr";
    cur.lines.push(`<span class="${c}">${esc(l) || " "}</span>`);
  }
  $("diff-body").innerHTML = files.map((f, i) =>
    `<span class="file" id="df-${i}">${esc(f.path)}</span>${f.lines.join("")}`).join("");
  $("diff-files").innerHTML = files.map((f, i) =>
    `<div class="df" data-i="${i}" title="${esc(f.path)}"><span class="n"><span class="a">+${f.add}</span> <span class="d">−${f.del}</span></span><span><bdi>${esc(f.path)}</bdi></span></div>`).join("");
  const go2 = (i) => {
    $$(".df").forEach(x => x.classList.toggle("sel", +x.dataset.i === i));
    const el = $("df-" + i);
    if (el) $("diff-body").scrollTop = el.offsetTop - $("diff-body").offsetTop - 12 + (i === 0 ? 12 : 0);
  };
  $$(".df").forEach(x => x.onclick = () => go2(+x.dataset.i));
  const fi = focus ? files.findIndex(f => f.path === focus || f.path.endsWith("/" + focus)) : 0;
  requestAnimationFrame(() => go2(fi < 0 ? 0 : fi));
}

// ---- add repo
let ghAll = [], ghPick = "";
function openAdd() {
  $("add-err").textContent = "";
  $("gh-filter").value = "";
  ghPick = "";
  openModal("modal-add");
  loadGitHubList();
}
function renderGh() {
  const q = $("gh-filter").value.trim().toLowerCase();
  const taken = new Set(state.repos.map(r => r.slug).filter(Boolean));
  const list = ghAll.filter(s => !taken.has(s) && (!q || s.toLowerCase().includes(q)));
  $("gh-list").innerHTML = list.length
    ? list.map(s => { const [o, n] = s.split("/"); return `<div class="pick-i ${s === ghPick ? "sel" : ""}" data-s="${esc(s)}">${icon("gh")}<span>${esc(o)}/<b>${esc(n)}</b></span></div>`; }).join("")
    : `<div class="pick-msg">${ghAll.length ? "Nothing to add here" : "No repositories"}</div>`;
  $$(".pick-i").forEach(el => {
    el.onclick = () => { ghPick = el.dataset.s; renderGh(); };
    el.ondblclick = () => { ghPick = el.dataset.s; confirmAdd(); };
  });
}
async function loadGitHubList() {
  $("gh-list").innerHTML = `<div class="pick-msg">Loading your repositories…</div>`;
  try { ghAll = await go().ListGitHubRepos() || []; renderGh(); }
  catch (e) { $("gh-list").innerHTML = `<div class="pick-msg">${esc(e)}</div>`; }
}
async function confirmAdd() {
  const clone = !$("pane-clone").classList.contains("hidden");
  const err = $("add-err"), btn = $("btn-add-confirm");
  err.textContent = "";
  btn.disabled = true; btn.textContent = clone ? "Cloning…" : "Adding…";
  try {
    if (clone) {
      if (!ghPick) throw "Choose a repository first.";
      await go().CloneAndAdd(ghPick, $("clone-dest").value.trim());
      selected = ghPick.split("/")[1];
    } else {
      const p = $("local-path").value.trim();
      if (!p) throw "Choose a folder first.";
      await go().AddLocal(p);
      selected = p.replace(/[\\/]$/, "").split(/[\\/]/).pop();
    }
    closeModals();
    toast(`${selected} added`, "ok");
    await refresh(true);
  } catch (e) { err.textContent = String(e); }
  btn.disabled = false; btn.textContent = "Add repository";
}

// ---- sign in
async function signIn() {
  const err = $("signin-err"), btn = $("btn-signin");
  err.textContent = "";
  btn.disabled = true; btn.textContent = "Connecting…";
  try {
    const who = await go().SignIn($("pat").value);
    $("pat").value = "";
    toast(`Signed in as ${who}`, "ok");
    await refresh(true);
  } catch (e) { err.textContent = String(e); }
  btn.disabled = false; btn.textContent = "Connect";
}

// ============================================================ wiring

function toggleLog() {
  const hidden = $("logpane").classList.toggle("hidden");
  $("sb-caret").classList.toggle("open", !hidden);
  if (!hidden) $("log").scrollTop = $("log").scrollHeight;
}

function init() {
  $("win-min").onclick   = () => rt().WindowMinimise();
  $("win-max").onclick   = () => rt().WindowToggleMaximise();
  $("win-close").onclick = () => rt().Quit();
  document.querySelector(".titlebar").ondblclick = (e) => { if (!e.target.closest("button")) rt().WindowToggleMaximise(); };

  $("btn-watch").onclick    = toggleWatch;
  $("btn-settings").onclick = openApp;
  $("btn-syncall").onclick  = syncAll;
  $("btn-fetch").onclick    = fetchAll;
  $("btn-add").onclick = $("btn-add-2").onclick = openAdd;
  $("btn-signin").onclick   = signIn;
  $("btn-add-confirm").onclick = confirmAdd;
  $("btn-diff").onclick     = () => showDiff();
  $("btn-signout").onclick  = signOut;
  $("app-dir").onclick = () => state.configDir && go().RevealFolder(state.configDir).catch(e => toast(String(e), "err"));
  $("lnk-token2").onclick = e => { e.preventDefault(); rt().BrowserOpenURL("https://github.com/settings/tokens/new?scopes=repo&description=synchronize"); };
  const replaceTok = async () => {
    const b = $("btn-pat2");
    b.disabled = true;
    try {
      const who = await go().SignIn($("pat2").value);
      $("pat2").value = "";
      toast(`Token replaced — signed in as ${who}`, "ok");
      await refresh(true);
      $("app-acct").textContent = state.account || who;
    } catch (e) { toast(String(e), "err"); }
    b.disabled = false;
  };
  $("btn-pat2").onclick = replaceTok;
  $("pat2").onkeydown = e => { if (e.key === "Enter") replaceTok(); };
  $("pref-watch").onchange = $("pref-boot").onchange = savePrefs;

  $("d-pull").onclick = () => op("Pull");
  $("d-push").onclick = () => op("Push");
  $("d-sync").onclick = () => op("Sync");
  $("d-menu").onclick = openCfg;
  $("d-path").onclick = $("t-folder").onclick = () => tool("RevealFolder");
  $("t-term").onclick = () => tool("OpenTerminal");
  $("t-code").onclick = () => tool("OpenInEditor");
  $("t-gh").onclick   = () => detail?.slug && go().OpenOnGitHub(detail.slug);

  $("cfg-save").onclick     = saveCfg;
  $("cfg-remove").onclick   = removeRepo;
  $("cfg-relocate").onclick = relocate;
  $$("#cfg-interval button").forEach(b => b.onclick = () => setIntervalUI(+b.dataset.m));
  $("cfg-custom").oninput = () => { const v = parseInt($("cfg-custom").value, 10); if (v > 0) { cfgMins = v; $$("#cfg-interval button").forEach(b => b.classList.toggle("on", +b.dataset.m === v)); } };

  $("pat").addEventListener("keydown", e => { if (e.key === "Enter") signIn(); });
  $("lnk-token").onclick = e => { e.preventDefault(); rt().BrowserOpenURL("https://github.com/settings/tokens/new?scopes=repo&description=synchronize"); };
  $("search").oninput = () => { filter = $("search").value.trim().toLowerCase(); renderSidebar(); };
  $("search").onkeydown = e => {
    if (e.key === "Enter") { const f = document.querySelector("#side-list .item"); if (f) select(f.dataset.name); }
    if (e.key === "Escape") { $("search").value = ""; filter = ""; renderSidebar(); $("search").blur(); }
  };
  $("gh-filter").oninput = renderGh;
  $("gh-filter").onkeydown = e => { if (e.key === "Enter") { const f = document.querySelector(".pick-i"); if (f) { ghPick = f.dataset.s; renderGh(); } } };

  $("btn-browse").onclick = async () => { const p = await go().PickFolder(); if (p) $("local-path").value = p; };
  $("btn-browse-dest").onclick = async () => { const p = await go().PickFolder(); if (p) $("clone-dest").value = p; };

  $$(".seg-b").forEach(t => t.onclick = () => {
    $$(".seg-b").forEach(x => x.classList.toggle("active", x === t));
    const clone = t.dataset.tab === "clone";
    $("pane-clone").classList.toggle("hidden", !clone);
    $("pane-local").classList.toggle("hidden", clone);
  });

  $("sb-toggle").onclick = toggleLog;
  $("log-clear").onclick = () => { $("log").innerHTML = ""; };

  $$(".modal").forEach(m => m.onmousedown = e => { if (e.target === m && m.id !== "modal-confirm") m.classList.add("hidden"); });
  $$("[data-close]").forEach(b => b.onclick = closeModals);

  document.addEventListener("keydown", e => {
    const ctrl = e.ctrlKey || e.metaKey;
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (e.key === "Escape") { if (anyModal()) { $("cf-no").click?.(); closeModals(); } else if (!$("logpane").classList.contains("hidden")) toggleLog(); return; }
    if (!state.loggedIn || anyModal()) return;
    if (ctrl && e.key.toLowerCase() === "f") { e.preventDefault(); $("search").focus(); $("search").select(); }
    else if (ctrl && e.key.toLowerCase() === "r") { e.preventDefault(); fetchAll(); }
    else if (ctrl && e.key.toLowerCase() === "n") { e.preventDefault(); openAdd(); }
    else if (ctrl && e.key.toLowerCase() === "s") { e.preventDefault(); op("Sync"); }
    else if (ctrl && e.key.toLowerCase() === "l") { e.preventDefault(); toggleLog(); }
    else if (ctrl && e.key === ",") { e.preventDefault(); openApp(); }
    else if (ctrl && e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); op("Pull"); }
    else if (ctrl && e.shiftKey && e.key.toLowerCase() === "u") { e.preventDefault(); op("Push"); }
    else if (!typing && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const names = $$("#side-list .item").map(x => x.dataset.name);
      const i = names.indexOf(selected) + (e.key === "ArrowDown" ? 1 : -1);
      if (names[i]) { select(names[i]); document.querySelector(`#side-list .item.sel`)?.scrollIntoView({ block: "nearest" }); }
    }
    else if (!typing && e.key.toLowerCase() === "w" && !ctrl) toggleWatch();
  });

  rt().EventsOn("log", logLine);
  rt().EventsOn("busy", n => { if (!busy.has(n)) { state.repos.forEach(r => { if (r.name === n) r.busy = true; }); renderSidebar(); } });
  let t;
  rt().EventsOn("changed", () => { clearTimeout(t); t = setTimeout(() => refresh(), 250); });
  rt().EventsOn("error", m => toast(m, "err"));

  go().RecentLog(80).then(ls => (ls || []).forEach(logLine)).catch(() => {});
  go().HasEditor().then(v => { hasEditor = v; renderDetail(); }).catch(() => {});

  // Show local state at once, then check the remotes in the background.
  refresh(false).then(() => refresh(true));
  setInterval(() => { if (!anyModal()) refresh(false); }, 20000);
  setInterval(() => { if (!anyModal() && !busy.size) refresh(true); }, 5 * 60000);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
