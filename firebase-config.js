// ─────────────────────────────────────────────────────────────
//  1. Paste your Firebase web config here (Firebase console →
//     Project settings → Your apps → Web app → SDK setup → Config).
//  2. Put the email(s) of the first admin(s) in ADMIN_EMAILS.
//     Use the same list in firestore.rules.
//  Until apiKey is filled in, the app runs in DEMO MODE with
//  made-up students, so you can try it without any setup.
// ─────────────────────────────────────────────────────────────
export const firebaseConfig = {
  apiKey: "AIzaSyBxJ9SGvLhKFWetAJDGwM737hrWQHZUMns",
  authDomain: "class-attendance-c03ff.firebaseapp.com",
  projectId: "class-attendance-c03ff",
  storageBucket: "class-attendance-c03ff.firebasestorage.app",
  messagingSenderId: "692796729574",
  appId: "1:692796729574:web:f4a1288d0b54f04ddab327",
};

// Admins can import students, assign teachers and see every report.
export const ADMIN_EMAILS = [
  "oswaltmanojibm@gmail.com",
];

export const APP_NAME = "Class Attendance";
export const INSTITUTION = "Alliance School of Advanced Computing";

// Show a "Continue with Google" button (works if the email is a Google account).
export const SHOW_GOOGLE_SIGNIN = true;

// OD (On Duty: internship, competition, college event).
// true  = OD counts as attended toward the 90%.
// false = OD sessions are left out of the percentage entirely (neither present nor absent).
export const OD_COUNTS_AS_PRESENT = true;
