import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';

interface DiaryBlock {
  type: string;
  text: string;
  checked: boolean;
  open?: boolean;
  color?: string;
  bold?: boolean;
  children: DiaryBlock[];
}

interface DiaryEntryRecord {
  id: string;
  uid: string;
  title: string;
  date: string;
  label: string;
  note: string;
  year: number;
  created: number;
  blocks: DiaryBlock[];
}

declare global {
  interface Window {
    __staticApi?: (input: RequestInfo | URL, opts?: RequestInit) => Promise<Response>;
    __resolveStaticApiReady?: () => void;
    __staticApiReady?: Promise<void>;
  }
}

const origFetch = window.fetch.bind(window);
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let authReadyPromise: Promise<User | null> | null = null;
function waitForInitialAuth(): Promise<User | null> {
  if (!authReadyPromise) {
    authReadyPromise = new Promise((resolve) => {
      const unsub = onAuthStateChanged(auth, (user) => {
        unsub();
        resolve(user);
      });
    });
  }
  return authReadyPromise;
}

function sanitizeBlocks(list: unknown, depth = 0): DiaryBlock[] {
  if (!Array.isArray(list) || depth > 20) return [];
  return list.slice(0, 500).map((item) => {
    const b = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const clean: DiaryBlock = {
      type: typeof b.type === 'string' ? b.type.slice(0, 20) : 'p',
      text: typeof b.text === 'string' ? b.text.slice(0, 20000) : '',
      checked: Boolean(b.checked),
      children: sanitizeBlocks(b.children, depth + 1),
    };
    if (typeof b.open === 'boolean') {
      clean.open = b.open;
    }
    if (typeof b.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.color)) {
      clean.color = b.color.toLowerCase();
    }
    if (b.bold === true) {
      clean.bold = true;
    }
    return clean;
  });
}

function sanitizeDate(raw: unknown): string {
  const s = String(raw || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function sanitizeYear(rawYear: unknown, dateStr: string): number {
  if (dateStr) {
    const y = Number(dateStr.slice(0, 4));
    if (Number.isInteger(y) && y >= 0 && y <= 2200) return y;
  }
  const n = Math.floor(Number(rawYear) || 0);
  return n >= 0 && n <= 2200 ? n : 0;
}

function sanitizeId(rawId: unknown): string {
  const cleaned = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length >= 1 && cleaned.length <= 128) return cleaned;
  return crypto.randomUUID();
}

async function ensureUserMeta(uid: string): Promise<{ migratedFromEnc: boolean }> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }
  if (snap.exists()) {
    const data = snap.data();
    return { migratedFromEnc: Boolean(data?.migratedFromEnc) };
  }
  try {
    await setDoc(userRef, {
      uid,
      migratedFromEnc: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }
  return { migratedFromEnc: false };
}

async function checkHasAnyEntries(uid: string): Promise<boolean> {
  const path = `users/${uid}/entries`;
  try {
    const q = query(collection(db, 'users', uid, 'entries'), where('uid', '==', uid), limit(1));
    const snap = await getDocs(q);
    return !snap.empty;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function decryptDataEnc(password: string): Promise<{ entries?: unknown[]; pages?: Record<string, unknown[]> }> {
  if (!window.crypto?.subtle) {
    throw new Error('브라우저의 WebCrypto(HTTPS) 기능을 사용할 수 없어요.');
  }
  const res = await origFetch('./data.enc', { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`일기 데이터(data.enc)를 불러오지 못했어요. (HTTP ${res.status})`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength <= 28) {
    throw new Error('일기 데이터(data.enc) 형식이 올바르지 않아요.');
  }
  const salt = buf.slice(0, 16);
  const iv = buf.slice(16, 28);
  const ct = buf.slice(28);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  } catch {
    const err = new Error('비밀번호가 맞지 않아요.') as Error & { code?: string };
    err.code = 'WRONG_PASSWORD';
    throw err;
  }
  const text = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(text) as { entries?: unknown[]; pages?: Record<string, unknown[]> };
}

async function getAuthStatus() {
  const user = auth.currentUser ?? (await waitForInitialAuth());
  if (!user) {
    return { setup: true, authed: false, firebaseGoogle: true, needsEncImport: false, email: '', allowed: '' };
  }
  const meta = await ensureUserMeta(user.uid);
  let needsEncImport = false;
  if (!meta.migratedFromEnc) {
    const hasEntries = await checkHasAnyEntries(user.uid);
    if (hasEntries) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          migratedFromEnc: true,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    } else {
      needsEncImport = true;
    }
  }
  return {
    setup: true,
    authed: !needsEncImport,
    firebaseGoogle: true,
    needsEncImport,
    email: user.email || '',
    allowed: user.email || '',
  };
}

let cachedEntries: DiaryEntryRecord[] | null = null;

async function handleApi(input: RequestInfo | URL, opts: RequestInit = {}): Promise<Response> {
  const u = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
  if (!u.startsWith('/api/')) return origFetch(input, opts);

  const url = new URL(u, location.href);
  const method = (opts.method || 'GET').toUpperCase();
  const p = url.pathname;

  if (p === '/api/auth' && method === 'GET') {
    try {
      return json(await getAuthStatus());
    } catch (err) {
      const msg = err instanceof Error ? err.message : '인증 상태 확인 실패';
      return json({ setup: true, authed: false, firebaseGoogle: true, needsEncImport: false, error: msg }, 500);
    }
  }

  if (p === '/api/auth/firebase-google' && method === 'POST') {
    try {
      await signInWithPopup(auth, googleProvider);
      cachedEntries = null;
      const st = await getAuthStatus();
      return json({ ok: true, needsEncImport: st.needsEncImport });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google 로그인에 실패했어요.';
      return json({ error: msg }, 401);
    }
  }

  if (p === '/api/auth/login' && method === 'POST') {
    const user = auth.currentUser;
    if (!user) return json({ error: '먼저 Google 계정으로 로그인해 주세요.' }, 401);
    const pw = String((JSON.parse(String(opts.body || '{}')) as { password?: string }).password || '');
    try {
      const rawDb = await decryptDataEnc(pw);
      await ensureUserMeta(user.uid);
      const rawEntries = Array.isArray(rawDb) ? rawDb : Array.isArray(rawDb.entries) ? rawDb.entries : [];
      const rawPages = !Array.isArray(rawDb) && rawDb.pages && typeof rawDb.pages === 'object' ? rawDb.pages : {};

      const chunkSize = 200;
      for (let i = 0; i < rawEntries.length; i += chunkSize) {
        const chunk = rawEntries.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const item of chunk) {
          const e = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const entryId = sanitizeId(e.id);
          const cleanNoDash = entryId.replace(/-/g, '');
          const rawBlocks = rawPages[entryId] || rawPages[cleanNoDash] || [];
          const date = sanitizeDate(e.date);
          const payload = {
            uid: user.uid,
            title: String(e.title || '').slice(0, 200),
            date,
            label: String(e.label || '').slice(0, 100),
            note: String(e.note || '').slice(0, 200),
            year: sanitizeYear(e.year, date),
            created: Math.max(0, Math.floor(Number(e.created) || 0)),
            blocks: sanitizeBlocks(rawBlocks),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          batch.set(doc(db, 'users', user.uid, 'entries', entryId), payload);
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/entries`);
        }
      }

      try {
        await updateDoc(doc(db, 'users', user.uid), {
          migratedFromEnc: true,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }

      cachedEntries = null;
      return json({ ok: true, importedCount: rawEntries.length });
    } catch (err) {
      const typed = err as Error & { code?: string };
      const msg = typed?.code === 'WRONG_PASSWORD' ? typed.message : typed?.message || '일기장 가져오기에 실패했어요.';
      return json({ error: msg }, typed?.code === 'WRONG_PASSWORD' ? 401 : 500);
    }
  }

  if (p === '/api/auth/skip-import' && method === 'POST') {
    const user = auth.currentUser;
    if (!user) return json({ error: '로그인이 필요해요.' }, 401);
    await ensureUserMeta(user.uid);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        migratedFromEnc: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
    return json({ ok: true });
  }

  if (p === '/api/auth/logout') {
    cachedEntries = null;
    await signOut(auth);
    return json({ ok: true });
  }

  const user = auth.currentUser ?? (await waitForInitialAuth());
  if (!user) return json({ error: '로그인이 필요해요.' }, 401);

  if (p === '/api/entries' && method === 'GET') {
    const path = `users/${user.uid}/entries`;
    try {
      const q = query(collection(db, 'users', user.uid, 'entries'), where('uid', '==', user.uid));
      const snap = await getDocs(q);
      const list: DiaryEntryRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: String(data.uid || user.uid),
          title: String(data.title || ''),
          date: String(data.date || ''),
          label: String(data.label || ''),
          note: String(data.note || ''),
          year: Number(data.year || 0),
          created: Number(data.created || 0),
          blocks: Array.isArray(data.blocks) ? (data.blocks as DiaryBlock[]) : [],
        };
      });
      list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
      cachedEntries = list;
      return json(list.map(({ blocks: _b, ...meta }) => meta));
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }

  if (p === '/api/entries' && method === 'POST') {
    await ensureUserMeta(user.uid);
    const body = JSON.parse(String(opts.body || '{}')) as { date?: string; title?: string; label?: string; note?: string; blocks?: unknown };
    const id = crypto.randomUUID();
    const date = sanitizeDate(body.date);
    const year = sanitizeYear(undefined, date);
    const created = Date.now();
    const title = String(body.title || '').slice(0, 200);
    const label = String(body.label || '').slice(0, 100);
    const note = String(body.note || '').slice(0, 200);
    const blocks = sanitizeBlocks(body.blocks);
    const entryPath = `users/${user.uid}/entries/${id}`;
    try {
      await setDoc(doc(db, 'users', user.uid, 'entries', id), {
        uid: user.uid,
        title,
        date,
        label,
        note,
        year,
        created,
        blocks,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, entryPath);
    }
    const createdMeta: DiaryEntryRecord = {
      id,
      uid: user.uid,
      title,
      date,
      label,
      note,
      year,
      created,
      blocks,
    };
    if (cachedEntries) cachedEntries.unshift(createdMeta);
    const { blocks: _b, ...metaOnly } = createdMeta;
    return json(metaOnly, 201);
  }

  const mm = p.match(/^\/api\/entries\/([0-9a-zA-Z_-]{1,128})\/meta$/);
  if (mm && method === 'PUT') {
    const entryId = mm[1];
    const body = JSON.parse(String(opts.body || '{}')) as { title?: string; date?: string; label?: string; note?: string };
    const entryPath = `users/${user.uid}/entries/${entryId}`;
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (body.title !== undefined) patch.title = String(body.title).slice(0, 200);
    if (body.label !== undefined) patch.label = String(body.label).slice(0, 100);
    if (body.note !== undefined) patch.note = String(body.note).slice(0, 200);
    if (body.date !== undefined) {
      const d = sanitizeDate(body.date);
      patch.date = d;
      patch.year = sanitizeYear(undefined, d);
    }
    try {
      await updateDoc(doc(db, 'users', user.uid, 'entries', entryId), patch);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, entryPath);
    }
    if (cachedEntries) {
      const target = cachedEntries.find((x) => x.id === entryId);
      if (target) {
        if (typeof patch.title === 'string') target.title = patch.title;
        if (typeof patch.label === 'string') target.label = patch.label;
        if (typeof patch.note === 'string') target.note = patch.note;
        if (typeof patch.date === 'string') target.date = patch.date;
        if (typeof patch.year === 'number') target.year = patch.year;
      }
    }
    return json({ ok: true });
  }

  const m = p.match(/^\/api\/entries\/([0-9a-zA-Z_-]{1,128})$/);
  if (m && method === 'GET') {
    const entryId = m[1];
    const cached = cachedEntries?.find((x) => x.id === entryId);
    if (cached) {
      return json({ blocks: cached.blocks || [], edited: false });
    }
    const entryPath = `users/${user.uid}/entries/${entryId}`;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid, 'entries', entryId));
      if (!snap.exists()) return json({ blocks: [], edited: false });
      const data = snap.data();
      return json({ blocks: Array.isArray(data.blocks) ? data.blocks : [], edited: false });
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, entryPath);
    }
  }

  if (m && method === 'PUT') {
    const entryId = m[1];
    const body = JSON.parse(String(opts.body || '{}')) as { blocks?: unknown };
    const blocks = sanitizeBlocks(body.blocks);
    const entryPath = `users/${user.uid}/entries/${entryId}`;
    try {
      await updateDoc(doc(db, 'users', user.uid, 'entries', entryId), {
        blocks,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, entryPath);
    }
    if (cachedEntries) {
      const target = cachedEntries.find((x) => x.id === entryId);
      if (target) target.blocks = blocks;
    }
    return json({ ok: true });
  }

  if (m && method === 'DELETE') {
    const entryId = m[1];
    const entryPath = `users/${user.uid}/entries/${entryId}`;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'entries', entryId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, entryPath);
    }
    if (cachedEntries) {
      cachedEntries = cachedEntries.filter((x) => x.id !== entryId);
    }
    return json({ ok: true });
  }

  return json({ error: '지원하지 않는 요청이에요.' }, 404);
}

export function initFirebaseDiaryApi() {
  window.__staticApi = handleApi;
  try {
    window.fetch = handleApi;
  } catch {
    // ignore read-only fetch environments
  }
  if (window.__resolveStaticApiReady) {
    window.__resolveStaticApiReady();
  }
}
