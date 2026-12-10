import { getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFunctions } from "firebase/functions";

const firebaseConfig = {
  // Configuration Web Firebase publique (la clé API Web n'est pas un secret).
  // Les variables Vercel restent prioritaires si elles sont fournies.
  apiKey:
    import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyBaH9nab7GenUzF_tHuDwQOPhAUGQH-oWU",
  authDomain:
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "meta-capi-app.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "meta-capi-app",
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "meta-capi-app.firebasestorage.app",
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "972779076968",
  appId:
    import.meta.env.VITE_FIREBASE_APP_ID ||
    "1:972779076968:web:0b3273a01644985aa82add",
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const functions = getFunctions(app, "us-central1");
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
