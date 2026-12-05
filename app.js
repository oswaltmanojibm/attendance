import * as CFG from "./firebase-config.js";

const DEMO = String(CFG.firebaseConfig.apiKey || "").startsWith("PASTE") || new URLSearchParams(location.search).has("demo");
const mod = DEMO ? await import("./store-demo.js") : await import("./store-firebase.js");
const store = mod.store;

// ───────────────────────── state & helpers ─────────────────────────
const S = {
  user: null, profile: null, config: null, sections: [],
  route: { view: "login", p: {} }, cache: {}, dirty: false,
};
const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(iso, long) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return `${DOW[dt.getDay()]} ${String(d).padStart(2, "0")} ${MON[m - 1]}${long ? " " + y : ""}`;
}
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const pctTxt = (p) => (p == null ? "—" : `${p.toFixed(1)}%`);
const threshold = () => Number(S.config?.threshold ?? 90);
// OD (On Duty: internship, competition, college event). Counted as attended unless set false in firebase-config.js
const OD_COUNTS = CFG.OD_COUNTS_AS_PRESENT !== false;
const NEXT_MARK = { P: "A", A: "OD", OD: "P" };
const subjName = (c) => (c ? (S.config?.subjects?.[c] || c) : "");
const sessLabel = (s) => `${fmtDate(s.date)} · ${s.time}${s.subject ? " · " + subjName(s.subject) : ""}`;
const batchOf = (id) => S.config?.batches?.find((b) => b.id === id);
const sectionById = (id) => S.sections.find((s) => s.id === id);
const isAdmin = () => S.profile?.role === "admin";
const mySections = () => (S.profile?.allSections || isAdmin()) ? S.sections : S.sections.filter((s) => (S.profile?.sections || []).includes(s.id));

function toast(msg, ms = 2600) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), ms);
}
function modal(html) {
  const m = document.getElementById("modal");
  m.innerHTML = `<div class="box">${html}</div>`; m.hidden = false;
  m.onclick = (e) => { if (e.target === m || e.target.closest("[data-close]")) closeModal(); };
  return m;
}
function closeModal() { const m = document.getElementById("modal"); m.hidden = true; m.innerHTML = ""; }
function confirmBox(text, okLabel = "OK") {
  return new Promise((res) => {
    const m = modal(`<p>${esc(text)}</p><div class="row end"><button class="btn" data-no>Cancel</button><button class="btn primary" data-yes>${esc(okLabel)}</button></div>`);
    m.querySelector("[data-no]").onclick = () => { closeModal(); res(false); };
    m.querySelector("[data-yes]").onclick = () => { closeModal(); res(true); };
  });
}
function friendlyError(e) {
  const c = e?.code || "";
  const map = {
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong email or password.",
    "auth/user-not-found": "No account for this email yet. Tap “First time? Create account”.",
    "auth/email-already-in-use": "This email already has an account. Sign in instead, or reset the password.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/invalid-email": "That email doesn't look right.",
    "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
    "auth/popup-closed-by-user": "Sign-in window was closed.",
    "auth/network-request-failed": "No internet connection.",
    "permission-denied": "You don't have permission for this.",
  };
  return map[c] || e?.message || String(e);
}

// ───────────────────────── routing ─────────────────────────
function go(view, p = {}, replace = false) {
  S.route = { view, p };
  const hash = "#" + view + (Object.keys(p).length ? "?" + new URLSearchParams(p) : "");
  replace ? history.replaceState(S.route, "", hash) : history.pushState(S.route, "", hash);
  render();
}
window.addEventListener("popstate", async (e) => {
  if (S.dirty && !(await confirmBox("You have unsaved attendance. Leave without saving?", "Leave"))) {
    history.pushState(S.route, "", location.hash); return;
  }
  S.dirty = false;
  S.route = e.state || parseHash();
  render();
});
function parseHash() {
  const [v, q] = location.hash.slice(1).split("?");
  return { view: v || "", p: Object.fromEntries(new URLSearchParams(q || "")) };
}
async function back() {
  if (S.dirty && !(await confirmBox("You have unsaved attendance. Leave without saving?", "Leave"))) return;
  S.dirty = false; history.back();
}

// ───────────────────────── calculations ─────────────────────────
function computeSection(section, roster, att) {
  const sessions = section.sessions || [];
  const marked = sessions.filter((s) => att[s.id]);
  const rows = roster.map((st, i) => {
    let present = 0, m = 0, p = 0, od = 0;
    const per = sessions.map((s) => {
      const v = att[s.id]?.records?.[st.reg];
      if (v === "P") { p++; present++; m++; }
      else if (v === "A") m++;
      else if (v === "OD") { od++; if (OD_COUNTS) { present++; m++; } }
      return v || "";
    });
    const pct = m ? (present / m) * 100 : null;
    return { ...st, no: i + 1, present, p, od, marked: m, pct, per, status: pct == null ? "Not marked" : pct >= threshold() ? "Eligible" : `Below ${threshold()}%` };
  });
  const withPct = rows.filter((r) => r.pct != null);
  return {
    rows,
    summary: {
      students: rows.length,
      sessionsMarked: marked.length,
      sessionsTotal: sessions.length,
      avg: withPct.length ? withPct.reduce((a, r) => a + r.pct, 0) / withPct.length : null,
      below: withPct.filter((r) => r.pct < threshold()).length,
      notMarked: rows.length - withPct.length,
    },
  };
}
function statusPill(r) {
  if (r.pct == null) return `<span class="pill none">Not marked</span>`;
  return r.pct >= threshold() ? `<span class="pill ok">Eligible</span>` : `<span class="pill bad">Below ${threshold()}%</span>`;
}
function bar(p) { return p == null ? "" : `<div class="bar"><i class="${p < threshold() ? "low" : ""}" style="width:${Math.min(100, p)}%"></i></div>`; }

// ───────────────────────── chrome ─────────────────────────
function shell({ title, backBtn = false, tabs = null, body }) {
  const who = S.profile?.name || S.user?.email || "";
  return `
    ${DEMO ? `<div class="demo-banner">Demo mode: made-up students, saved only in this browser. Add your Firebase config to go live.</div>` : ""}
    <header class="topbar">
      ${backBtn ? `<button class="back" data-back aria-label="Back">←</button>` : ""}
      <div class="title">${esc(title)}</div>
      <div class="who hide-sm">${esc(who)}</div>
      <button data-signout>Sign out</button>
    </header>
    ${tabs ? `<nav class="tabs">${tabs.map((t) => `<button class="${t.on ? "on" : ""}" data-tab="${t.id}">${esc(t.label)}</button>`).join("")}</nav>` : ""}
    <main>${body}</main>`;
}
function staffTabs(on) {
  const t = [{ id: "home", label: "Mark attendance" }, { id: "reports", label: "Reports" }];
  if (isAdmin()) t.push({ id: "staff", label: "Teachers" }, { id: "import", label: "Import students" });
  return t.map((x) => ({ ...x, on: x.id === on }));
}
function wireShell() {
  $app.querySelector("[data-back]")?.addEventListener("click", back);
  $app.querySelector("[data-signout]")?.addEventListener("click", async () => {
    if (S.dirty && !(await confirmBox("You have unsaved attendance. Sign out anyway?", "Sign out"))) return;
    S.dirty = false; await store.signOut();
  });
  $app.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => go(b.dataset.tab)));
}
function loading(title) { $app.innerHTML = shell({ title, body: `<p class="note">Loading…</p>` }); wireShell(); }

// ───────────────────────── views ─────────────────────────
const views = {};

views.login = () => {
  const demoBtns = DEMO ? `
    <div class="card demo-accounts"><h3>Try the demo as…</h3>
      ${mod.DEMO_ACCOUNTS.map((a) => `<button class="btn" data-demo="${a.email}">${esc(a.label)}</button>`).join("")}
      <p class="note" style="margin-top:10px">Or type any demo email below (e.g. student1@demo.edu) with any password.</p>
    </div>` : "";
  $app.innerHTML = `
    ${DEMO ? `<div class="demo-banner">Demo mode: made-up students. Add your Firebase config to go live.</div>` : ""}
    <div class="login">
      <div class="logo">✓</div>
      <h1>${esc(CFG.APP_NAME)}</h1>
      <p class="sub">${esc(CFG.INSTITUTION)}</p>
      ${demoBtns}
      <div class="card">
        <form id="lf">
          <label class="f" for="em">University email</label>
          <input class="in" id="em" type="email" autocomplete="username" required placeholder="name@ced.alliance.edu.in">
          <label class="f" for="pw">Password</label>
          <input class="in" id="pw" type="password" autocomplete="current-password" required minlength="6">
          <button class="btn primary" type="submit" id="go">Sign in</button>
        </form>
        <div class="row" style="justify-content:space-between;margin-top:6px">
          <button class="linkbtn" id="mode">First time? Create account</button>
          <button class="linkbtn" id="forgot">Forgot password</button>
        </div>
        ${CFG.SHOW_GOOGLE_SIGNIN ? `<button class="btn" id="gg">Continue with Google</button>` : ""}
        <div class="err" id="er"></div>
      </div>
      <p class="note">Students: use the university email the college has on record. Teachers: ask the admin to add your email first.</p>
    </div>`;
  let signup = false;
  const er = $app.querySelector("#er");
  $app.querySelector("#mode").onclick = () => {
    signup = !signup;
    $app.querySelector("#go").textContent = signup ? "Create account" : "Sign in";
    $app.querySelector("#mode").textContent = signup ? "Have an account? Sign in" : "First time? Create account";
    $app.querySelector("#pw").autocomplete = signup ? "new-password" : "current-password";
  };
  $app.querySelector("#lf").onsubmit = async (e) => {
    e.preventDefault(); er.textContent = "";
    const em = $app.querySelector("#em").value, pw = $app.querySelector("#pw").value;
    const b = $app.querySelector("#go"); b.disabled = true;
    try { signup ? await store.signUp(em, pw) : await store.signIn(em, pw); }
    catch (x) { er.textContent = friendlyError(x); }
    b.disabled = false;
  };
  $app.querySelector("#forgot").onclick = async () => {
    const em = $app.querySelector("#em").value;
    if (!em) { er.textContent = "Type your email first, then tap Forgot password."; return; }
    try { await store.resetPassword(em); toast("Password reset email sent. Check your inbox."); } catch (x) { er.textContent = friendlyError(x); }
  };
  $app.querySelector("#gg")?.addEventListener("click", async () => { er.textContent = ""; try { await store.google(); } catch (x) { er.textContent = friendlyError(x); } });
  $app.querySelectorAll("[data-demo]").forEach((b) => b.onclick = () => store.signIn(b.dataset.demo, "demo"));
};

views.verify = () => {
  $app.innerHTML = `<div class="login"><div class="logo">✉</div><h1>Check your email</h1>
    <div class="card"><p>We sent a verification link to <b>${esc(S.user.email)}</b>. Open it, then come back and tap the button below.</p>
    <p class="note">Can't find it? Look in Spam/Junk.</p>
    <button class="btn primary" id="done">I've verified my email</button>
    <button class="btn" id="again">Send the link again</button>
    <button class="btn" id="out">Use a different email</button><div class="err" id="er"></div></div></div>`;
  $app.querySelector("#done").onclick = async () => {
    const u = await store.refreshUser();
    if (u?.verified) { S.user = u; await afterLogin(); } else $app.querySelector("#er").textContent = "Not verified yet. Open the link in the email first.";
  };
  $app.querySelector("#again").onclick = async () => { try { await store.resendVerification(); toast("Sent again."); } catch (x) { $app.querySelector("#er").textContent = friendlyError(x); } };
  $app.querySelector("#out").onclick = () => store.signOut();
};

views.noaccess = () => {
  $app.innerHTML = `<div class="login"><div class="logo">?</div><h1>Email not on the list</h1>
    <div class="card"><p><b>${esc(S.user.email)}</b> isn't in the student list or the teacher list.</p>
    <p class="note">Students: sign in with your <b>university</b> email (not a personal Gmail). Teachers: ask the admin to add your email under “Teachers”.</p>
    <button class="btn primary" id="out">Sign out</button></div></div>`;
  $app.querySelector("#out").onclick = () => store.signOut();
};

// Staff home: choose a section
views.home = () => {
  const secs = mySections();
  const byBatch = groupBatches(secs);
  const body = secs.length ? byBatch.map(([b, list]) => `
      <div class="batch-h">${esc(b?.label || "Sections")}${b?.program ? " · " + esc(b.program) : ""}</div>
      <div class="grid">${list.map((s) => `
        <button class="tile" data-sec="${s.id}">
          <div class="t">${esc(s.name)}</div>
          <div class="m">${esc(s.room || "")}${s.incharge ? " · " + esc(s.incharge) : ""}</div>
          <div class="m">${s.studentCount ?? ""} students · ${(s.sessions || []).length} sessions</div>
        </button>`).join("")}</div>`).join("")
    : `<div class="card"><h2>No sections yet</h2><p class="sub">${isAdmin() ? "Import the student list first (Import students tab)." : "The admin hasn't assigned you any sections yet."}</p></div>`;
  $app.innerHTML = shell({ title: CFG.APP_NAME, tabs: staffTabs("home"), body: `
    <div class="row noprint" style="margin-bottom:6px"><input class="in search" id="q" placeholder="Find a section…"></div>${body}` });
  wireShell();
  $app.querySelectorAll("[data-sec]").forEach((b) => b.onclick = () => go("section", { id: b.dataset.sec }));
  $app.querySelector("#q").oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $app.querySelectorAll("[data-sec]").forEach((b) => (b.style.display = b.textContent.toLowerCase().includes(q) ? "" : "none"));
  };
};
function groupBatches(secs) {
  const order = (S.config?.batches || []).map((b) => b.id);
  const m = new Map();
  [...secs].sort((a, b) => (order.indexOf(a.batchId) - order.indexOf(b.batchId)) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .forEach((s) => { if (!m.has(s.batchId)) m.set(s.batchId, []); m.get(s.batchId).push(s); });
  return [...m.entries()].map(([id, list]) => [batchOf(id), list]);
}

// Sessions of one section
views.section = async ({ id }) => {
  const sec = sectionById(id);
  if (!sec) return go("home", {}, true);
  loading(sec.name);
  const att = await store.getSectionAttendance(id);
  const days = {};
  (sec.sessions || []).forEach((s) => (days[s.date] ||= []).push(s));
  const today = todayISO();
  const done = (sec.sessions || []).filter((s) => att[s.id]).length;
  const body = `
    <div class="card"><h2>${esc(sec.name)}</h2>
      <p class="sub">${esc(batchOf(sec.batchId)?.label || "")} · ${esc(sec.room || "")} · ${esc(sec.incharge || "")}</p>
      <div class="row"><span class="note">${done} of ${(sec.sessions || []).length} sessions marked</span><span class="spacer"></span>
        <button class="btn small" data-report>View report</button>
        ${isAdmin() ? `<button class="btn small" data-add>+ Add session</button>` : ""}</div>
    </div>
    ${Object.entries(days).sort().map(([d, list]) => `
      <div class="day"><h4>${fmtDate(d, true)}${d === today ? " · Today" : ""}</h4>
        <div class="sessions">${list.map((s) => {
          const a = att[s.id]; let p = 0, n = 0;
          let od = 0;
          if (a) Object.values(a.records || {}).forEach((v) => { n++; if (v === "P") p++; if (v === "OD") od++; });
          return `<button class="sess ${a ? "done" : ""}" data-s="${s.id}">
            <div class="tm">${esc(s.time)}</div><div class="sj">${esc(subjName(s.subject)) || "&nbsp;"}</div>
            <div class="st ${a ? "" : "todo"}">${a ? `✓ ${p}/${n} present${od ? ` · ${od} OD` : ""}` : "Not marked"}</div></button>`;
        }).join("")}</div></div>`).join("")}`;
  $app.innerHTML = shell({ title: sec.name, backBtn: true, body });
  wireShell();
  $app.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => go("mark", { id, s: b.dataset.s }));
  $app.querySelector("[data-report]").onclick = () => go("sectionReport", { id });
  $app.querySelector("[data-add]")?.addEventListener("click", () => addSessionDialog(sec));
};

function addSessionDialog(sec) {
  const subs = Object.entries(S.config?.subjects || {});
  const m = modal(`<h3>Add a session to ${esc(sec.name)}</h3>
    <label class="f">Date</label><input class="in" type="date" id="d" value="${todayISO()}">
    <label class="f">Time</label><input class="in" id="t" placeholder="e.g. 10:00 or 9:00–10:55">
    <label class="f">Subject (optional)</label><select class="in" id="sj"><option value="">—</option>${subs.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}</select>
    <div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ok">Add</button></div><div class="err" id="er"></div>`);
  m.querySelector("#ok").onclick = async () => {
    const date = m.querySelector("#d").value, time = m.querySelector("#t").value.trim();
    if (!date || !time) { m.querySelector("#er").textContent = "Date and time are needed."; return; }
    const sessions = [...(sec.sessions || [])];
    const n = sessions.filter((s) => s.date === date).length + 1;
    let sid = `${date}_${n}`; while (sessions.some((s) => s.id === sid)) sid += "b";
    sessions.push({ id: sid, date, time, subject: m.querySelector("#sj").value });
    sessions.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    try { await store.addSession(sec.id, sessions); sec.sessions = sessions; closeModal(); toast("Session added"); render(); }
    catch (x) { m.querySelector("#er").textContent = friendlyError(x); }
  };
}

// Marking screen
views.mark = async ({ id, s }) => {
  const sec = sectionById(id); const sess = sec?.sessions?.find((x) => x.id === s);
  if (!sec || !sess) return go("home", {}, true);
  loading(sec.name);
  const [roster, att] = await Promise.all([store.getRoster(id), store.getSectionAttendance(id)]);
  const existing = att[s];
  const rec = {};
  roster.forEach((st) => (rec[st.reg] = existing?.records?.[st.reg] || "P"));
  S.dirty = !existing;
  const body = `
    <div class="card"><h2>${esc(sessLabel(sess))}</h2>
      <p class="sub">${esc(sec.name)} · ${esc(sec.room || "")}${existing ? ` · last saved by ${esc(existing.markedBy || "")}` : " · not marked yet (everyone starts as Present — tap the absentees)"}</p>
      <div class="row noprint">
        <input class="in search" id="q" placeholder="Search name or reg. no.">
        <span class="spacer"></span>
        <button class="btn small" id="allP">All present</button>
        <button class="btn small" id="allA">All absent</button>
      </div>
      <p class="note noprint" style="margin:10px 0 0">Tap a student to change: <b>P</b> → <b>A</b> → <b>OD</b> (on duty: internship, competition, event) → back to P.</p><div>
      </div></div>
    <div class="mark-list" id="list">${roster.map((st, i) => `
      <div class="mrow" data-r="${esc(st.reg)}">
        <div class="no">${i + 1}</div>
        <div class="n"><div class="nm">${esc(st.name)}</div><div class="rg">${esc(st.reg)}</div></div>
        <button class="pa" aria-label="Change mark: present, absent or on duty">P</button>
      </div>`).join("")}</div>
    <div class="savebar"><div class="cnt">Present <b id="cp"></b> · Absent <b id="ca"></b> · OD <b id="co"></b> <span class="dirty" id="dt"></span></div>
      <button class="btn primary" id="save">Save</button></div>`;
  $app.innerHTML = shell({ title: `${sec.name} · ${fmtDate(sess.date)} ${sess.time}`, backBtn: true, body });
  wireShell();
  const paint = () => {
    let p = 0, a = 0, o = 0;
    $app.querySelectorAll(".mrow").forEach((row) => {
      const v = rec[row.dataset.r]; const b = row.querySelector(".pa");
      b.textContent = v; b.className = "pa " + v; row.classList.toggle("isA", v === "A"); row.classList.toggle("isOD", v === "OD");
      if (v === "P") p++; else if (v === "A") a++; else o++;
    });
    $app.querySelector("#cp").textContent = p; $app.querySelector("#ca").textContent = a; $app.querySelector("#co").textContent = o;
    $app.querySelector("#dt").textContent = S.dirty ? "· not saved" : "";
  };
  $app.querySelector("#list").onclick = (e) => {
    const row = e.target.closest(".mrow"); if (!row) return;
    rec[row.dataset.r] = NEXT_MARK[rec[row.dataset.r]] || "P"; S.dirty = true; paint();
  };
  $app.querySelector("#allP").onclick = () => { Object.keys(rec).forEach((k) => (rec[k] = "P")); S.dirty = true; paint(); };
  $app.querySelector("#allA").onclick = () => { Object.keys(rec).forEach((k) => (rec[k] = "A")); S.dirty = true; paint(); };
  $app.querySelector("#q").oninput = (e) => {
    const q = e.target.value.toLowerCase();
    $app.querySelectorAll(".mrow").forEach((r) => (r.style.display = r.textContent.toLowerCase().includes(q) ? "" : "none"));
  };
  $app.querySelector("#save").onclick = async () => {
    const b = $app.querySelector("#save"); b.disabled = true; b.textContent = "Saving…";
    try {
      const r = await store.saveAttendance(id, sess, rec, S.user.email);
      S.dirty = false; paint();
      toast(r === "queued" ? "Saved on this phone. It will sync when you're back online." : "Attendance saved ✓");
    } catch (x) { toast("Could not save: " + friendlyError(x), 4000); }
    b.disabled = false; b.textContent = "Save";
  };
  paint();
};

// Reports: batch summary
views.reports = async ({ b }) => {
  const secs = mySections();
  const batches = groupBatches(secs);
  if (!batches.length) { $app.innerHTML = shell({ title: "Reports", tabs: staffTabs("reports"), body: `<div class="card"><p>No sections to report on yet.</p></div>` }); wireShell(); return; }
  const bid = b && batches.some(([x]) => x?.id === b) ? b : batches[0][0]?.id;
  loading("Reports");
  const list = secs.filter((s) => s.batchId === bid);
  const [atts, rosters] = await Promise.all([
    store.getAllAttendance(list.map((s) => s.id)),
    Promise.all(list.map((s) => store.getRoster(s.id))),
  ]);
  const rows = list.map((s, i) => ({ s, ...computeSection(s, rosters[i], atts[s.id] || {}).summary }));
  const tot = rows.reduce((a, r) => ({ students: a.students + r.students, below: a.below + r.below, notMarked: a.notMarked + r.notMarked }), { students: 0, below: 0, notMarked: 0 });
  const avgs = rows.filter((r) => r.avg != null);
  const avg = avgs.length ? avgs.reduce((a, r) => a + r.avg * (r.students - r.notMarked), 0) / Math.max(1, avgs.reduce((a, r) => a + r.students - r.notMarked, 0)) : null;
  S.cache.batchReport = { bid, list, atts, rosters };
  const body = `
    <div class="row noprint" style="margin-bottom:12px">
      <select class="in" id="bsel" style="max-width:340px">${batches.map(([x]) => `<option value="${x?.id}" ${x?.id === bid ? "selected" : ""}>${esc(x?.label || x?.id)}</option>`).join("")}</select>
      <span class="spacer"></span>
      <button class="btn small" id="def">Students below ${threshold()}%</button>
      <button class="btn small" id="xl">Download Excel</button>
      <button class="btn small" id="pr">Print / PDF</button>
    </div>
    <div class="card"><h2>${esc(batchOf(bid)?.label || "")}</h2><p class="sub">${esc(batchOf(bid)?.program || "")} · Eligibility: ${threshold()}% attendance or above</p></div>
    <div class="stats">
      <div class="stat"><div class="v">${tot.students}</div><div class="l">Students</div></div>
      <div class="stat"><div class="v">${pctTxt(avg)}</div><div class="l">Average attendance</div></div>
      <div class="stat"><div class="v" style="color:var(--bad)">${tot.below}</div><div class="l">Below ${threshold()}%</div></div>
      <div class="stat"><div class="v">${tot.notMarked}</div><div class="l">Not yet marked</div></div>
    </div>
    <div class="tablewrap"><table>
      <thead><tr><th>Section</th><th class="hide-sm">Room</th><th class="hide-sm">In-charge</th><th class="num">Students</th><th class="num">Sessions</th><th class="num">Average</th><th class="num">Below ${threshold()}%</th><th class="num hide-sm">Not marked</th></tr></thead>
      <tbody>${rows.map((r) => `<tr class="click" data-sec="${r.s.id}">
        <td><b>${esc(r.s.name)}</b></td><td class="hide-sm">${esc(r.s.room || "")}</td><td class="hide-sm">${esc(r.s.incharge || "")}</td>
        <td class="num">${r.students}</td><td class="num">${r.sessionsMarked}/${r.sessionsTotal}</td>
        <td class="num">${pctTxt(r.avg)}</td><td class="num" style="${r.below ? "color:var(--bad);font-weight:650" : ""}">${r.below}</td><td class="num hide-sm">${r.notMarked}</td></tr>`).join("")}</tbody>
    </table></div>`;
  $app.innerHTML = shell({ title: "Reports", tabs: staffTabs("reports"), body });
  wireShell();
  $app.querySelector("#bsel").onchange = (e) => go("reports", { b: e.target.value }, true);
  $app.querySelectorAll("[data-sec]").forEach((r) => r.onclick = () => go("sectionReport", { id: r.dataset.sec }));
  $app.querySelector("#def").onclick = () => go("defaulters", { b: bid });
  $app.querySelector("#pr").onclick = () => window.print();
  $app.querySelector("#xl").onclick = () => exportBatchExcel(bid, list, rosters, atts);
};

// Section report (student-wise)
views.sectionReport = async ({ id, f }) => {
  const sec = sectionById(id); if (!sec) return go("reports", {}, true);
  loading(sec.name);
  const [roster, att] = await Promise.all([store.getRoster(id), store.getSectionAttendance(id)]);
  const { rows, summary } = computeSection(sec, roster, att);
  let filter = f || "all", sortKey = "no", sortDir = 1, q = "";
  const draw = () => {
    let list = rows.filter((r) => filter === "all" || (filter === "below" ? r.pct != null && r.pct < threshold() : r.pct == null));
    if (q) list = list.filter((r) => (r.name + " " + r.reg).toLowerCase().includes(q));
    list = [...list].sort((a, b) => {
      const x = a[sortKey] ?? -1, y = b[sortKey] ?? -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sortDir;
    });
    $app.querySelector("#tb").innerHTML = list.map((r) => `<tr class="click" data-reg="${esc(r.reg)}">
      <td class="num">${r.no}</td><td>${esc(r.reg)}</td><td><b>${esc(r.name)}</b></td>
      <td class="num">${r.p}</td><td class="num">${r.od || ""}</td><td class="num">${r.marked}</td><td class="num">${pctTxt(r.pct)}</td><td>${bar(r.pct)}</td><td>${statusPill(r)}</td>
      <td class="hide-sm">${esc(r.email || "")}</td><td class="hide-sm">${esc(r.phone || "")}</td></tr>`).join("") || `<tr><td colspan="11" class="note">No students match.</td></tr>`;
    $app.querySelectorAll("#tb [data-reg]").forEach((tr) => tr.onclick = () => studentDialog(sec, rows.find((r) => r.reg === tr.dataset.reg)));
    $app.querySelectorAll("[data-f]").forEach((b) => b.classList.toggle("primary", b.dataset.f === filter));
  };
  const body = `
    <div class="card"><h2>${esc(sec.name)}</h2><p class="sub">${esc(batchOf(sec.batchId)?.label || "")} · ${esc(sec.room || "")} · ${esc(sec.incharge || "")}</p>
      <div class="row noprint"><button class="btn small" id="mk">Mark attendance</button>${isAdmin() ? `<button class="btn small" id="add">+ Add session</button>` : ""}<span class="spacer"></span>
      <button class="btn small" id="xl">Download Excel</button><button class="btn small" id="csv">CSV</button><button class="btn small" id="pr">Print / PDF</button></div></div>
    <div class="stats">
      <div class="stat"><div class="v">${summary.students}</div><div class="l">Students</div></div>
      <div class="stat"><div class="v">${summary.sessionsMarked}/${summary.sessionsTotal}</div><div class="l">Sessions marked</div></div>
      <div class="stat"><div class="v">${pctTxt(summary.avg)}</div><div class="l">Average</div></div>
      <div class="stat"><div class="v" style="color:var(--bad)">${summary.below}</div><div class="l">Below ${threshold()}%</div></div>
    </div>
    <div class="row noprint" style="margin-bottom:10px">
      <button class="btn small" data-f="all">All (${rows.length})</button>
      <button class="btn small" data-f="below">Below ${threshold()}% (${summary.below})</button>
      <button class="btn small" data-f="none">Not marked (${summary.notMarked})</button>
      <span class="spacer"></span><input class="in search" id="q" placeholder="Search name or reg. no.">
    </div>
    <div class="tablewrap"><table><thead><tr>
      <th class="num" data-k="no">#</th><th data-k="reg">Register No.</th><th data-k="name">Name</th>
      <th class="num" data-k="p">Present</th><th class="num" data-k="od">OD</th><th class="num" data-k="marked">Marked</th><th class="num" data-k="pct">%</th><th></th><th data-k="pct">Status</th>
      <th class="hide-sm" data-k="email">Email</th><th class="hide-sm">Phone</th></tr></thead><tbody id="tb"></tbody></table></div>
    <p class="note">Tap a student to see every session.</p>`;
  $app.innerHTML = shell({ title: `${sec.name} report`, backBtn: true, body });
  wireShell();
  $app.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => { filter = b.dataset.f; draw(); });
  $app.querySelectorAll("th[data-k]").forEach((th) => th.onclick = () => { const k = th.dataset.k; sortDir = sortKey === k ? -sortDir : 1; sortKey = k; draw(); });
  $app.querySelector("#q").oninput = (e) => { q = e.target.value.toLowerCase(); draw(); };
  $app.querySelector("#mk").onclick = () => go("section", { id });
  $app.querySelector("#add")?.addEventListener("click", () => addSessionDialog(sec));
  $app.querySelector("#pr").onclick = () => window.print();
  $app.querySelector("#xl").onclick = () => exportSectionsExcel(`${sec.name} attendance`, [{ sec, rows }]);
  $app.querySelector("#csv").onclick = () => downloadCSV(`${sec.name} attendance.csv`, sectionAOA(sec, rows));
  draw();
};

function studentDialog(sec, r) {
  modal(`<h3>${esc(r.name)}</h3><p class="sub">${esc(r.reg)} · ${esc(sec.name)}${r.email ? " · " + esc(r.email) : ""}${r.phone ? " · " + esc(r.phone) : ""}</p>
    <p><b>${pctTxt(r.pct)}</b> — present ${r.p}${r.od ? ` + ${r.od} OD` : ""} of ${r.marked} marked sessions ${statusPill(r)}</p>
    <div class="slist">${sec.sessions.map((s, i) => `<div class="sitem"><div class="d">${esc(fmtDate(s.date))} · ${esc(s.time)} <small>${esc(subjName(s.subject))}</small></div>
      <div class="mark-chip ${r.per[i] || "N"}">${r.per[i] || "—"}</div></div>`).join("")}</div>
    <div class="row end" style="margin-top:12px"><button class="btn" data-close>Close</button></div>`);
}

// Students below threshold, whole batch
views.defaulters = async ({ b }) => {
  const list = mySections().filter((s) => s.batchId === b);
  loading("Below threshold");
  const [atts, rosters] = await Promise.all([store.getAllAttendance(list.map((s) => s.id)), Promise.all(list.map((s) => store.getRoster(s.id)))]);
  const all = [];
  list.forEach((s, i) => computeSection(s, rosters[i], atts[s.id] || {}).rows.forEach((r) => { if (r.pct != null && r.pct < threshold()) all.push({ ...r, section: s.name }); }));
  all.sort((a, b) => a.pct - b.pct);
  const body = `
    <div class="card"><h2>Below ${threshold()}% · ${esc(batchOf(b)?.label || "")}</h2><p class="sub">${all.length} students across ${list.length} sections, lowest first.</p>
      <div class="row noprint"><span class="spacer"></span><button class="btn small" id="xl">Download Excel</button><button class="btn small" id="pr">Print / PDF</button></div></div>
    <div class="tablewrap"><table><thead><tr><th>Section</th><th>Register No.</th><th>Name</th><th class="num">Present</th><th class="num">OD</th><th class="num">Marked</th><th class="num">%</th><th class="hide-sm">Email</th><th class="hide-sm">Phone</th></tr></thead>
    <tbody>${all.map((r) => `<tr><td>${esc(r.section)}</td><td>${esc(r.reg)}</td><td><b>${esc(r.name)}</b></td><td class="num">${r.p}</td><td class="num">${r.od || ""}</td><td class="num">${r.marked}</td>
      <td class="num" style="color:var(--bad);font-weight:650">${pctTxt(r.pct)}</td><td class="hide-sm">${esc(r.email || "")}</td><td class="hide-sm">${esc(r.phone || "")}</td></tr>`).join("") || `<tr><td colspan="9" class="note">Nobody is below ${threshold()}%.</td></tr>`}</tbody></table></div>`;
  $app.innerHTML = shell({ title: "Below threshold", backBtn: true, body });
  wireShell();
  $app.querySelector("#pr").onclick = () => window.print();
  $app.querySelector("#xl").onclick = () => withXLSX((X) => {
    const aoa = [["Section", "Register No.", "Student Name", "Present", "OD", "Marked", "Attendance %", "University Email", "Phone"],
      ...all.map((r) => [r.section, r.reg, r.name, r.p, r.od, r.marked, Number(r.pct.toFixed(1)), r.email, r.phone])];
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, sheet(X, aoa, [18, 18, 34, 9, 6, 9, 12, 38, 14]), "Below threshold");
    X.writeFile(wb, `Below ${threshold()} percent - ${batchOf(b)?.label || b}.xlsx`.replace(/[\\/:*?"<>|·]/g, "-"));
  });
};

// Admin: teachers
views.staff = async () => {
  loading("Teachers");
  const staff = (await store.listStaff()).sort((a, b) => a.email.localeCompare(b.email));
  const body = `
    <div class="card"><h2>Teachers and admins</h2><p class="sub">Add a teacher's university email and tick the sections they mark. They sign in with that email.</p>
      <button class="btn primary" id="new">+ Add teacher</button></div>
    <div class="tablewrap"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Sections</th><th></th></tr></thead><tbody>
    ${staff.map((s) => `<tr><td>${esc(s.email)}</td><td>${esc(s.name || "")}</td><td>${esc(s.role)}</td>
      <td style="white-space:normal">${s.role === "admin" || s.allSections ? "All sections" : (s.sections || []).map((id) => esc(secLabel(id))).join(", ") || "—"}</td>
      <td><button class="btn small" data-edit="${esc(s.email)}">Edit</button> <button class="btn small danger" data-del="${esc(s.email)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5" class="note">No teachers added yet.</td></tr>`}
    </tbody></table></div>
    <p class="note">Admins listed in firebase-config.js (${CFG.ADMIN_EMAILS.map(esc).join(", ")}) always have full access.</p>`;
  $app.innerHTML = shell({ title: "Teachers", tabs: staffTabs("staff"), body });
  wireShell();
  $app.querySelector("#new").onclick = () => staffDialog();
  $app.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => staffDialog(staff.find((s) => s.email === b.dataset.edit)));
  $app.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (!(await confirmBox(`Remove ${b.dataset.del}? They will no longer be able to mark attendance.`, "Remove"))) return;
    await store.deleteStaff(b.dataset.del); toast("Removed"); render();
  });
};
const secLabel = (id) => { const s = sectionById(id); return s ? `${s.name} (${batchOf(s.batchId)?.label?.split("·")[0].trim() || s.batchId})` : id; };
function staffDialog(st = null) {
  const sel = new Set(st?.sections || []);
  const groups = groupBatches(S.sections);
  const m = modal(`<h3>${st ? "Edit" : "Add"} teacher</h3>
    <label class="f">University email</label><input class="in" id="em" type="email" value="${esc(st?.email || "")}" ${st ? "readonly" : ""}>
    <label class="f">Name</label><input class="in" id="nm" value="${esc(st?.name || "")}" placeholder="e.g. Dr. Ganga Holi">
    <label class="f">Role</label><select class="in" id="rl"><option value="teacher">Teacher (marks own sections)</option><option value="admin" ${st?.role === "admin" ? "selected" : ""}>Admin (everything)</option></select>
    <label class="f"><input type="checkbox" id="all" ${st?.allSections ? "checked" : ""}> Can mark every section (e.g. a training coordinator)</label>
    <label class="f">Sections (in-charge shown in grey)</label>
    <input class="in" id="fq" placeholder="Filter by section or in-charge name" style="margin-bottom:6px">
    <div class="checks" id="ck">${groups.map(([b, list]) => `<div class="g">${esc(b?.label || "")}</div>${list.map((s) => `
      <label data-t="${esc((s.name + " " + (s.incharge || "")).toLowerCase())}"><input type="checkbox" value="${s.id}" ${sel.has(s.id) ? "checked" : ""}> ${esc(s.name)} <span class="note">${esc(s.incharge || "")}</span></label>`).join("")}`).join("")}</div>
    <div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ok">Save</button></div><div class="err" id="er"></div>`);
  m.querySelector("#fq").oninput = (e) => { const q = e.target.value.toLowerCase(); m.querySelectorAll("#ck label").forEach((l) => (l.style.display = l.dataset.t.includes(q) ? "" : "none")); };
  m.querySelector("#ok").onclick = async () => {
    const email = m.querySelector("#em").value.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) { m.querySelector("#er").textContent = "Enter a valid email."; return; }
    const data = { name: m.querySelector("#nm").value.trim(), role: m.querySelector("#rl").value, allSections: m.querySelector("#all").checked,
      sections: [...m.querySelectorAll("#ck input:checked")].map((i) => i.value) };
    try { await store.saveStaff(email, data); closeModal(); toast("Saved"); render(); } catch (x) { m.querySelector("#er").textContent = friendlyError(x); }
  };
}

// Admin: import seed.json
views.import = () => {
  const body = `
    <div class="card"><h2>Import students</h2>
      <p class="sub">Upload <b>seed.json</b> (made from your attendance Excel files and the student detail report). It creates every batch, section, session timetable and student login. Importing again updates the lists and keeps attendance already marked.</p>
      <input type="file" id="f" accept=".json,application/json" class="in">
      <div id="info" class="note" style="margin-top:10px"></div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="go" disabled>Import</button></div>
      <div class="progress" hidden id="pg"><i style="width:0"></i></div><div class="err" id="er"></div>
    </div>
    <div class="card"><h3>What gets stored</h3><p class="note">Register no., name, class, university email and phone only. Date of birth, caste, religion, parents' details, addresses and ID numbers from the college report are not uploaded.</p></div>`;
  $app.innerHTML = shell({ title: "Import students", tabs: staffTabs("import"), body });
  wireShell();
  let seed = null;
  $app.querySelector("#f").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      seed = JSON.parse(await file.text());
      if (!Array.isArray(seed.sections)) throw new Error("This isn't a seed.json file.");
      const n = seed.sections.reduce((a, s) => a + s.students.length, 0);
      const withEmail = seed.sections.reduce((a, s) => a + s.students.filter((x) => x.email).length, 0);
      $app.querySelector("#info").innerHTML = `${seed.batches?.length || 0} batches · ${seed.sections.length} sections · <b>${n}</b> students (${withEmail} can log in with email)`;
      $app.querySelector("#go").disabled = false;
    } catch (x) { $app.querySelector("#er").textContent = x.message; }
  };
  $app.querySelector("#go").onclick = async () => {
    const b = $app.querySelector("#go"); b.disabled = true; const pg = $app.querySelector("#pg"); pg.hidden = false;
    try {
      const n = await store.importSeed(seed, (d, t) => (pg.firstElementChild.style.width = `${(d / t) * 100}%`));
      toast(`Imported (${n} records)`); await loadBase(); go("home");
    } catch (x) { $app.querySelector("#er").textContent = friendlyError(x); b.disabled = false; }
  };
};

// Student
views.student = async () => {
  const p = S.profile;
  $app.innerHTML = shell({ title: "My attendance", body: `<p class="note">Loading…</p>` }); wireShell();
  const [sec, att] = await Promise.all([store.getSection(p.sectionId), store.getSectionAttendance(p.sectionId)]);
  if (!sec) { $app.querySelector("main").innerHTML = `<div class="card">Your section isn't set up yet.</div>`; return; }
  const { rows } = computeSection(sec, [{ reg: p.reg, name: p.name }], att);
  const r = rows[0];
  const bySub = {};
  sec.sessions.forEach((s, i) => { if (!s.subject || !r.per[i]) return; const o = (bySub[s.subject] ||= { p: 0, m: 0 }); if (r.per[i] === "OD" && !OD_COUNTS) return; o.m++; if (r.per[i] === "P" || r.per[i] === "OD") o.p++; });
  const need = r.pct != null && r.pct < threshold()
    ? Math.max(0, Math.ceil((threshold() * r.marked - 100 * r.present) / (100 - threshold()))) : 0;
  const remaining = sec.sessions.length - r.marked;
  const color = r.pct == null ? "#c5ccd3" : r.pct >= threshold() ? "var(--ok)" : "var(--bad)";
  const body = `
    <div class="card" style="text-align:center">
      <h2>${esc(p.name)}</h2><p class="sub">${esc(p.reg)} · ${esc(sec.name)} · ${esc(batchOf(sec.batchId)?.label || "")}</p>
      <div class="ring" style="--p:${r.pct ?? 0};--c:${color}"><div><b>${r.pct == null ? "—" : (Math.floor(r.pct * 10) / 10) + "%"}</b><span>${r.present} of ${r.marked} sessions${r.od ? `<br>incl. ${r.od} OD` : ""}</span></div></div>
      ${statusPill(r)}
      ${need ? `<p class="note" style="margin-top:10px">You need to attend the next <b>${need}</b> session${need > 1 ? "s" : ""} in a row to reach ${threshold()}%${need > remaining ? ` — only ${remaining} left, so talk to your class in-charge (${esc(sec.incharge || "")})` : ""}.</p>` : ""}
    </div>
    ${Object.keys(bySub).length ? `<div class="card"><h3>By subject</h3><div class="slist">${Object.entries(bySub).map(([k, o]) => `
      <div class="sitem"><div class="d">${esc(subjName(k))}</div><div class="note">${o.p}/${o.m}</div><div style="width:90px">${bar((o.p / o.m) * 100)}</div></div>`).join("")}</div></div>` : ""}
    <div class="card"><h3>Every session</h3><div class="slist">${sec.sessions.map((s, i) => `
      <div class="sitem"><div class="d">${esc(fmtDate(s.date))} · ${esc(s.time)} <small>${esc(subjName(s.subject))}</small></div>
      <div class="mark-chip ${r.per[i] || "N"}">${r.per[i] || "—"}</div></div>`).join("")}</div>
      <p class="note">P = present, A = absent, OD = on duty (${OD_COUNTS ? "counts as attended" : "not counted either way"}), — = not marked yet. Something wrong? Contact ${esc(sec.incharge || "your class in-charge")}.</p></div>`;
  $app.querySelector("main").innerHTML = body;
};

// ───────────────────────── exports ─────────────────────────
let xlsxP;
function withXLSX(fn) {
  xlsxP ||= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "xlsx.full.min.js";
    s.onload = () => res(window.XLSX); s.onerror = () => { xlsxP = null; rej(new Error("Could not load the Excel library. Reload the page and try again.")); };
    document.head.appendChild(s);
  });
  xlsxP.then(fn).catch((e) => toast(e.message, 4000));
}
function sheet(X, aoa, widths) { const ws = X.utils.aoa_to_sheet(aoa); if (widths) ws["!cols"] = widths.map((w) => ({ wch: w })); return ws; }
function sectionAOA(sec, rows) {
  const head = ["S.No", "Register No.", "Student Name", "Class", ...sec.sessions.map((s) => `${fmtDate(s.date)} ${s.time}${s.subject ? " " + s.subject : ""}`), "Present", "OD", "Marked", "Attendance %", "Status", "University Email", "Phone"];
  return [head, ...rows.map((r) => [r.no, r.reg, r.name, r.cls || "", ...r.per, r.p, r.od, r.marked, r.pct == null ? "" : Number(r.pct.toFixed(1)), r.status, r.email || "", r.phone || ""])];
}
const safeSheetName = (n, used) => { let b = n.replace(/[\\/?*[\]:]/g, " ").slice(0, 31), x = b, i = 2; while (used.has(x)) x = b.slice(0, 28) + " " + i++; used.add(x); return x; };
function exportSectionsExcel(name, items, summaryAOA) {
  withXLSX((X) => {
    const wb = X.utils.book_new(); const used = new Set();
    if (summaryAOA) X.utils.book_append_sheet(wb, sheet(X, summaryAOA, [5, 30, 22, 30, 9, 10, 10, 10, 12]), safeSheetName("Summary", used));
    items.forEach(({ sec, rows }) => {
      const aoa = sectionAOA(sec, rows);
      aoa.unshift([`${sec.name} · ${batchOf(sec.batchId)?.label || ""} · ${sec.room || ""} · In-charge: ${sec.incharge || ""}`], []);
      X.utils.book_append_sheet(wb, sheet(X, aoa, [5, 18, 34, 18, ...sec.sessions.map(() => 7), 8, 6, 8, 12, 14, 38, 14]), safeSheetName(sec.name, used));
    });
    X.writeFile(wb, `${name}.xlsx`.replace(/[\\/:*?"<>|·]/g, "-"));
  });
}
function exportBatchExcel(bid, list, rosters, atts) {
  const items = list.map((sec, i) => ({ sec, ...computeSection(sec, rosters[i], atts[sec.id] || {}) }));
  const sum = [[`Attendance summary – ${batchOf(bid)?.label || ""} · ${batchOf(bid)?.program || ""}`], [`Eligibility: ${threshold()}% attendance or above`], [],
    ["No.", "Section", "Room", "Class in-charge", "Students", "Sessions marked", "Average %", `Below ${threshold()}%`, "Not yet marked"],
    ...items.map((it, i) => [i + 1, it.sec.name, it.sec.room || "", it.sec.incharge || "", it.summary.students, it.summary.sessionsMarked,
      it.summary.avg == null ? "" : Number(it.summary.avg.toFixed(1)), it.summary.below, it.summary.notMarked])];
  exportSectionsExcel(`Attendance ${batchOf(bid)?.label || bid}`, items, sum);
}
function downloadCSV(name, aoa) {
  const csv = aoa.map((r) => r.map((c) => { const s = String(c ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ───────────────────────── boot ─────────────────────────
async function loadBase() {
  S.config = await store.getConfig();
  S.sections = S.profile.role === "student" ? [] : await store.listSections();
}
async function afterLogin() {
  S.profile = await store.getProfile(S.user.email);
  if (!S.profile.role) return go("noaccess", {}, true);
  try { await loadBase(); } catch (e) { toast(friendlyError(e), 5000); }
  if (S.profile.role === "student") return go("student", {}, true);
  const h = parseHash();
  const staffViews = ["home", "section", "mark", "reports", "sectionReport", "defaulters"].concat(isAdmin() ? ["staff", "import"] : []);
  if (staffViews.includes(h.view)) go(h.view, h.p, true);
  else go(isAdmin() && !S.sections.length ? "import" : "home", {}, true);
}
async function render() {
  const { view, p } = S.route;
  const fn = views[view];
  if (!fn) return go("home", {}, true);
  try { await fn(p); } catch (e) {
    console.error(e);
    $app.innerHTML = shell({ title: "Something went wrong", backBtn: true, body: `<div class="card"><p>${esc(friendlyError(e))}</p><button class="btn" onclick="location.reload()">Reload</button></div>` });
    wireShell();
  }
}
store.onAuth(async (u) => {
  S.user = u; S.profile = null; S.dirty = false;
  if (!u) { S.route = { view: "login", p: {} }; history.replaceState(S.route, "", location.pathname + location.search); return views.login(); }
  if (!u.verified) { S.route = { view: "verify", p: {} }; return views.verify(); }
  await afterLogin();
});
