/* Alerta Hídrica Formosa — Firebase Auth & Firestore Client (ESM CDN v11.4.0) */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  limit,
  serverTimestamp,
  increment,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";

const OperationType = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
};

const ADMIN_EMAIL = "chachoeltano@gmail.com";

let app = null;
let auth = null;
let db = null;
let currentUser = null;
let isAdminUser = false;
let ready = false;
let initError = null;
const authListeners = new Set();

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth?.currentUser?.uid ?? null,
      email: auth?.currentUser?.email ?? null,
      emailVerified: auth?.currentUser?.emailVerified ?? false,
      isAnonymous: auth?.currentUser?.isAnonymous ?? false,
    },
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  throw error;
}

function makeDocId(prefix = "id") {
  const rand =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

function clampStr(v, maxLen) {
  return String(v ?? "").trim().slice(0, maxLen);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, "shelters", "__ping__"));
  } catch (err) {
    if (err instanceof Error && err.message.includes("the client is offline")) {
      console.warn("Firestore offline; se usará caché/respaldo local.");
    }
  }
}

async function syncUserPrivateProfile(user) {
  if (!user || !db || !user.emailVerified) return;
  const ref = doc(db, "users", user.uid, "private", "info");
  try {
    const snap = await getDoc(ref);
    const baseData = {
      ownerId: user.uid,
      email: clampStr(user.email || "", 160),
      displayName: clampStr(user.displayName || user.email?.split("@")[0] || "Usuario", 80),
      alertsEnabled: snap.exists() ? Boolean(snap.data().alertsEnabled) : true,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, {
        email: baseData.email,
        displayName: baseData.displayName,
        alertsEnabled: baseData.alertsEnabled,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, baseData);
    }
  } catch (err) {
    console.warn("No se pudo sincronizar perfil privado:", err?.message || err);
  }
}

async function checkAdminStatus(user) {
  if (!user || !user.emailVerified) return false;
  if (user.email === ADMIN_EMAIL) return true;
  if (!db) return false;
  try {
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

async function initFirebase() {
  try {
    const res = await fetch("/firebase-applet-config.json", { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al leer configuración de Firebase`);
    }
    const cfg = await res.json();
    if (!cfg || !cfg.apiKey || !cfg.projectId) {
      throw new Error("Configuración de Firebase incompleta");
    }

    app = initializeApp(cfg);
    auth = getAuth(app);
    db = cfg.firestoreDatabaseId
      ? getFirestore(app, cfg.firestoreDatabaseId)
      : getFirestore(app);

    await testConnection();

    onAuthStateChanged(auth, async (user) => {
      currentUser = user || null;
      isAdminUser = user ? await checkAdminStatus(user) : false;
      if (user) {
        void syncUserPrivateProfile(user);
      }
      authListeners.forEach((cb) => {
        try {
          cb({ user: currentUser, isAdmin: isAdminUser });
        } catch {}
      });
    });

    ready = true;
    initError = null;
  } catch (err) {
    initError = err instanceof Error ? err.message : String(err);
    console.warn("Firebase no disponible en este entorno:", initError);
    ready = false;
  }
  window.dispatchEvent(new CustomEvent("ahf-firebase-ready", { detail: { ready, initError } }));
}

function requireVerifiedUser() {
  if (!ready || !auth || !db) {
    throw new Error("El inicio de sesión no está disponible en este momento.");
  }
  const u = auth.currentUser;
  if (!u) {
    throw new Error("Iniciá sesión con Google para realizar esta acción.");
  }
  if (!u.emailVerified) {
    throw new Error("Tu correo debe estar verificado por Google para guardar o publicar.");
  }
  return u;
}

async function signInWithGoogle() {
  if (!ready || !auth) {
    throw new Error("Servicio de autenticación no disponible.");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

async function logOut() {
  if (!auth) return;
  await signOut(auth);
}

function formatCreatedArt(ts) {
  try {
    const d = ts?.toDate ? ts.toDate() : ts instanceof Date ? ts : new Date();
    return d.toLocaleString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "America/Argentina/Buenos_Aires",
    });
  } catch {
    return "reciente";
  }
}

const CAT_LABELS = {
  agua_calle: "💧 Agua en calle / anegamiento",
  corte_camino: "🚧 Camino o puente cortado",
  filtracion_defensa: "🚨 Filtración o daño en defensa",
  necesita_asistencia: "🆘 Solicitud de asistencia / insumos",
  acopio_activo: "📦 Punto de acopio vecinal activo",
};

async function listReports() {
  if (!ready || !db) return null;
  const path = "reports";
  try {
    const q = query(
      collection(db, path),
      where("status", "in", ["active", "resolved"]),
      limit(60)
    );
    const snap = await getDocs(q);
    const reports = [];
    const voteChecks = [];
    const uid = auth?.currentUser?.uid || null;

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const createdMs = d.createdAt?.toMillis ? d.createdAt.toMillis() : 0;
      const item = {
        id: docSnap.id,
        source: "firestore",
        authorId: d.authorId,
        authorName: d.authorName,
        lat: Number(d.lat),
        lon: Number(d.lon),
        region: d.region,
        categoria: d.categoria,
        categoria_label: CAT_LABELS[d.categoria] || d.categoria,
        barrio: d.barrio,
        descripcion: d.descripcion,
        contacto: d.contacto || "",
        photoDataUrl: d.photoDataUrl || "",
        urgency: d.urgency || "media",
        status: d.status || "active",
        verificadoOficial: Boolean(d.verificadoOficial),
        confirmCount: Number(d.confirmCount || 0),
        clearCount: Number(d.clearCount || 0),
        createdMs,
        created_art: formatCreatedArt(d.createdAt),
        userVote: null,
      };
      reports.push(item);
      if (uid) {
        voteChecks.push(
          getDoc(doc(db, "reports", docSnap.id, "votes", uid))
            .then((vs) => {
              if (vs.exists()) item.userVote = vs.data().vote;
            })
            .catch(() => {})
        );
      }
    });

    if (voteChecks.length) await Promise.all(voteChecks);
    reports.sort((a, b) => b.createdMs - a.createdMs);
    return reports;
  } catch (err) {
    console.warn("No se pudieron leer reportes de Firestore:", err?.message || err);
    return null;
  }
}

async function compressImageToDataUrl(file) {
  if (!file) return "";
  if (!file.type.startsWith("image/")) {
    throw new Error("El archivo debe ser una imagen.");
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Imagen inválida o dañada."));
    el.src = dataUrl;
  });

  const maxDim = 480;
  let w = img.width;
  let h = img.height;
  if (w > maxDim || h > maxDim) {
    if (w >= h) {
      h = Math.round((h * maxDim) / w);
      w = maxDim;
    } else {
      w = Math.round((w * maxDim) / h);
      h = maxDim;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, w, h);

  for (const q of [0.68, 0.52, 0.38, 0.25]) {
    const out = canvas.toDataURL("image/jpeg", q);
    if (out.length <= 92000) return out;
  }
  const smallCanvas = document.createElement("canvas");
  smallCanvas.width = Math.max(180, Math.round(w * 0.6));
  smallCanvas.height = Math.max(180, Math.round(h * 0.6));
  smallCanvas.getContext("2d").drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
  const out = smallCanvas.toDataURL("image/jpeg", 0.35);
  if (out.length > 94000) {
    throw new Error("La imagen sigue siendo muy pesada. Probá con otra foto más pequeña.");
  }
  return out;
}

async function createReport(payload) {
  const user = requireVerifiedUser();
  const reportId = makeDocId("rep");
  const path = `reports/${reportId}`;

  const region = ["formosa", "clorinda", "herradura"].includes(payload.region)
    ? payload.region
    : "formosa";
  const categoria = Object.keys(CAT_LABELS).includes(payload.categoria)
    ? payload.categoria
    : "agua_calle";
  const urgency = ["baja", "media", "alta", "critica"].includes(payload.urgency)
    ? payload.urgency
    : "media";
  const barrio = clampStr(payload.barrio, 80);
  const descripcion = clampStr(payload.descripcion, 320);

  if (barrio.length < 2) throw new Error("Indicá el barrio o sector (mín. 2 caracteres).");
  if (descripcion.length < 6) throw new Error("Describí brevemente la situación (mín. 6 caracteres).");

  const docData = {
    authorId: user.uid,
    authorName: clampStr(user.displayName || user.email?.split("@")[0] || "Vecino", 80),
    lat: Number(payload.lat),
    lon: Number(payload.lon),
    region,
    categoria,
    barrio,
    descripcion,
    contacto: clampStr(payload.contacto || "", 60),
    photoDataUrl: String(payload.photoDataUrl || "").slice(0, 95000),
    urgency,
    status: "active",
    verificadoOficial: false,
    confirmCount: 0,
    clearCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, "reports", reportId), docData);
    return { id: reportId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function voteOnReport(reportId, vote) {
  const user = requireVerifiedUser();
  if (vote !== "confirm" && vote !== "clear") {
    throw new Error("Tipo de voto inválido.");
  }
  const repRef = doc(db, "reports", reportId);
  const voteRef = doc(db, "reports", reportId, "votes", user.uid);
  const path = `reports/${reportId}/votes/${user.uid}`;

  try {
    const existingVote = await getDoc(voteRef);
    if (existingVote.exists()) {
      throw new Error("Ya registraste tu voto en este reporte.");
    }
    const batch = writeBatch(db);
    batch.set(voteRef, {
      userId: user.uid,
      vote,
      createdAt: serverTimestamp(),
    });
    batch.update(repRef, {
      confirmCount: vote === "confirm" ? increment(1) : increment(0),
      clearCount: vote === "clear" ? increment(1) : increment(0),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    if (err?.message?.includes("Ya registraste")) throw err;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function resolveReport(reportId) {
  requireVerifiedUser();
  const path = `reports/${reportId}`;
  try {
    await updateDoc(doc(db, "reports", reportId), {
      status: "resolved",
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

async function verifyReport(reportId, verified) {
  requireVerifiedUser();
  if (!isAdminUser) {
    throw new Error("Solo administradores verificados pueden marcar reportes como oficiales.");
  }
  const path = `reports/${reportId}`;
  try {
    await updateDoc(doc(db, "reports", reportId), {
      verificadoOficial: Boolean(verified),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

async function removeReport(reportId) {
  requireVerifiedUser();
  const path = `reports/${reportId}`;
  try {
    await deleteDoc(doc(db, "reports", reportId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

async function listSavedLocations() {
  if (!ready || !db || !auth?.currentUser) return [];
  const uid = auth.currentUser.uid;
  const path = `users/${uid}/savedLocations`;
  try {
    const q = query(
      collection(db, path),
      where("ownerId", "==", uid),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((s) => ({ id: s.id, ...s.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  } catch (err) {
    console.warn("No se pudieron leer lugares guardados:", err?.message || err);
    return [];
  }
}

async function saveUserLocation(payload) {
  const user = requireVerifiedUser();
  const locId = makeDocId("loc");
  const path = `users/${user.uid}/savedLocations/${locId}`;
  const name = clampStr(payload.name, 80);
  if (name.length < 2) throw new Error("Poné un nombre corto (ej. Mi casa, Casa mamá).");

  const region = ["formosa", "clorinda", "herradura"].includes(payload.region)
    ? payload.region
    : "formosa";
  const cotaEscalaM = Math.max(0, Math.min(120, Number(payload.cotaEscalaM || 10)));
  const alertThresholdM = Math.max(4, Math.min(14, Number(payload.alertThresholdM || 10.5)));
  const notifyRainMm = Math.max(0, Math.min(300, Number(payload.notifyRainMm ?? 40)));

  try {
    await setDoc(doc(db, "users", user.uid, "savedLocations", locId), {
      ownerId: user.uid,
      name,
      region,
      lat: Number(payload.lat),
      lon: Number(payload.lon),
      cotaEscalaM,
      alertThresholdM,
      notifyRainMm,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id: locId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function deleteSavedLocation(locId) {
  const user = requireVerifiedUser();
  const path = `users/${user.uid}/savedLocations/${locId}`;
  try {
    await deleteDoc(doc(db, "users", user.uid, "savedLocations", locId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

async function getAlertPreference() {
  if (!ready || !db || !auth?.currentUser) return true;
  try {
    const snap = await getDoc(doc(db, "users", auth.currentUser.uid, "private", "info"));
    return snap.exists() ? Boolean(snap.data().alertsEnabled) : true;
  } catch {
    return true;
  }
}

async function setAlertPreference(enabled) {
  const user = requireVerifiedUser();
  const path = `users/${user.uid}/private/info`;
  const ref = doc(db, "users", user.uid, "private", "info");
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        alertsEnabled: Boolean(enabled),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: user.uid,
        email: clampStr(user.email || "", 160),
        displayName: clampStr(user.displayName || user.email?.split("@")[0] || "Usuario", 80),
        alertsEnabled: Boolean(enabled),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function listShelters() {
  if (!ready || !db) return [];
  try {
    const q = query(
      collection(db, "shelters"),
      where("status", "in", ["open", "near_full", "full", "closed"]),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((s) => ({ id: s.id, ...s.data() }));
  } catch (err) {
    console.warn("No se pudieron leer refugios de Firestore:", err?.message || err);
    return [];
  }
}

async function upsertShelter(shelterId, data) {
  requireVerifiedUser();
  if (!isAdminUser) {
    throw new Error("Solo administradores verificados pueden actualizar el estado de refugios.");
  }
  const safeId = String(shelterId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
  const path = `shelters/${safeId}`;
  const region = ["formosa", "clorinda", "herradura"].includes(data.region) ? data.region : "formosa";
  const status = ["open", "near_full", "full", "closed"].includes(data.status) ? data.status : "open";
  const occupancyPct = Math.max(0, Math.min(100, Math.round(Number(data.occupancyPct || 0))));

  const payload = {
    nombre: clampStr(data.nombre, 120),
    direccion: clampStr(data.direccion, 180),
    region,
    status,
    occupancyPct,
    ambulanceAccess: Boolean(data.ambulanceAccess),
    notes: clampStr(data.notes || "", 240),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, "shelters", safeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function deleteShelter(shelterId) {
  requireVerifiedUser();
  if (!isAdminUser) {
    throw new Error("Solo administradores verificados pueden eliminar refugios.");
  }
  const safeId = String(shelterId || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
  const path = `shelters/${safeId}`;
  try {
    await deleteDoc(doc(db, "shelters", safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

window.firebaseBridge = {
  isReady: () => ready,
  getInitError: () => initError,
  getUser: () => currentUser,
  isAdmin: () => isAdminUser,
  onAuthChange: (cb) => {
    authListeners.add(cb);
    cb({ user: currentUser, isAdmin: isAdminUser });
    return () => authListeners.delete(cb);
  },
  signInWithGoogle,
  logOut,
  listReports,
  compressImageToDataUrl,
  createReport,
  voteOnReport,
  resolveReport,
  verifyReport,
  removeReport,
  listSavedLocations,
  saveUserLocation,
  deleteSavedLocation,
  getAlertPreference,
  setAlertPreference,
  listShelters,
  upsertShelter,
  deleteShelter,
};

void initFirebase();
