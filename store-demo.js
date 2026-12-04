// Demo data layer: made-up students, saved in this browser only.
// Used automatically until firebase-config.js has a real apiKey.
const KEY = "attendance-demo-v1";
const FIRST = ["AARAV", "ANANYA", "ROHAN", "DIYA", "KARTHIK", "MEERA", "ARJUN", "SNEHA", "VIKRAM", "PRIYA", "RAHUL", "KAVYA", "ADITYA", "NEHA", "SAI", "LAKSHMI", "NIKHIL", "POOJA"];
const LAST = ["R", "K", "SHARMA", "REDDY", "NAIR", "S", "IYER", "PATEL", "M", "RAO", "GUPTA", "MENON"];
const SUBJ = ["Q", "L", "A", "AF", "V"];

function rng(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

function build() {
  const r = rng(42);
  const batches = [
    { id: "d2024", label: "Demo 2024 Batch · 6th Sem", program: "AMCAT Training, 7–11 Dec" },
    { id: "d2025", label: "Demo 2025 Batch · 4th Sem", program: "AMCAT Training, 7–11 Dec" },
  ];
  const days = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"];
  const times = ["12:00", "1:00", "2:00", "3:00"];
  const defs = [
    ["d2024-cse-a", "d2024", "CSE A", "LT 308", "Dr. Demo Teacher"],
    ["d2024-cse-b", "d2024", "CSE B", "LT 307", "Dr. Demo Teacher"],
    ["d2025-it-core", "d2025", "IT Core", "LT 212", "Ms. Second Teacher"],
  ];
  const sections = [], rosters = {}, attendance = {};
  let n = 1;
  for (const [id, batchId, name, room, incharge] of defs) {
    const sessions = [];
    for (const d of days) times.forEach((t, i) => sessions.push({ id: `${d}_${i + 1}`, date: d, time: t, subject: SUBJ[Math.floor(r() * 5)] }));
    const students = [];
    for (let i = 0; i < 14; i++, n++) {
      const nm = `${FIRST[Math.floor(r() * FIRST.length)]} ${LAST[Math.floor(r() * LAST.length)]}`;
      const reg = `24110210600${String(n).padStart(2, "0")}`;
      students.push({ reg, name: nm, cls: `${name}`, email: `student${n}@demo.edu`, phone: `98${String(10000000 + n * 7919).slice(0, 8)}` });
    }
    students.sort((a, b) => a.reg.localeCompare(b.reg));
    sections.push({ id, batchId, name, room, incharge, note: `Demo section · Room ${room}`, sessions, studentCount: students.length });
    rosters[id] = students;
    attendance[id] = {};
    // first 13 sessions already marked; a few students attend less
    sessions.slice(0, 13).forEach((s) => {
      const rec = {};
      students.forEach((st, i) => { const p = i % 5 === 3 ? 0.7 : 0.97; rec[st.reg] = r() < p ? "P" : "A"; });
      attendance[id][s.id] = { sectionId: id, sessionId: s.id, date: s.date, records: rec, markedBy: "teacher@demo.edu", markedAt: Date.now() };
    });
  }
  const staff = {
    "teacher@demo.edu": { name: "Dr. Demo Teacher", role: "teacher", sections: ["d2024-cse-a", "d2024-cse-b"], allSections: false },
  };
  return {
    config: { threshold: 90, subjects: { A: "Automata", AF: "Automata Fix", Q: "Quantitative", L: "Logical", V: "Verbal" }, batches },
    sections, rosters, attendance, staff,
  };
}

let state;
function load() {
  try { const s = localStorage.getItem(KEY); if (s) { state = JSON.parse(s); return; } } catch (e) {}
  state = build();
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
load();

let user = null; const listeners = [];
function emit() { listeners.forEach((cb) => cb(user)); }
try { const u = sessionStorage.getItem(KEY + "-user"); if (u) user = JSON.parse(u); } catch (e) {}
function setUser(u) { user = u; try { u ? sessionStorage.setItem(KEY + "-user", JSON.stringify(u)) : sessionStorage.removeItem(KEY + "-user"); } catch (e) {} emit(); }
const lc = (s) => String(s || "").trim().toLowerCase();
const clone = (x) => JSON.parse(JSON.stringify(x));

export const DEMO_ACCOUNTS = [
  { label: "Admin", email: "admin@demo.edu" },
  { label: "Teacher (CSE A, CSE B)", email: "teacher@demo.edu" },
  { label: "Student (low attendance)", email: "student4@demo.edu" },
];

export const store = {
  demo: true,
  onAuth(cb) { listeners.push(cb); setTimeout(() => cb(user), 0); return () => {}; },
  async signIn(email) { setUser({ email: lc(email), verified: true, name: "" }); },
  async signUp(email) { setUser({ email: lc(email), verified: true, name: "" }); },
  async google() { throw new Error("Google sign-in works once Firebase is set up."); },
  async resetPassword() {},
  async resendVerification() {},
  async refreshUser() { return user; },
  async signOut() { setUser(null); },
  async getProfile(email) {
    email = lc(email);
    if (email === "admin@demo.edu") return { role: "admin", name: "Demo Admin", allSections: true, sections: [] };
    const st = state.staff[email];
    if (st) return { role: st.role, name: st.name, allSections: !!st.allSections, sections: st.sections || [] };
    for (const [sid, list] of Object.entries(state.rosters)) {
      const s = list.find((x) => lc(x.email) === email);
      if (s) return { role: "student", name: s.name, reg: s.reg, sectionId: sid };
    }
    return { role: null };
  },
  async getConfig() { return clone(state.config); },
  async listSections() { return clone(state.sections); },
  async getSection(id) { return clone(state.sections.find((s) => s.id === id) || null); },
  async getRoster(id) { return clone(state.rosters[id] || []); },
  async getSectionAttendance(id) { return clone(state.attendance[id] || {}); },
  async getAllAttendance(ids) {
    const out = {}; (ids || Object.keys(state.attendance)).forEach((id) => (out[id] = clone(state.attendance[id] || {}))); return out;
  },
  async saveAttendance(sectionId, session, records, by) {
    (state.attendance[sectionId] ||= {})[session.id] = { sectionId, sessionId: session.id, date: session.date, records: clone(records), markedBy: lc(by), markedAt: Date.now() };
    save(); return "saved";
  },
  async addSession(sectionId, sessions) { const s = state.sections.find((x) => x.id === sectionId); if (s) s.sessions = clone(sessions); save(); },
  async listStaff() { return Object.entries(state.staff).map(([email, v]) => ({ email, ...v })); },
  async saveStaff(email, data) { state.staff[lc(email)] = clone(data); save(); },
  async deleteStaff(email) { delete state.staff[lc(email)]; save(); },
  async importSeed() { throw new Error("Importing real students needs Firebase. Demo mode keeps made-up data only."); },
  resetDemo() { state = build(); save(); },
};
