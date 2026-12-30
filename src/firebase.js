// src/firebase.js
import { initializeApp } from "firebase/app";
import { getAuth, setPersistence, browserLocalPersistence, onAuthStateChanged } from "firebase/auth";
import { getFunctions } from "firebase/functions";
import { initializeFirestore, memoryLocalCache } from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);

// Auth Fix (Vite build white-screen issue)
export const auth = getAuth(app);
export const functions = getFunctions(app);
export const persistenceReady = setPersistence(auth, browserLocalPersistence).catch((error) => {
  console.error("Auth persistence error:", error);
});

// Use isolated per-tab memory cache so multi-tab anonymous/customer sessions on "/"
// never desync Staff/Admin Auth tokens over a shared IndexedDB WebChannel (fixes
// "REST 200 OK; SDK WebChannel blocked" permission-denied errors on login).
// Do NOT switch back to persistentMultipleTabManager() while Auth shares origin state.
export const db = initializeFirestore(app, {
  localCache: memoryLocalCache(),
});

// authReady promise — App.js isko await karta hai
export const authReady = new Promise((resolve) => {
  const unsub = onAuthStateChanged(auth, (user) => {
    unsub();
    resolve(user);
  });
});