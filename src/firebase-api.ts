import {
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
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
import {
  auth,
  calendarAuth,
  calendarProvider,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';

interface DiarySpan {
  text: string;
  color?: string;
  bold?: boolean;
  strike?: boolean;
}

interface DiaryBlock {
  type: string;
  text: string;
  checked: boolean;
  open?: boolean;
  color?: string;
  bold?: boolean;
  strike?: boolean;
  spans?: DiarySpan[];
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

interface BookmarkItem {
  id: string;
  title: string;
  url: string;
  created: number;
}

const BOOKMARKS_DOC_ID = 'sys-bookmarks-list';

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

let cachedAccessToken: string | null = null;
function extractErrMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string' && parsed.error) return parsed.error;
  } catch {
    // not JSON
  }
  return raw || fallback;
}
function formatFirebaseAuthError(err: unknown, projectId: string, fallback: string): string {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const rawMsg = extractErrMessage(err, fallback);
  if (code === 'auth/unauthorized-domain' || rawMsg.includes('auth/unauthorized-domain')) {
    return `현재 도메인(${location.hostname})이 인증 프로젝트(${projectId})의 승인된 도메인에 등록되지 않았어요. Firebase Console → Authentication → 설정 → 승인된 도메인에 "${location.hostname}"을 추가해 주세요.`;
  }
  if (code === 'auth/popup-blocked' || rawMsg.includes('auth/popup-blocked')) {
    return '브라우저에서 Google 로그인 팝업이 차단되었어요. 팝업 차단을 허용한 뒤 다시 시도해 주세요.';
  }
  if (code === 'auth/popup-closed-by-user' || rawMsg.includes('auth/popup-closed-by-user')) {
    return 'Google 로그인 팝업이 닫혔어요. 다시 눌러 로그인을 완료해 주세요.';
  }
  if (code === 'auth/cancelled-popup-request' || rawMsg.includes('auth/cancelled-popup-request')) {
    return '이미 열린 로그인 팝업이 있거나 요청이 취소되었어요. 다시 시도해 주세요.';
  }
  if (code === 'auth/operation-not-allowed' || rawMsg.includes('auth/operation-not-allowed')) {
    return `Firebase Console(${projectId})의 Authentication → Sign-in method에서 Google 로그인을 활성화해 주세요.`;
  }
  if (code === 'auth/user-mismatch' || rawMsg.includes('auth/user-mismatch')) {
    return '신부의 일기 로그인 계정과 다른 Google 계정이 선택되었어요. 동일한 계정으로 다시 선택해 주세요.';
  }
  return rawMsg;
}
function getUserEmail(u: User | null | undefined): string {
  if (!u) return '';
  if (u.email) return u.email;
  const p = u.providerData?.find((item) => item?.email);
  return p?.email || '';
}
let authInitialized = false;
let authReadyPromise: Promise<void> | null = null;
function waitForAuthReady(): Promise<void> {
  if (authInitialized) return Promise.resolve();
  if (!authReadyPromise) {
    authReadyPromise =
      typeof auth.authStateReady === 'function'
        ? auth.authStateReady().then(() => {
            authInitialized = true;
          })
        : new Promise<void>((resolve) => {
            const unsub = onAuthStateChanged(auth, () => {
              unsub();
              authInitialized = true;
              resolve();
            });
          });
  }
  return authReadyPromise;
}
async function getCurrentUser(): Promise<User | null> {
  await waitForAuthReady();
  return auth.currentUser;
}
let ensuredMetaUid: string | null = null;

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
    if (b.strike === true) {
      clean.strike = true;
    }
    if (Array.isArray(b.spans) && b.spans.length > 0) {
      const spans: DiarySpan[] = [];
      for (const rawSpan of b.spans.slice(0, 500)) {
        const sp = (rawSpan && typeof rawSpan === 'object' ? rawSpan : {}) as Record<string, unknown>;
        const text = typeof sp.text === 'string' ? sp.text.slice(0, 20000) : '';
        if (!text) continue;
        const item: DiarySpan = { text };
        if (typeof sp.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(sp.color)) {
          item.color = sp.color.toLowerCase();
        }
        if (sp.bold === true) {
          item.bold = true;
        }
        if (sp.strike === true) {
          item.strike = true;
        }
        const prev = spans[spans.length - 1];
        if (
          prev &&
          prev.color === item.color &&
          Boolean(prev.bold) === Boolean(item.bold) &&
          Boolean(prev.strike) === Boolean(item.strike)
        ) {
          prev.text += item.text;
        } else {
          spans.push(item);
        }
      }
      if (spans.length) {
        clean.spans = spans;
        clean.text = spans.map((s) => s.text).join('').slice(0, 20000);
      }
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

function sanitizeBookmarkUrl(raw: unknown): string | null {
  let s = String(raw || '').trim();
  if (!s || s.length > 1000) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) {
    s = `https://${s}`;
  }
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    const normalized = parsed.toString();
    return normalized.length <= 1000 ? normalized : null;
  } catch {
    return null;
  }
}

function sanitizeBookmarks(list: unknown): BookmarkItem[] {
  if (!Array.isArray(list)) return [];
  const result: BookmarkItem[] = [];
  for (const item of list.slice(0, 100)) {
    const b = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const url = sanitizeBookmarkUrl(b.url);
    if (!url) continue;
    let fallbackTitle = url;
    try {
      fallbackTitle = new URL(url).hostname;
    } catch {
      // keep url
    }
    const title = String(b.title || '').trim().slice(0, 100) || fallbackTitle.slice(0, 100);
    result.push({
      id: sanitizeId(b.id),
      title,
      url,
      created: Math.max(0, Math.floor(Number(b.created) || Date.now())),
    });
  }
  return result;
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
    ensuredMetaUid = uid;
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
  ensuredMetaUid = uid;
  return { migratedFromEnc: false };
}

async function checkHasAnyEntries(uid: string): Promise<boolean> {
  const path = `users/${uid}/entries`;
  try {
    const q = query(collection(db, 'users', uid, 'entries'), where('uid', '==', uid), limit(2));
    const snap = await getDocs(q);
    return snap.docs.some((d) => d.id !== BOOKMARKS_DOC_ID);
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
  const user = await getCurrentUser();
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
let cachedBookmarks: BookmarkItem[] | null = null;
let bookmarksDocExists = false;

async function loadBookmarks(uid: string): Promise<BookmarkItem[]> {
  if (cachedBookmarks) return cachedBookmarks;
  const path = `users/${uid}/entries`;
  try {
    const q = query(collection(db, 'users', uid, 'entries'), where('uid', '==', uid));
    const snap = await getDocs(q);
    const bmDoc = snap.docs.find((d) => d.id === BOOKMARKS_DOC_ID);
    if (!bmDoc) {
      bookmarksDocExists = false;
      cachedBookmarks = [];
      return cachedBookmarks;
    }
    bookmarksDocExists = true;
    const data = bmDoc.data();
    cachedBookmarks = sanitizeBookmarks(data?.blocks);
    return cachedBookmarks;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function saveBookmarks(uid: string, list: BookmarkItem[]): Promise<BookmarkItem[]> {
  const clean = sanitizeBookmarks(list);
  const path = `users/${uid}/entries/${BOOKMARKS_DOC_ID}`;
  const ref = doc(db, 'users', uid, 'entries', BOOKMARKS_DOC_ID);
  if (ensuredMetaUid !== uid) {
    await ensureUserMeta(uid);
  }
  if (cachedBookmarks === null) {
    await loadBookmarks(uid);
  }
  if (bookmarksDocExists) {
    try {
      await updateDoc(ref, {
        blocks: clean,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  } else {
    try {
      await setDoc(ref, {
        uid,
        title: BOOKMARKS_DOC_ID,
        date: '',
        label: BOOKMARKS_DOC_ID,
        note: '',
        year: 0,
        created: 0,
        blocks: clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      bookmarksDocExists = true;
    } catch (createErr) {
      try {
        await updateDoc(ref, {
          blocks: clean,
          updatedAt: serverTimestamp(),
        });
        bookmarksDocExists = true;
      } catch {
        handleFirestoreError(createErr, OperationType.CREATE, path);
      }
    }
  }
  cachedBookmarks = clean;
  return clean;
}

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
      const msg = extractErrMessage(err, '인증 상태 확인 실패');
      const curEmail = getUserEmail(auth.currentUser);
      return json({
        setup: true,
        authed: false,
        firebaseGoogle: true,
        needsEncImport: false,
        email: curEmail,
        allowed: curEmail,
        error: msg,
      });
    }
  }

  if (p === '/api/auth/firebase-google' && method === 'POST') {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      cachedAccessToken = credential?.accessToken || null;
      cachedEntries = null;
      cachedBookmarks = null;
      bookmarksDocExists = false;
      const st = await getAuthStatus();
      return json({ ok: true, needsEncImport: st.needsEncImport, calendarConnected: Boolean(cachedAccessToken) });
    } catch (err) {
      const projectId = String(auth.app.options.projectId || 'infranics-200706-282501');
      const msg = formatFirebaseAuthError(err, projectId, 'Google 로그인에 실패했어요.');
      return json({ error: msg }, 401);
    }
  }

  if (p === '/api/auth/login' && method === 'POST') {
    const user = await getCurrentUser();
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
    const user = await getCurrentUser();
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
    cachedBookmarks = null;
    bookmarksDocExists = false;
    cachedAccessToken = null;
    ensuredMetaUid = null;
    await signOut(auth);
    if (calendarAuth !== auth) {
      await signOut(calendarAuth).catch(() => {});
    }
    return json({ ok: true });
  }

  const user = await getCurrentUser();
  if (!user) return json({ error: '로그인 세션이 만료되었어요. 다시 로그인해 주세요.' }, 401);

  if (p === '/api/calendar/connect' && method === 'POST') {
    const diaryEmail = getUserEmail(user);
    let selectAccount = false;
    try {
      const body = opts.body ? (JSON.parse(String(opts.body)) as { selectAccount?: boolean }) : {};
      selectAccount = Boolean(body?.selectAccount);
    } catch {
      selectAccount = false;
    }
    try {
      const params: Record<string, string> = {};
      if (selectAccount) {
        params.prompt = 'select_account consent';
      }
      if (diaryEmail) {
        params.login_hint = diaryEmail;
      }
      calendarProvider.setCustomParameters(params);

      const result =
        calendarAuth === auth
          ? await reauthenticateWithPopup(user, calendarProvider)
          : await signInWithPopup(calendarAuth, calendarProvider);
      const resultEmail = getUserEmail(result.user);
      if (diaryEmail && resultEmail && resultEmail.toLowerCase() !== diaryEmail.toLowerCase()) {
        cachedAccessToken = null;
        return json(
          {
            mismatch: true,
            expectedEmail: diaryEmail,
            actualEmail: resultEmail,
            error: `신부의 일기 계정(${diaryEmail})과 다른 계정(${resultEmail})이 선택되었어요. ${diaryEmail} 계정으로 다시 연결해 주세요.`,
          },
          409
        );
      }
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        return json({ error: 'Google Calendar 접근 토큰을 받지 못했어요.' }, 400);
      }
      cachedAccessToken = credential.accessToken;
      return json({ ok: true, calendarEmail: resultEmail || diaryEmail });
    } catch (err) {
      const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
      if (code === 'auth/user-mismatch') {
        return json(
          {
            mismatch: true,
            expectedEmail: diaryEmail,
            error: diaryEmail
              ? `신부의 일기 계정(${diaryEmail})과 다른 계정이 선택되었어요. ${diaryEmail} 계정으로 다시 연결해 주세요.`
              : '신부의 일기 로그인 계정과 다른 계정이 선택되었어요. 동일한 계정으로 다시 연결해 주세요.',
          },
          409
        );
      }
      const projectId = String(calendarAuth.app.options.projectId || 'infranics-200706-282501');
      const msg = formatFirebaseAuthError(err, projectId, 'Google Calendar 연결에 실패했어요.');
      return json({ error: msg }, 400);
    }
  }

  const isApiNotEnabledError = (status: number, errJson: { error?: { message?: string; errors?: Array<{ reason?: string }> } }) => {
    if (status !== 403) return false;
    const msg = String(errJson.error?.message || '').toLowerCase();
    const reasons = (errJson.error?.errors || []).map((x) => String(x.reason || '').toLowerCase());
    return (
      reasons.some((r) => r.includes('accessnotconfigured')) ||
      msg.includes('has not been used in project') ||
      msg.includes('is disabled')
    );
  };

  const formatCalendarApiError = (
    status: number,
    errJson: { error?: { message?: string; errors?: Array<{ reason?: string }> } },
    fallback: string
  ) => {
    if (isApiNotEnabledError(status, errJson)) {
      const projectId = String(calendarAuth.app.options.projectId || 'infranics-200706-282501');
      return `Google Calendar API가 프로젝트(${projectId})에서 활성화되지 않았어요. Google Cloud Console → API 및 서비스 → 라이브러리에서 "Google Calendar API"를 사용 설정해 주세요.`;
    }
    return errJson.error?.message || `${fallback} (HTTP ${status})`;
  };

  const isScopeOrAuthError = (status: number, errJson: { error?: { message?: string; errors?: Array<{ reason?: string }> } }) => {
    if (status === 401) return true;
    if (status !== 403) return false;
    if (isApiNotEnabledError(status, errJson)) return false;
    const msg = String(errJson.error?.message || '').toLowerCase();
    const reasons = (errJson.error?.errors || []).map((x) => String(x.reason || '').toLowerCase());
    return (
      msg.includes('insufficient') ||
      msg.includes('scope') ||
      reasons.some((r) => r.includes('insufficient') || r.includes('auth'))
    );
  };

  if (p === '/api/calendar/events' && method === 'GET') {
    const diaryEmail = getUserEmail(user);
    const calEmail = getUserEmail(calendarAuth.currentUser);
    if (diaryEmail && calEmail && diaryEmail.toLowerCase() !== calEmail.toLowerCase()) {
      cachedAccessToken = null;
      if (calendarAuth !== auth) {
        await signOut(calendarAuth).catch(() => {});
      }
      return json({
        needsAuth: true,
        diaryEmail,
        events: [],
        error: `신부의 일기 계정(${diaryEmail})과 동일한 계정으로 Google Calendar를 연결해 주세요.`,
      });
    }
    if (!cachedAccessToken) {
      return json({ needsAuth: true, diaryEmail, events: [] });
    }
    const now = new Date();
    const defaultStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const defaultEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
    const timeMin = url.searchParams.get('timeMin') || defaultStart;
    const timeMax = url.searchParams.get('timeMax') || defaultEnd;
    const qs = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '150',
      timeMin,
      timeMax,
    });
    const res = await origFetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${qs.toString()}`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${cachedAccessToken}` },
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
      if (isScopeOrAuthError(res.status, errData)) {
        cachedAccessToken = null;
        return json({
          needsAuth: true,
          events: [],
          error: 'Google Calendar 접근 권한이 필요하거나 만료되었어요. 다시 연결해 주세요.',
        });
      }
      return json(
        { error: formatCalendarApiError(res.status, errData, 'Google 일정을 불러오지 못했어요.') },
        res.status
      );
    }
    const addDaysIso = (isoDate: string, days: number) => {
      const [y, m, d] = isoDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + days));
      return dt.toISOString().slice(0, 10);
    };
    const toLocalDate = (iso: string) => {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso.slice(0, 10);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const toLocalTime = (iso: string) => {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return '09:00';
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const data = (await res.json()) as { items?: Array<Record<string, unknown>> };
    const items = Array.isArray(data.items) ? data.items : [];
    const events = items
      .filter((ev) => ev.status !== 'cancelled')
      .map((ev) => {
        const startObj = (ev.start && typeof ev.start === 'object' ? ev.start : {}) as {
          date?: string;
          dateTime?: string;
        };
        const endObj = (ev.end && typeof ev.end === 'object' ? ev.end : {}) as {
          date?: string;
          dateTime?: string;
        };
        const allDay = Boolean(startObj.date && !startObj.dateTime);
        const startRaw = startObj.dateTime || startObj.date || '';
        const endRaw = endObj.dateTime || endObj.date || '';
        const date = allDay ? startRaw.slice(0, 10) : toLocalDate(startRaw);
        const endDate = allDay
          ? (() => {
              const ed = endRaw.slice(0, 10);
              return ed > date ? addDaysIso(ed, -1) : date;
            })()
          : toLocalDate(endRaw || startRaw);
        return {
          id: String(ev.id || ''),
          summary: String(ev.summary || '(제목 없음)'),
          description: String(ev.description || ''),
          location: String(ev.location || ''),
          start: startRaw,
          end: endRaw,
          allDay,
          date,
          endDate,
          startTime: allDay ? '' : toLocalTime(startRaw),
          endTime: allDay ? '' : toLocalTime(endRaw || startRaw),
        };
      });
    return json({ needsAuth: false, calendarEmail: calEmail || diaryEmail, diaryEmail, events });
  }

  const buildCalendarPayload = (raw: Record<string, unknown>) => {
    const summary = String(raw.summary || '').trim().slice(0, 200) || '(제목 없음)';
    const description = String(raw.description || '').slice(0, 4000);
    const location = String(raw.location || '').slice(0, 500);
    const allDay = Boolean(raw.allDay);
    const date = sanitizeDate(raw.date) || new Date().toISOString().slice(0, 10);
    const endDateRaw = sanitizeDate(raw.endDate);
    const endDate = endDateRaw && endDateRaw >= date ? endDateRaw : date;
    const addDaysIso = (isoDate: string, days: number) => {
      const [y, m, d] = isoDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + days));
      return dt.toISOString().slice(0, 10);
    };
    const base: Record<string, unknown> = { summary };
    if (description) base.description = description;
    if (location) base.location = location;
    if (allDay) {
      return {
        ...base,
        start: { date },
        end: { date: addDaysIso(endDate, 1) },
      };
    }
    const startTime = /^\d{2}:\d{2}$/.test(String(raw.startTime || '')) ? String(raw.startTime) : '09:00';
    const endTime = /^\d{2}:\d{2}$/.test(String(raw.endTime || '')) ? String(raw.endTime) : '10:00';
    const startDt = new Date(`${date}T${startTime}:00`);
    let endDt = new Date(`${endDate}T${endTime}:00`);
    if (isNaN(endDt.getTime()) || endDt.getTime() <= startDt.getTime()) {
      endDt = new Date(startDt.getTime() + 60 * 60 * 1000);
    }
    return {
      ...base,
      start: { dateTime: startDt.toISOString() },
      end: { dateTime: endDt.toISOString() },
    };
  };

  if (p === '/api/calendar/events' && method === 'POST') {
    if (!cachedAccessToken) {
      return json({ needsAuth: true, error: 'Google Calendar 연결이 필요해요.' });
    }
    const body = JSON.parse(String(opts.body || '{}')) as Record<string, unknown>;
    const payload = buildCalendarPayload(body);
    const res = await origFetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cachedAccessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
      if (isScopeOrAuthError(res.status, errData)) {
        cachedAccessToken = null;
        return json({
          needsAuth: true,
          error: 'Google Calendar 편집 권한이 필요하거나 만료되었어요. 다시 연결해 주세요.',
        });
      }
      return json({ error: formatCalendarApiError(res.status, errData, '일정을 추가하지 못했어요.') }, res.status);
    }
    const created = await res.json().catch(() => ({}));
    return json({ ok: true, event: created }, 201);
  }

  const calEvMatch = p.match(/^\/api\/calendar\/events\/([^/]+)$/);
  if (calEvMatch && (method === 'PATCH' || method === 'PUT')) {
    if (!cachedAccessToken) {
      return json({ needsAuth: true, error: 'Google Calendar 연결이 필요해요.' });
    }
    const eventId = decodeURIComponent(calEvMatch[1]);
    const body = JSON.parse(String(opts.body || '{}')) as Record<string, unknown>;
    const payload = buildCalendarPayload(body);
    const res = await origFetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${cachedAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
      if (isScopeOrAuthError(res.status, errData)) {
        cachedAccessToken = null;
        return json({
          needsAuth: true,
          error: 'Google Calendar 편집 권한이 필요하거나 만료되었어요. 다시 연결해 주세요.',
        });
      }
      return json({ error: formatCalendarApiError(res.status, errData, '일정을 수정하지 못했어요.') }, res.status);
    }
    const updated = await res.json().catch(() => ({}));
    return json({ ok: true, event: updated });
  }

  if (calEvMatch && method === 'DELETE') {
    if (!cachedAccessToken) {
      return json({ needsAuth: true, error: 'Google Calendar 연결이 필요해요.' });
    }
    const eventId = decodeURIComponent(calEvMatch[1]);
    const res = await origFetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${cachedAccessToken}` },
      }
    );
    if (!res.ok && res.status !== 204 && res.status !== 410) {
      const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
      if (isScopeOrAuthError(res.status, errData)) {
        cachedAccessToken = null;
        return json({
          needsAuth: true,
          error: 'Google Calendar 편집 권한이 필요하거나 만료되었어요. 다시 연결해 주세요.',
        });
      }
      return json({ error: formatCalendarApiError(res.status, errData, '일정을 삭제하지 못했어요.') }, res.status);
    }
    return json({ ok: true });
  }

  if (p === '/api/bookmarks' && method === 'GET') {
    const bookmarks = await loadBookmarks(user.uid);
    return json({ bookmarks });
  }

  if (p === '/api/bookmarks' && method === 'POST') {
    const body = JSON.parse(String(opts.body || '{}')) as { title?: string; url?: string };
    const cleanUrl = sanitizeBookmarkUrl(body.url);
    if (!cleanUrl) {
      return json({ error: '올바른 링크 주소(http:// 또는 https://)를 입력해 주세요.' }, 400);
    }
    const current = await loadBookmarks(user.uid);
    if (current.length >= 100) {
      return json({ error: '북마크는 최대 100개까지 저장할 수 있어요.' }, 400);
    }
    let fallbackTitle = cleanUrl;
    try {
      fallbackTitle = new URL(cleanUrl).hostname;
    } catch {
      // keep cleanUrl
    }
    const bookmark: BookmarkItem = {
      id: crypto.randomUUID(),
      title: String(body.title || '').trim().slice(0, 100) || fallbackTitle.slice(0, 100),
      url: cleanUrl,
      created: Date.now(),
    };
    const next = await saveBookmarks(user.uid, [bookmark, ...current]);
    return json({ ok: true, bookmark, bookmarks: next }, 201);
  }

  if (p === '/api/bookmarks/reorder' && method === 'PUT') {
    const body = JSON.parse(String(opts.body || '{}')) as { ids?: unknown };
    if (!Array.isArray(body.ids)) {
      return json({ error: '순서 정보가 올바르지 않아요.' }, 400);
    }
    const current = await loadBookmarks(user.uid);
    const byId = new Map(current.map((b) => [b.id, b]));
    const seen = new Set<string>();
    const nextList: BookmarkItem[] = [];
    for (const rawId of body.ids) {
      const id = String(rawId || '');
      const item = byId.get(id);
      if (item && !seen.has(id)) {
        seen.add(id);
        nextList.push(item);
      }
    }
    for (const item of current) {
      if (!seen.has(item.id)) nextList.push(item);
    }
    const saved = await saveBookmarks(user.uid, nextList);
    return json({ ok: true, bookmarks: saved });
  }

  const bmMatch = p.match(/^\/api\/bookmarks\/([0-9a-zA-Z_-]{1,128})$/);
  if (bmMatch && method === 'PUT') {
    const bmId = bmMatch[1];
    const body = JSON.parse(String(opts.body || '{}')) as { title?: string; url?: string };
    const cleanUrl = sanitizeBookmarkUrl(body.url);
    if (!cleanUrl) {
      return json({ error: '올바른 링크 주소(http:// 또는 https://)를 입력해 주세요.' }, 400);
    }
    const current = await loadBookmarks(user.uid);
    const idx = current.findIndex((b) => b.id === bmId);
    if (idx === -1) return json({ error: '북마크를 찾을 수 없어요.' }, 404);
    let fallbackTitle = cleanUrl;
    try {
      fallbackTitle = new URL(cleanUrl).hostname;
    } catch {
      // keep cleanUrl
    }
    const updated: BookmarkItem = {
      ...current[idx],
      title: String(body.title || '').trim().slice(0, 100) || fallbackTitle.slice(0, 100),
      url: cleanUrl,
    };
    const nextList = [...current];
    nextList[idx] = updated;
    const saved = await saveBookmarks(user.uid, nextList);
    return json({ ok: true, bookmark: updated, bookmarks: saved });
  }

  if (bmMatch && method === 'DELETE') {
    const bmId = bmMatch[1];
    const current = await loadBookmarks(user.uid);
    const nextList = current.filter((b) => b.id !== bmId);
    const saved = await saveBookmarks(user.uid, nextList);
    return json({ ok: true, bookmarks: saved });
  }

  if (p === '/api/entries' && method === 'GET') {
    const path = `users/${user.uid}/entries`;
    try {
      const q = query(collection(db, 'users', user.uid, 'entries'), where('uid', '==', user.uid));
      const snap = await getDocs(q);
      const bmDoc = snap.docs.find((d) => d.id === BOOKMARKS_DOC_ID);
      if (bmDoc) {
        bookmarksDocExists = true;
        cachedBookmarks = sanitizeBookmarks(bmDoc.data()?.blocks);
      } else {
        bookmarksDocExists = false;
        cachedBookmarks = [];
      }
      const list: DiaryEntryRecord[] = snap.docs
        .filter((d) => d.id !== BOOKMARKS_DOC_ID)
        .map((d) => {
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
    if (ensuredMetaUid !== user.uid) {
      await ensureUserMeta(user.uid);
    }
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
    if (entryId === BOOKMARKS_DOC_ID) return json({ error: '잘못된 일기 요청이에요.' }, 400);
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
    if (entryId === BOOKMARKS_DOC_ID) return json({ error: '잘못된 일기 요청이에요.' }, 400);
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
    if (entryId === BOOKMARKS_DOC_ID) return json({ error: '잘못된 일기 요청이에요.' }, 400);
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
    if (entryId === BOOKMARKS_DOC_ID) return json({ error: '잘못된 일기 요청이에요.' }, 400);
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
  onAuthStateChanged(auth, (user) => {
    authInitialized = true;
    if (!user) {
      cachedAccessToken = null;
      cachedEntries = null;
      cachedBookmarks = null;
      bookmarksDocExists = false;
      ensuredMetaUid = null;
      return;
    }
    if (ensuredMetaUid && ensuredMetaUid !== user.uid) {
      ensuredMetaUid = null;
      cachedEntries = null;
      cachedBookmarks = null;
      bookmarksDocExists = false;
    }
    if (calendarAuth !== auth && calendarAuth.currentUser) {
      const diaryEmail = getUserEmail(user);
      const calEmail = getUserEmail(calendarAuth.currentUser);
      if (diaryEmail && calEmail && diaryEmail.toLowerCase() !== calEmail.toLowerCase()) {
        cachedAccessToken = null;
        void signOut(calendarAuth).catch(() => {});
      }
    }
  });
  if (calendarAuth !== auth) {
    onAuthStateChanged(calendarAuth, (user) => {
      if (!user) cachedAccessToken = null;
    });
  }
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
