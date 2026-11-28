// 정적(읽기 전용) 배포용: 서버 없이 /api/* 요청을 브라우저 안에서 처리해요.
// 일기 데이터는 data.enc(암호화)에 들어 있고, 비밀번호로 이 브라우저 안에서만 풀려요.
(() => {
  const origFetch = window.fetch.bind(window);
  const ALLOWED = 'urimday@gmail.com';
  let DB = null;
  let ACTIVE_PW = null;
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

  const memStorage = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
    del(k) { try { sessionStorage.removeItem(k); } catch {} },
  };

  function openVaultDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('no indexedDB'));
      const req = indexedDB.open('dailywalk_vault', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('vault')) req.result.createObjectStore('vault');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadLocalVault() {
    try {
      const idb = await openVaultDb();
      return await new Promise((resolve, reject) => {
        const tx = idb.transaction('vault', 'readonly');
        const req = tx.objectStore('vault').get('data');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch { return null; }
  }

  async function saveLocalVault(bytes) {
    try {
      const idb = await openVaultDb();
      await new Promise((resolve, reject) => {
        const tx = idb.transaction('vault', 'readwrite');
        tx.objectStore('vault').put(bytes, 'data');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }

  async function decryptBuffer(buf, password) {
    const salt = buf.slice(0, 16), iv = buf.slice(16, 28), ct = buf.slice(28);
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    const text = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    return JSON.parse(text);
  }

  async function persistLocalDb() {
    if (!DB || !ACTIVE_PW || !window.crypto?.subtle || !window.CompressionStream) return;
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(ACTIVE_PW), 'PBKDF2', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const gz = new Uint8Array(await new Response(new Blob([JSON.stringify(DB)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, gz));
      const out = new Uint8Array(16 + 12 + ct.byteLength);
      out.set(salt, 0); out.set(iv, 16); out.set(ct, 28);
      await saveLocalVault(out);
    } catch {}
  }

  async function unlock(password) {
    if (!window.crypto?.subtle) {
      throw new Error('브라우저의 WebCrypto(HTTPS) 기능을 사용할 수 없어요.');
    }
    const res = await origFetch('/data.enc', { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(`일기 데이터(data.enc)를 불러오지 못했어요. (HTTP ${res.status})`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength <= 28) {
      throw new Error('일기 데이터(data.enc) 형식이 올바르지 않아요.');
    }
    let parsed;
    try {
      parsed = await decryptBuffer(buf, password);
    } catch (e) {
      if (e?.name === 'OperationError') {
        const err = new Error('비밀번호가 맞지 않아요.');
        err.code = 'WRONG_PASSWORD';
        throw err;
      }
      throw e;
    }
    const localBytes = await loadLocalVault();
    if (localBytes && localBytes.byteLength > 28) {
      try {
        parsed = await decryptBuffer(new Uint8Array(localBytes), password);
      } catch {}
    }
    DB = parsed;
    if (!DB.entries) DB.entries = [];
    if (!DB.pages) DB.pages = {};
    ACTIVE_PW = password;
  }

  async function handleApi(input, opts = {}) {
    const u = typeof input === 'string' ? input : input.url;
    if (!u.startsWith('/api/')) return origFetch(input, opts);
    const url = new URL(u, location.href), method = (opts.method || 'GET').toUpperCase(), p = url.pathname;
    if (p === '/api/auth' && method === 'GET') {
      const savedPw = memStorage.get('pw');
      if (!DB && savedPw) { try { await unlock(savedPw); } catch { memStorage.del('pw'); } }
      return json({ setup: true, authed: !!DB, google: null, allowed: ALLOWED });
    }
    if (p === '/api/auth/login' && method === 'POST') {
      const pw = String(JSON.parse(opts.body || '{}').password || '');
      try { await unlock(pw); memStorage.set('pw', pw); return json({ ok: true }); }
      catch (err) {
        console.error('[DailyWalkWeb unlock error]', err);
        const msg = err?.code === 'WRONG_PASSWORD' ? err.message : (err?.message || '일기장을 여는 중 오류가 발생했어요.');
        return json({ error: msg }, err?.code === 'WRONG_PASSWORD' ? 401 : 500);
      }
    }
    if (p === '/api/auth/logout') { DB = null; ACTIVE_PW = null; memStorage.del('pw'); return json({ ok: true }); }
    if (!DB) return json({ error: '로그인이 필요해요.' }, 401);

    if (p === '/api/entries' && method === 'GET') {
      return json(Array.isArray(DB) ? DB : (DB.entries ?? []));
    }
    if (p === '/api/entries' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      const id = (crypto.randomUUID ? crypto.randomUUID() : ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
      const date = String(body.date || '').slice(0, 10);
      const entry = {
        id,
        date,
        title: String(body.title || ''),
        label: '',
        year: date ? +date.slice(0, 4) : new Date().getFullYear(),
        created: Date.now(),
      };
      DB.entries.unshift(entry);
      DB.pages[id.replace(/-/g, '')] = Array.isArray(body.blocks) ? body.blocks : [];
      await persistLocalDb();
      return json(entry, 201);
    }

    const mm = p.match(/^\/api\/entries\/([0-9a-f-]{32,36})\/meta$/i);
    if (mm && method === 'PUT') {
      const id = mm[1];
      const cleanId = id.replace(/-/g, '');
      const body = JSON.parse(opts.body || '{}');
      const entry = DB.entries.find(e => e.id === id || e.id.replace(/-/g, '') === cleanId);
      if (!entry) return json({ error: '일기를 찾을 수 없어요.' }, 404);
      if (body.title !== undefined) entry.title = String(body.title);
      if (body.date !== undefined) {
        entry.date = String(body.date).slice(0, 10);
        entry.year = entry.date ? +entry.date.slice(0, 4) : entry.year;
      }
      await persistLocalDb();
      return json({ ok: true });
    }

    const m = p.match(/^\/api\/entries\/([0-9a-f-]{32,36})$/i);
    if (m && method === 'GET') {
      return json({ blocks: DB.pages?.[m[1].replace(/-/g, '')] || [], edited: false });
    }
    if (m && method === 'PUT') {
      const body = JSON.parse(opts.body || '{}');
      DB.pages[m[1].replace(/-/g, '')] = Array.isArray(body.blocks) ? body.blocks : [];
      await persistLocalDb();
      return json({ ok: true });
    }
    if (m && method === 'DELETE') {
      const id = m[1];
      const cleanId = id.replace(/-/g, '');
      DB.entries = DB.entries.filter(e => e.id !== id && e.id.replace(/-/g, '') !== cleanId);
      delete DB.pages[cleanId];
      await persistLocalDb();
      return json({ ok: true });
    }

    return json({ error: '지원하지 않는 요청이에요.' }, 404);
  }

  window.__staticApi = handleApi;
  try { window.fetch = handleApi; } catch {}
})();
