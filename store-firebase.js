// Firebase data layer (Auth + Firestore, free Spark plan).
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, GoogleAuthProvider, signInWithPopup, signOut, reload,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, getDoc, setDoc,
  getDocs, collection, writeBatch, deleteDoc, serverTimestamp, updateDoc, FieldPath,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, ADMIN_EMAILS } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
let db;
try {
  // Offline cache: teachers can mark attendance with weak signal; it syncs later.
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch (e) {
  db = initializeFirestore(app, {});
}

const lc = (s) => String(s || "").trim().toLowerCase();

// Resolve when the server confirms, or after a few seconds when offline (write is queued).
function settle(p, ms = 4000) {
  return Promise.race([p.then(() => "saved"), new Promise((r) => setTimeout(() => r("queued"), ms))]);
}

// ── Privacy: marks are stored under a code per student, not the register number ──
// code = first 20 hex chars of SHA-256(secret + ":" + regNo). The secret lives in private/key,
// which only staff can read; each student's own code is copied into their studentLogins record.
// So a student who inspects the data sees classmates' marks only as anonymous codes.
let ROLE = null, MY = null, SECRET = null;
const rosterCache = {}; // sectionId -> { code: reg }
async function sha(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function getSecret(createIfMissing = false) {
  if (SECRET) return SECRET;
  const ref = doc(db, "private", "key");
  const s = await getDoc(ref);
  if (s.exists()) return (SECRET = s.data().secret);
  if (!createIfMissing) throw new Error("Privacy key missing. The admin needs to run Import students once.");
  const rnd = crypto.getRandomValues(new Uint8Array(24));
  SECRET = [...rnd].map((x) => x.toString(16).padStart(2, "0")).join("");
  await setDoc(ref, { secret: SECRET });
  return SECRET;
}
const codeFor = async (reg) => (await sha(`${await getSecret()}:${reg}`)).slice(0, 20);
async function codeMap(sectionId) {
  if (rosterCache[sectionId]) return rosterCache[sectionId];
  const r = await getDoc(doc(db, "rosters", sectionId));
  const m = {};
  for (const st of (r.exists() ? r.data().students || [] : [])) m[await codeFor(st.reg)] = st.reg;
  return (rosterCache[sectionId] = m);
}
// stored records {code|reg: 'P'|'A'} -> {reg: 'P'|'A'} for what this user may see
async function decode(sectionId, records = {}) {
  const out = {};
  if (ROLE === "student") {
    for (const [k, v] of Object.entries(records)) if (k === MY?.code || k === MY?.reg) out[MY.reg] = v;
    return out;
  }
  const m = await codeMap(sectionId);
  for (const [k, v] of Object.entries(records)) out[m[k] || k] = v; // old reg-keyed records pass through
  return out;
}

export const store = {
  demo: false,

  onAuth(cb) {
    return onAuthStateChanged(auth, (u) => cb(u ? { email: lc(u.email), verified: u.emailVerified, name: u.displayName || "" } : null));
  },
  async signIn(email, pw) { await signInWithEmailAndPassword(auth, lc(email), pw); },
  async signUp(email, pw) {
    const c = await createUserWithEmailAndPassword(auth, lc(email), pw);
    await sendEmailVerification(c.user);
  },
  async google() { await signInWithPopup(auth, new GoogleAuthProvider()); },
  async resetPassword(email) { await sendPasswordResetEmail(auth, lc(email)); },
  async resendVerification() { if (auth.currentUser) await sendEmailVerification(auth.currentUser); },
  async refreshUser() {
    if (!auth.currentUser) return null;
    await reload(auth.currentUser);
    await auth.currentUser.getIdToken(true);
    const u = auth.currentUser;
    return { email: lc(u.email), verified: u.emailVerified, name: u.displayName || "" };
  },
  async signOut() { ROLE = MY = SECRET = null; for (const k in rosterCache) delete rosterCache[k]; await signOut(auth); },

  // Work out who this is: admin, teacher or student.
  async getProfile(email) {
    email = lc(email);
    const isListedAdmin = ADMIN_EMAILS.map(lc).includes(email);
    let staff = null, student = null;
    try { const s = await getDoc(doc(db, "staff", email)); if (s.exists()) staff = s.data(); } catch (e) {}
    if (isListedAdmin || staff?.role === "admin") ROLE = "admin";
    else if (staff) ROLE = "teacher";
    if (isListedAdmin || staff?.role === "admin") return { role: "admin", name: staff?.name || "", allSections: true, sections: [] };
    if (staff) return { role: "teacher", name: staff.name || "", allSections: !!staff.allSections, sections: staff.sections || [] };
    try { const s = await getDoc(doc(db, "studentLogins", email)); if (s.exists()) student = s.data(); } catch (e) {}
    if (student) { ROLE = "student"; MY = student; return { role: "student", name: student.name, reg: student.reg, sectionId: student.sectionId }; }
    return { role: null };
  },

  async getConfig() {
    const s = await getDoc(doc(db, "config", "app"));
    return s.exists() ? s.data() : { threshold: 90, subjects: {}, batches: [] };
  },
  async listSections() {
    const snap = await getDocs(collection(db, "sections"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async getSection(id) {
    const s = await getDoc(doc(db, "sections", id));
    return s.exists() ? { id, ...s.data() } : null;
  },
  async getRoster(sectionId) {
    const s = await getDoc(doc(db, "rosters", sectionId));
    return s.exists() ? s.data().students || [] : [];
  },
  // Attendance is ONE document per section: attendance/{sectionId} = { sectionId, sessions: { sessionId: {records, markedBy, markedAt, date} } }
  // This keeps reads tiny (a student's page ≈ 5 reads) so the free plan's 50,000 reads/day go a long way.
  // Returns { sessionId: { sessionId, records: {reg: 'P'|'A'}, markedBy, markedAt } }
  async getSectionAttendance(sectionId) {
    const s = await getDoc(doc(db, "attendance", sectionId));
    const sessions = s.exists() ? s.data().sessions || {} : {};
    const out = {};
    for (const [sid, v] of Object.entries(sessions)) out[sid] = { sessionId: sid, ...v, records: await decode(sectionId, v.records) };
    return out;
  },
  // { sectionId: { sessionId: {...} } } — reports
  async getAllAttendance(sectionIds) {
    const out = {};
    await Promise.all(sectionIds.map(async (id) => { out[id] = await store.getSectionAttendance(id); }));
    return out;
  },
  async saveAttendance(sectionId, session, plain, by) {
    const records = {};
    for (const [reg, v] of Object.entries(plain)) records[await codeFor(reg)] = v;
    const p = updateDoc(doc(db, "attendance", sectionId), new FieldPath("sessions", session.id),
      { date: session.date, records, markedBy: lc(by), markedAt: serverTimestamp() });
    return settle(p);
  },
  async addSession(sectionId, sessions) {
    await updateDoc(doc(db, "sections", sectionId), { sessions });
  },

  async listStaff() {
    const snap = await getDocs(collection(db, "staff"));
    return snap.docs.map((d) => ({ email: d.id, ...d.data() }));
  },
  async saveStaff(email, data) { await setDoc(doc(db, "staff", lc(email)), data); },
  async deleteStaff(email) { await deleteDoc(doc(db, "staff", lc(email))); },

  // Load seed.json (built from the college Excel files) into Firestore.
  async importSeed(seed, progress = () => {}) {
    await getSecret(true);
    const ops = [];
    ops.push(["config/app", { threshold: seed.threshold || 90, subjects: seed.subjects || {}, batches: seed.batches || [] }]);
    for (const s of seed.sections) {
      const { students, ...meta } = s;
      ops.push([`sections/${s.id}`, { ...meta, studentCount: students.length }]);
      ops.push([`rosters/${s.id}`, { sectionId: s.id, students }]);
      ops.push([`attendance/${s.id}`, { sectionId: s.id }, true]); // merge: keeps attendance already marked
      for (const st of students) {
        if (st.email) ops.push([`studentLogins/${lc(st.email)}`, { reg: st.reg, name: st.name, sectionId: s.id, code: await codeFor(st.reg) }]);
      }
    }
    for (let i = 0; i < ops.length; i += 400) {
      const b = writeBatch(db);
      for (const [path, data, merge] of ops.slice(i, i + 400)) merge ? b.set(doc(db, path), data, { merge: true }) : b.set(doc(db, path), data);
      await b.commit();
      progress(Math.min(i + 400, ops.length), ops.length);
    }
    return ops.length;
  },
};
