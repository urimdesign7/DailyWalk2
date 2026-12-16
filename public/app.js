const $app = document.getElementById('app');
const $search = document.getElementById('search');
let entries = [];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const friendlyErr = (e, fallback = '오류가 발생했어요.') => {
  let msg = e?.message || fallback;
  try {
    const parsed = JSON.parse(msg);
    if (parsed && parsed.error) msg = parsed.error;
  } catch {}
  return msg;
};
let recoveredCompose = null;
function captureComposerDraft() {
  if (!composing) return;
  const cDate = document.getElementById('cDate');
  const cTitle = document.getElementById('cTitle');
  const cLabel = document.getElementById('cLabel');
  const cNote = document.getElementById('cNote');
  if (!cDate && !cTitle && !blocks.length) return;
  recoveredCompose = {
    editId,
    date: cDate ? cDate.value : todayStr(),
    title: cTitle ? cTitle.value : '',
    label: cLabel ? cLabel.value : '',
    note: cNote ? cNote.value : '',
    blocks: JSON.parse(JSON.stringify(blocks && blocks.length ? blocks : [mk()])),
    recovered: true,
  };
}
const api = async (url, opts) => {
  const r = window.__staticApi ? await window.__staticApi(url, opts) : await fetch(url, opts);
  const txt = await r.text();
  let j = {};
  if (txt) {
    try { j = JSON.parse(txt); }
    catch { throw new Error(`응답을 읽지 못했어요 (HTTP ${r.status})`); }
  }
  if (r.status === 401 && !url.startsWith('/api/auth')) {
    captureComposerDraft();
    showLogin(true, j.error || '로그인 세션이 만료되었어요. 다시 로그인해 주세요.');
    throw new Error(j.error || '로그인이 필요해요.');
  }
  if (!r.ok) throw new Error(j.error || `오류가 발생했어요 (HTTP ${r.status})`);
  return j;
};
/* ---------- 로그인 ---------- */
async function showLogin(setupKnown, notice) {
  closeCalendarModal();
  closeTorahModal();
  closeFinanceModal();
  closeBookmarkModal();
  document.body.classList.add('locked');
  entries = []; bookmarksCache = []; bookmarksLoaded = false; composing = false; editId = null;
  let st = { setup: true, firebaseGoogle: true };
  try { st = await api('/api/auth'); } catch (e) { st = { setup: true, firebaseGoogle: true, error: e?.message || '' }; }
  const loginNotice = [
    notice || st.error || '',
    recoveredCompose ? '작성 중이던 일기는 로그인 후 그대로 복원돼요.' : '',
  ].filter(Boolean).join(' ');
  if (st.firebaseGoogle && !st.needsEncImport) {
    $app.innerHTML = `<div class="cover">
      <div class="cover-ribbon"></div><div class="cover-emblem">🕯️</div>
      <h1>신부의 일기</h1>
      <p class="cover-sub">Google 계정으로 로그인하면 클라우드 일기장이 열려요</p>
      <button class="cover-btn" id="googleSignInBtn" type="button">Google 계정으로 로그인</button>
      <div class="cover-err" id="loginErr">${esc(loginNotice)}</div>
    </div>`;
    const gBtn = document.getElementById('googleSignInBtn');
    const errEl = document.getElementById('loginErr');
    gBtn.onclick = async () => {
      gBtn.disabled = true;
      gBtn.textContent = '로그인 중…';
      errEl.textContent = '';
      try {
        const res = await api('/api/auth/firebase-google', { method: 'POST' });
        if (res.needsEncImport) return showLogin();
        document.body.classList.remove('locked');
        if (location.hash === '#/list') route(); else location.hash = '#/list';
      } catch (err) {
        gBtn.disabled = false;
        gBtn.textContent = 'Google 계정으로 로그인';
        let msg = err.message || '로그인에 실패했어요.';
        try { const p = JSON.parse(msg); if (p && p.error) msg = p.error; } catch {}
        errEl.textContent = msg;
      }
    };
    return;
  }
  if (st.firebaseGoogle && st.needsEncImport) {
    $app.innerHTML = `<form class="cover" id="loginForm" autocomplete="on">
      <div class="cover-ribbon"></div>
      <div class="cover-emblem">🕯️</div>
      <h1>신부의 일기</h1>
      <p class="cover-sub">클라우드 DB가 연결되었어요 (${esc(st.email)})<br>기존 일기 비밀번호를 입력하면 Firestore로 가져와요</p>
      <input id="uid" type="hidden" value="${esc(st.email || '')}">
      <input id="pw" type="password" placeholder="기존 일기 비밀번호" autocomplete="current-password" autofocus>
      <button class="cover-btn" type="submit">기존 일기 불러오고 열기</button>
      <button class="cover-btn secondary" id="skipImportBtn" type="button">새 빈 일기장으로 시작하기</button>
      <div class="cover-err" id="loginErr"></div>
    </form>`;
    const f = document.getElementById('loginForm'), pw = document.getElementById('pw'), btn = f.querySelector('button[type="submit"]'), skipBtn = document.getElementById('skipImportBtn'), errEl = document.getElementById('loginErr');
    pw.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const origText = btn.textContent;
      btn.disabled = true;
      skipBtn.disabled = true;
      btn.textContent = '클라우드로 가져오는 중…';
      errEl.textContent = '';
      try {
        await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: document.getElementById('uid').value, password: pw.value }) });
        document.body.classList.remove('locked');
        if (location.hash === '#/list') route(); else location.hash = '#/list';
      } catch (err) {
        btn.disabled = false;
        skipBtn.disabled = false;
        btn.textContent = origText;
        errEl.textContent = err.message;
        pw.select();
      }
    };
    skipBtn.onclick = async () => {
      skipBtn.disabled = true;
      btn.disabled = true;
      errEl.textContent = '';
      try {
        await api('/api/auth/skip-import', { method: 'POST' });
        document.body.classList.remove('locked');
        if (location.hash === '#/list') route(); else location.hash = '#/list';
      } catch (err) {
        skipBtn.disabled = false;
        btn.disabled = false;
        errEl.textContent = err.message;
      }
    };
    return;
  }
  if (st.google) return showGoogleLogin(st);
  $app.innerHTML = `<form class="cover" id="loginForm" autocomplete="on">
    <div class="cover-ribbon"></div>
    <div class="cover-emblem">🕯️</div>
    <h1>신부의 일기</h1>
    <p class="cover-sub">${st.setup ? '비밀번호를 입력하면 일기장이 열려요' : '처음이에요. 앞으로 사용할 비밀번호를 정해 주세요'}</p>
    <input id="uid" type="text" value="${esc(st.allowed || '')}" placeholder="아이디 (이메일)" autocomplete="username" spellcheck="false">
    <input id="pw" type="password" placeholder="${st.setup ? '비밀번호' : '새 비밀번호 (4자 이상)'}" autocomplete="${st.setup ? 'current-password' : 'new-password'}" autofocus>
    <button class="cover-btn" type="submit">${st.setup ? '일기장 열기' : '비밀번호 정하고 열기'}</button>
    <div class="cover-err" id="loginErr"></div>
  </form>`;
  const f = document.getElementById('loginForm'), pw = document.getElementById('pw'), btn = f.querySelector('button[type="submit"]'), errEl = document.getElementById('loginErr');
  pw.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '일기장 여는 중…';
    errEl.textContent = '';
    try {
      await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: document.getElementById('uid').value, password: pw.value }) });
      document.body.classList.remove('locked');
      if (location.hash === '#/list') route(); else location.hash = '#/list'; // 로그인 후 펼침 화면
    } catch (err) {
      btn.disabled = false;
      btn.textContent = origText;
      errEl.textContent = err.message;
      pw.select();
    }
  };
}
function showGoogleLogin(st) {
  $app.innerHTML = `<div class="cover">
    <div class="cover-ribbon"></div><div class="cover-emblem">🕯️</div>
    <h1>신부의 일기</h1>
    <p class="cover-sub">Google 계정으로 로그인하면 일기장이 열려요<br><b>${esc(st.allowed)}</b></p>
    <div id="gbtn" class="gbtn"></div>
    <div class="cover-err" id="loginErr"></div></div>`;
  const init = () => {
    google.accounts.id.initialize({
      client_id: st.google, login_hint: st.allowed, auto_select: false,
      callback: async (resp) => {
        try {
          await api('/api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: resp.credential }) });
          document.body.classList.remove('locked');
          if (location.hash === '#/list') route(); else location.hash = '#/list';
        } catch (err) { document.getElementById('loginErr').textContent = err.message; }
      },
    });
    google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with', locale: 'ko', width: 280 });
  };
  if (window.google?.accounts?.id) return init();
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = init;
  s.onerror = () => { document.getElementById('loginErr').textContent = '구글 로그인 스크립트를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'; };
  document.head.appendChild(s);
}
async function logout() {
  recoveredCompose = null;
  try { window.google?.accounts?.id?.disableAutoSelect(); } catch {}
  await (window.__staticApi ? window.__staticApi('/api/auth/logout', { method: 'POST' }) : fetch('/api/auth/logout', { method: 'POST' }));
  location.hash = '#/'; showLogin();
}
const fmtDate = (d) => { const x = new Date(d); return isNaN(x) ? '' : x.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }); };
const showErr = (e) => {
  $app.innerHTML = `<div class="msg err">${esc(friendlyErr(e))}</div>`;
};

/* ---------- 목록 ---------- */
async function loadList(refresh) {
  $app.innerHTML = '<div class="msg">일기를 불러오는 중…</div>';
  try { entries = await api('/api/entries' + (refresh ? '?refresh=1' : '')); } catch (e) { return showErr(e); }
  if (recoveredCompose) {
    composing = true;
    editId = recoveredCompose.editId || null;
    composeDraft = recoveredCompose;
    recoveredCompose = null;
  }
  renderList();
}
let spreadId = null; // 왼쪽 쪽에 펼쳐진 일기
let PAGE_SIZE = (() => { try { return +localStorage.getItem("pageSize") || 50; } catch { return 50; } })();
let listPage = 0, lastQ = '';
function pagerHtml(pages) {
  if (pages < 2) return '';
  // 1 … 현재 주변 … 마지막
  const nums = [...new Set([0, listPage - 1, listPage, listPage + 1, pages - 1].filter(n => n >= 0 && n < pages))].sort((a, b) => a - b);
  let h = `<div class="lp"><button data-p="${listPage - 1}" ${listPage ? '' : 'disabled'}>◀</button>`, prev = -1;
  for (const n of nums) {
    if (n - prev > 1) h += '<span class="gap">…</span>';
    h += `<button data-p="${n}" class="${n === listPage ? 'on' : ''}">${n + 1}</button>`; prev = n;
  }
  return h + `<button data-p="${listPage + 1}" ${listPage < pages - 1 ? '' : 'disabled'}>▶</button></div>`;
}
// 검색: 제목·이름 + 날짜. 날짜는 "2026", "2026-11", "2026.11", "2026년 11월", "11월", "11월 28일", "11-28", "28일" 모두 가능
function searchMatcher(q) {
  if (!q) return () => true;
  const nq = q.replace(/\s+/g, '').replace(/[./]/g, '-');            // 공백 제거, 2026.11 → 2026-11
  const re = new RegExp((/^\d/.test(nq) ? '(?<!\\d)' : '') + nq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); // 1월이 11월에 걸리지 않게
  return (e) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(e.date || '');
    const dates = m ? `${m[1]}-${m[2]}-${m[3]} ${m[1]}년${+m[2]}월${+m[3]}일 ${m[1]}년${m[2]}월${m[3]}일 ${+m[2]}월 ${m[2]}월` : '';
    return re.test(dates.replace(/ /g, '|')) || re.test(((e.title || '') + (e.label || '')).toLowerCase().replace(/\s+/g, ''));
  };
}
function renderList(keepPage) {
  const q = $search.value.trim().toLowerCase();
  const list = entries.filter(searchMatcher(q));
  if (!list.length) {
    if (composing) {
      $app.innerHTML = '<div class="spread"><aside class="leftpage" id="leftpage"></aside><section class="rightpage"><div class="msg">아직 작성된 일기가 없어요.</div></section></div>';
      fillLeftPage();
      return;
    }
    $app.innerHTML = '<div class="msg">일기가 없어요.</div>';
    return;
  }
  if (q !== lastQ) { lastQ = q; listPage = 0; }
  const pages = Math.ceil(list.length / PAGE_SIZE);
  if (keepPage === 'current') { const i = list.findIndex(e => e.id === curId); if (i >= 0) listPage = Math.floor(i / PAGE_SIZE); }
  listPage = Math.min(Math.max(listPage, 0), pages - 1);
  const slice = list.slice(listPage * PAGE_SIZE, (listPage + 1) * PAGE_SIZE);
  const sizeSel = `<select id="psize" title="한 번에 볼 개수">${[10, 20, 30, 50, 100].map(n => `<option value="${n}"${n === PAGE_SIZE ? ' selected' : ''}>${n}개씩</option>`).join('')}</select>`;
  let html = `<div class="lhead"><span class="date">총 ${list.length}편 · ${listPage * PAGE_SIZE + 1}–${listPage * PAGE_SIZE + slice.length}번째</span>${sizeSel}</div>` + pagerHtml(pages), month = '';
  for (const e of slice) {
    const d = new Date(e.date);
    const m = isNaN(d) ? '날짜 없음' : `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
    if (m !== month) { month = m; html += `<div class="month">${m}</div>`; }
    html += `<div class="entry${e.id === (spreadId || entries[0].id) ? ' sel' : ''}" data-id="${e.id}" role="button" tabindex="0">
      <div class="day"><b>${isNaN(d) ? '-' : d.getDate()}</b><span>${isNaN(d) ? '' : '일월화수목금토'[d.getDay()]}</span></div>
      <div class="emain"><div class="trow"><div class="t ${e.title ? '' : 'empty'}">${esc(e.title || '(제목 없음)')}</div><span class="acts"><button data-act="edit" title="수정">수정</button><button data-act="del" title="삭제">삭제</button></span></div><div class="l">${esc(e.label)}</div></div></div>`;
  }
  $app.innerHTML = '<div class="spread"><aside class="leftpage" id="leftpage"><div class="msg">최근 일기를 펼치는 중…</div></aside><section class="rightpage">' + html + pagerHtml(pages) + '</section></div>';
  fillLeftPage();
  // 목록에서 일기를 고르면 이동하지 않고 왼쪽에 펼쳐 보여준다
  $app.querySelectorAll('.rightpage .entry').forEach(a => a.onclick = async (ev) => {
    ev.preventDefault();
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (act === 'edit') return startEdit(a.dataset.id);
    if (act === 'del') return deleteEntry(a.dataset.id);
    flushSave(); // 편집 중이던 일기를 먼저 저장
    composing = false; editId = null;
    spreadId = a.dataset.id;
    $app.querySelectorAll('.entry.sel').forEach(x => x.classList.remove('sel'));
    a.classList.add('sel');
    fillLeftPage(true);
  });
  document.getElementById('psize').onchange = (ev) => { PAGE_SIZE = +ev.target.value; try { localStorage.setItem('pageSize', PAGE_SIZE); } catch {} listPage = 0; renderList(); };
  $app.querySelectorAll('.lp button').forEach(b => b.onclick = () => { listPage = +b.dataset.p; renderList(); window.scrollTo(0, 0); });
}

function validHexColor(c) {
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim()) ? c.trim().toLowerCase() : '';
}
function cloneSpan(s, textOverride) {
  const o = { text: textOverride !== undefined ? textOverride : String(s?.text || '') };
  const color = validHexColor(s?.color);
  if (color) o.color = color;
  if (s?.bold) o.bold = true;
  if (s?.strike) o.strike = true;
  return o;
}
function normalizeSpans(list) {
  const out = [];
  for (const raw of (list || [])) {
    const s = cloneSpan(raw);
    if (!s.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.color === s.color && !!prev.bold === !!s.bold && !!prev.strike === !!s.strike) prev.text += s.text;
    else out.push(s);
  }
  return out;
}
function getBlockSpans(b) {
  if (Array.isArray(b?.spans) && b.spans.length) return normalizeSpans(b.spans);
  const text = String(b?.text || '');
  if (!text) return [];
  return [cloneSpan({ text, color: b?.color, bold: b?.bold, strike: b?.strike })];
}
function setBlockSpans(b, spans) {
  const norm = normalizeSpans(spans);
  b.text = norm.map(s => s.text).join('');
  if (!norm.length) {
    delete b.spans;
    return;
  }
  if (norm.length === 1) {
    if (norm[0].color) b.color = norm[0].color; else delete b.color;
    if (norm[0].bold) b.bold = true; else delete b.bold;
    if (norm[0].strike) b.strike = true; else delete b.strike;
    delete b.spans;
    return;
  }
  delete b.color;
  delete b.bold;
  delete b.strike;
  b.spans = norm;
}
function applySpanFormatRange(b, start, end, updater) {
  const spans = getBlockSpans(b);
  if (!spans.length || start >= end) return;
  const out = [];
  let pos = 0;
  for (const sp of spans) {
    const len = sp.text.length;
    const spStart = pos;
    const spEnd = pos + len;
    pos = spEnd;
    if (spEnd <= start || spStart >= end) {
      out.push(cloneSpan(sp));
      continue;
    }
    if (spStart < start) out.push(cloneSpan(sp, sp.text.slice(0, start - spStart)));
    const midFrom = Math.max(0, start - spStart);
    const midTo = Math.min(len, end - spStart);
    if (midTo > midFrom) {
      const mid = cloneSpan(sp, sp.text.slice(midFrom, midTo));
      updater(mid);
      out.push(mid);
    }
    if (spEnd > end) out.push(cloneSpan(sp, sp.text.slice(end - spStart)));
  }
  setBlockSpans(b, out);
}
function applySpanColorRange(b, start, end, color) {
  const c = validHexColor(color) || undefined;
  applySpanFormatRange(b, start, end, (sp) => {
    if (c) sp.color = c; else delete sp.color;
  });
}
function toggleSpanFlagRange(b, start, end, key) {
  const spans = getBlockSpans(b);
  if (!spans.length || start >= end) return;
  let pos = 0, allSet = true, touched = false;
  for (const sp of spans) {
    const spEnd = pos + sp.text.length;
    if (spEnd > start && pos < end) {
      touched = true;
      if (!sp[key]) { allSet = false; break; }
    }
    pos = spEnd;
  }
  const nextVal = touched ? !allSet : true;
  applySpanFormatRange(b, start, end, (sp) => {
    if (nextVal) sp[key] = true; else delete sp[key];
  });
}
function trimBlockPrefix(b, count) {
  if (count <= 0) return;
  const spans = getBlockSpans(b);
  if (!spans.length) { b.text = (b.text || '').slice(count); return; }
  let rem = count;
  const out = [];
  for (const sp of spans) {
    if (rem <= 0) { out.push(cloneSpan(sp)); continue; }
    if (sp.text.length <= rem) { rem -= sp.text.length; continue; }
    out.push(cloneSpan(sp, sp.text.slice(rem)));
    rem = 0;
  }
  setBlockSpans(b, out);
}
function renderBlockTextHtml(b, emptyFallback) {
  const spans = getBlockSpans(b);
  if (!spans.length) return emptyFallback || '';
  return spans.map(s => {
    const t = esc(s.text);
    const styles = [];
    if (s.color) styles.push('color:' + esc(s.color));
    if (s.bold) styles.push('font-weight:700');
    if (s.strike) styles.push('text-decoration:line-through');
    return styles.length ? '<span style="' + styles.join(';') + '">' + t + '</span>' : t;
  }).join('');
}
// 읽기 전용으로 일기 본문 그리기
function staticBlocks(list) {
  let n = 0, h = '';
  for (const b of list) {
    n = b.type === 'ol' ? n + 1 : 0;
    const kids = b.children && b.children.length ? '<div class="skids">' + staticBlocks(b.children) + '</div>' : '';
    const th = renderBlockTextHtml(b);
    const bc = (b.bold ? ' bold' : '') + (b.strike ? ' strike' : '');
    if (b.type === 'toggle') h += '<details class="sb' + bc + '" open><summary>' + th + '</summary>' + kids + '</details>';
    else if (b.type === 'todo') h += '<div class="sb todo' + (b.checked ? ' done' : '') + bc + '"><span class="g">' + (b.checked ? '☑' : '☐') + '</span><span>' + th + '</span></div>' + kids;
    else if (b.type === 'ul') h += '<div class="sb' + bc + '"><span class="g">•</span><span>' + th + '</span></div>' + kids;
    else if (b.type === 'ol') h += '<div class="sb' + bc + '"><span class="g num">' + n + '.</span><span>' + th + '</span></div>' + kids;
    else if (/^h[123]$/.test(b.type)) h += '<div class="sb ' + b.type + bc + '"><span>' + th + '</span></div>' + kids;
    else h += '<div class="sb' + bc + '"><span>' + (th || '&nbsp;') + '</span></div>' + kids;
  }
  return h;
}
const TEXT_COLORS = [
  ['', '기본 색'],
  ['#a8423a', '버건디'],
  ['#c2591b', '주황'],
  ['#8a6d1b', '황토'],
  ['#2d6a4f', '초록'],
  ['#1e4f8a', '파랑'],
  ['#6b4c9a', '보라'],
  ['#78716c', '회색'],
];
function toolbarHtml(withStatus) {
  const swatches = TEXT_COLORS.map(([c, label]) => '<button type="button" class="cswatch' + (c === '' ? ' on' : '') + '" data-c="' + c + '" title="글자 색: ' + label + '" aria-label="글자 색: ' + label + '"></button>').join('');
  return '<div class="toolbar">'
    + '<button type="button" class="tundo" data-undo="1" title="실행 취소 (Ctrl+Z)" aria-label="실행 취소" disabled>↶</button>'
    + '<span class="tsep" aria-hidden="true"></span>'
    + '<button type="button" data-t="p">본문</button><button type="button" data-t="todo">☑ 체크박스</button><button type="button" data-t="toggle">▸ 토글</button><button type="button" data-t="ul">• 점 목록</button><button type="button" data-t="ol">1. 숫자 목록</button><button type="button" data-t="h2">제목</button>'
    + '<span class="tsep" aria-hidden="true"></span>'
    + '<button type="button" class="tbold" data-bold="1" title="글자 굵게 (Ctrl+B)" aria-label="글자 굵게" aria-pressed="false"><b>B</b> 굵게</button>'
    + '<button type="button" class="tstrike" data-strike="1" title="가운데 줄긋기 (Ctrl+Shift+X)" aria-label="가운데 줄긋기" aria-pressed="false"><s>S</s> 줄긋기</button>'
    + '<span class="tsep" aria-hidden="true"></span>'
    + '<span class="colors">' + swatches + '<label class="cpick" title="원하는 글자 색 직접 선택">색상<input type="color" class="cpick-in" value="#2b2420" aria-label="직접 글자 색 선택"></label></span>'
    + (withStatus ? '<span class="status" id="status"></span>' : '')
    + '</div>';
}
let lastEdSel = null;
function rgbToHex(c) {
  if (!c) return '';
  const hx = validHexColor(c);
  if (hx) return hx;
  const m = String(c).match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!m) return '';
  return '#' + [m[1], m[2], m[3]].map(n => Math.max(0, Math.min(255, +n)).toString(16).padStart(2, '0')).join('');
}
function getEdElement(path) {
  return path ? document.querySelector(`.blk-ed[data-path="${path.join('.')}"]`) : null;
}
function getEdSelectionOffsets(ed) {
  if (!ed) return null;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!ed.contains(r.startContainer) || !ed.contains(r.endContainer)) return null;
  let start = 0, end = 0, total = 0, foundStart = false, foundEnd = false;
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = w.nextNode())) {
    const len = node.nodeValue.length;
    if (!foundStart && node === r.startContainer) { start = total + r.startOffset; foundStart = true; }
    if (!foundEnd && node === r.endContainer) { end = total + r.endOffset; foundEnd = true; }
    total += len;
  }
  if (!foundStart) start = r.startContainer === ed ? (r.startOffset === 0 ? 0 : total) : total;
  if (!foundEnd) end = r.endContainer === ed ? (r.endOffset === 0 ? 0 : total) : total;
  return start <= end ? { start, end } : { start: end, end: start };
}
function setEdSelectionOffsets(ed, start, end) {
  if (!ed) return;
  const sel = window.getSelection();
  if (!sel) return;
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  let node, total = 0;
  let sNode = null, sOff = 0, eNode = null, eOff = 0;
  while ((node = w.nextNode())) {
    const len = node.nodeValue.length;
    if (!sNode && start <= total + len) { sNode = node; sOff = Math.max(0, start - total); }
    if (!eNode && end <= total + len) { eNode = node; eOff = Math.max(0, end - total); }
    total += len;
  }
  const range = document.createRange();
  if (sNode && eNode) {
    range.setStart(sNode, sOff);
    range.setEnd(eNode, eOff);
  } else {
    range.selectNodeContents(ed);
    range.collapse(end > 0 ? false : true);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}
function saveEditorSelection() {
  const act = document.activeElement;
  if (!act || !act.classList?.contains('blk-ed')) return;
  const pStr = act.dataset.path;
  if (!pStr) return;
  const off = getEdSelectionOffsets(act);
  if (off) {
    const path = pStr.split('.').map(Number);
    focusPath = path;
    lastEdSel = { path, start: off.start, end: off.end };
  }
}
document.addEventListener('selectionchange', () => {
  const act = document.activeElement;
  if (act && act.classList?.contains('blk-ed')) {
    saveEditorSelection();
    syncToolbarState();
  }
});
function renderEdContent(ed, b) {
  const spans = getBlockSpans(b);
  const baseColor = !b.spans ? validHexColor(b.color) : '';
  const baseBold = !b.spans && !!b.bold;
  const baseStrike = !b.spans && !!b.strike;
  ed.dataset.baseColor = baseColor;
  ed.dataset.baseBold = baseBold ? '1' : '';
  ed.dataset.baseStrike = baseStrike ? '1' : '';
  ed.style.color = baseColor;
  const row = ed.closest('.blk');
  if (row) {
    row.classList.toggle('bold', baseBold);
    row.classList.toggle('strike', baseStrike);
  }
  ed.innerHTML = '';
  if (!spans.length) return;
  if (!b.spans) {
    ed.appendChild(document.createTextNode(b.text));
    return;
  }
  for (const sp of spans) {
    if (sp.color || sp.bold || sp.strike) {
      const el = document.createElement('span');
      if (sp.color) { el.dataset.c = sp.color; el.style.color = sp.color; }
      if (sp.bold) { el.dataset.b = '1'; el.style.fontWeight = '700'; }
      if (sp.strike) { el.dataset.s = '1'; el.style.textDecoration = 'line-through'; }
      el.textContent = sp.text;
      ed.appendChild(el);
    } else {
      ed.appendChild(document.createTextNode(sp.text));
    }
  }
}
function readSpansFromEd(ed) {
  const baseColor = validHexColor(ed.dataset.baseColor) || undefined;
  const baseBold = ed.dataset.baseBold === '1';
  const baseStrike = ed.dataset.baseStrike === '1';
  const out = [];
  const walk = (node, curColor, curBold, curStrike, isRoot) => {
    if (node.nodeType === 3) {
      const txt = (node.nodeValue || '').replace(/\u200B/g, '');
      if (txt) out.push(cloneSpan({ text: txt, color: curColor, bold: curBold, strike: curStrike }));
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (tag === 'BR') {
      if (node.nextSibling) out.push(cloneSpan({ text: '\n', color: curColor, bold: curBold, strike: curStrike }));
      return;
    }
    let nextColor = curColor;
    if (node.dataset && node.dataset.c) {
      const hx = validHexColor(node.dataset.c);
      if (hx) nextColor = hx;
    } else if (node.style && node.style.color) {
      const hx = rgbToHex(node.style.color);
      if (hx) nextColor = hx;
    }
    let nextBold = curBold;
    if ((node.dataset && node.dataset.b === '1') || tag === 'B' || tag === 'STRONG' || node.style?.fontWeight === 'bold' || Number(node.style?.fontWeight) >= 600) {
      nextBold = true;
    }
    let nextStrike = curStrike;
    if ((node.dataset && node.dataset.s === '1') || tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || (node.style?.textDecoration || '').includes('line-through')) {
      nextStrike = true;
    }
    const isBlock = !isRoot && (tag === 'DIV' || tag === 'P');
    if (isBlock && out.length) out.push(cloneSpan({ text: '\n', color: curColor, bold: curBold, strike: curStrike }));
    for (const ch of node.childNodes) walk(ch, nextColor, nextBold, nextStrike, false);
  };
  for (const ch of ed.childNodes) walk(ch, baseColor, baseBold, baseStrike, true);
  return normalizeSpans(out);
}
function syncBlockFromDom(ed, b, composingIme) {
  const spans = readSpansFromEd(ed);
  if (!spans.length) {
    b.text = '';
    delete b.spans;
    if (!composingIme && ed.innerHTML) ed.innerHTML = '';
    return;
  }
  if (!b.spans) {
    const baseColor = validHexColor(ed.dataset.baseColor) || undefined;
    const baseBold = ed.dataset.baseBold === '1';
    const baseStrike = ed.dataset.baseStrike === '1';
    if (spans.every(s => s.color === baseColor && !!s.bold === baseBold && !!s.strike === baseStrike)) {
      b.text = spans.map(s => s.text).join('');
      if (baseColor) b.color = baseColor; else delete b.color;
      if (baseBold) b.bold = true; else delete b.bold;
      if (baseStrike) b.strike = true; else delete b.strike;
      delete b.spans;
      return;
    }
  }
  setBlockSpans(b, spans);
}
function getSelectionFormat(b, ed) {
  if (!b) return { color: '', bold: false, strike: false };
  if (!b.spans) return { color: validHexColor(b.color), bold: !!b.bold, strike: !!b.strike };
  const off = getEdSelectionOffsets(ed);
  const spans = getBlockSpans(b);
  if (!spans.length || !off) return { color: '', bold: false, strike: false };
  const start = off.start, end = off.end;
  if (start === end) {
    const probe = Math.max(0, start - 1);
    let pos = 0;
    for (const sp of spans) {
      if (probe < pos + sp.text.length) {
        return { color: sp.color || '', bold: !!sp.bold, strike: !!sp.strike };
      }
      pos += sp.text.length;
    }
    return { color: '', bold: false, strike: false };
  }
  let pos = 0, color = null, allBold = true, allStrike = true, any = false;
  for (const sp of spans) {
    const spEnd = pos + sp.text.length;
    if (spEnd > start && pos < end) {
      any = true;
      const c = sp.color || '';
      if (color === null) color = c;
      else if (color !== c) color = '';
      if (!sp.bold) allBold = false;
      if (!sp.strike) allStrike = false;
    }
    pos = spEnd;
  }
  return { color: color || '', bold: any && allBold, strike: any && allStrike };
}
function syncToolbarState() {
  const b = focusPath ? getBlock(focusPath) : null;
  const ed = getEdElement(focusPath);
  const fmt = getSelectionFormat(b, ed);
  const cur = fmt.color;
  document.querySelectorAll('.toolbar .cswatch').forEach(btn => btn.classList.toggle('on', (btn.dataset.c || '') === cur));
  const pick = document.querySelector('.toolbar .cpick-in');
  if (pick) pick.value = cur || '#2b2420';
  document.querySelectorAll('.toolbar .tbold').forEach(btn => {
    btn.classList.toggle('on', fmt.bold);
    btn.setAttribute('aria-pressed', fmt.bold ? 'true' : 'false');
  });
  document.querySelectorAll('.toolbar .tstrike').forEach(btn => {
    btn.classList.toggle('on', fmt.strike);
    btn.setAttribute('aria-pressed', fmt.strike ? 'true' : 'false');
  });
  syncHistoryButtons();
}
function getTargetSelection(targetPath, ed) {
  const pathKey = targetPath.join('.');
  const liveOff = getEdSelectionOffsets(ed);
  if (liveOff) return liveOff;
  if (lastEdSel && lastEdSel.path.join('.') === pathKey) {
    return { start: lastEdSel.start, end: lastEdSel.end };
  }
  return null;
}
function applyBlockColor(color, autoSave, deferHistory) {
  const targetPath = focusPath || (blocks.length ? [0] : null);
  if (!targetPath) return;
  if (!deferHistory) flushTypingHistory();
  const beforeSel = captureEditorSel();
  focusPath = targetPath;
  const b = getBlock(targetPath);
  if (!b) return;
  const ed = getEdElement(targetPath);
  const off = getTargetSelection(targetPath, ed);
  const cleanColor = validHexColor(color);
  if (off && off.start < off.end && b.text.length) {
    applySpanColorRange(b, off.start, off.end, cleanColor);
    if (ed) {
      const hadFocus = document.activeElement === ed;
      renderEdContent(ed, b);
      if (hadFocus) setEdSelectionOffsets(ed, off.start, off.end);
      lastEdSel = { path: targetPath, start: off.start, end: off.end };
    }
  } else {
    if (b.spans) {
      const next = getBlockSpans(b).map(sp => {
        const copy = cloneSpan(sp);
        if (cleanColor) copy.color = cleanColor; else delete copy.color;
        return copy;
      });
      setBlockSpans(b, next);
    } else {
      if (cleanColor) b.color = cleanColor; else delete b.color;
    }
    if (ed) {
      const hadFocus = document.activeElement === ed;
      renderEdContent(ed, b);
      if (hadFocus && off) setEdSelectionOffsets(ed, off.start, off.end);
    }
  }
  if (deferHistory) scheduleTypingHistory(); else commitHistory(beforeSel);
  syncToolbarState();
  if (autoSave) changed();
}
function toggleBlockFlag(key, autoSave) {
  const targetPath = focusPath || (blocks.length ? [0] : null);
  if (!targetPath) return;
  flushTypingHistory();
  const beforeSel = captureEditorSel();
  focusPath = targetPath;
  const b = getBlock(targetPath);
  if (!b) return;
  const ed = getEdElement(targetPath);
  const off = getTargetSelection(targetPath, ed);
  if (off && off.start < off.end && b.text.length) {
    toggleSpanFlagRange(b, off.start, off.end, key);
    if (ed) {
      const hadFocus = document.activeElement === ed;
      renderEdContent(ed, b);
      if (hadFocus) setEdSelectionOffsets(ed, off.start, off.end);
      lastEdSel = { path: targetPath, start: off.start, end: off.end };
    }
  } else {
    if (b.spans) {
      const spans = getBlockSpans(b);
      const nextVal = !spans.every(sp => !!sp[key]);
      setBlockSpans(b, spans.map(sp => {
        const copy = cloneSpan(sp);
        if (nextVal) copy[key] = true; else delete copy[key];
        return copy;
      }));
    } else {
      if (b[key]) delete b[key]; else b[key] = true;
    }
    if (ed) {
      const hadFocus = document.activeElement === ed;
      renderEdContent(ed, b);
      if (hadFocus && off) setEdSelectionOffsets(ed, off.start, off.end);
    }
  }
  commitHistory(beforeSel);
  syncToolbarState();
  if (autoSave) changed();
}
function toggleBlockBold(autoSave) { toggleBlockFlag('bold', autoSave); }
function toggleBlockStrike(autoSave) { toggleBlockFlag('strike', autoSave); }
function bindToolbar(tb, autoSave) {
  if (!tb) return;
  tb.addEventListener('mousedown', (ev) => {
    saveEditorSelection();
    const undoBtn = ev.target.closest('[data-undo]');
    if (undoBtn) {
      ev.preventDefault();
      undoEditor();
      return;
    }
    const typeBtn = ev.target.closest('[data-t]');
    if (typeBtn) {
      ev.preventDefault();
      const targetPath = focusPath || (blocks.length ? [0] : null);
      if (!targetPath) return;
      flushTypingHistory();
      const beforeSel = captureEditorSel();
      focusPath = targetPath;
      const b = getBlock(targetPath);
      const t = typeBtn.dataset.t;
      b.type = t; if (t === 'toggle' && b.open === undefined) b.open = true;
      commitHistory(beforeSel);
      if (autoSave) changed();
      render(targetPath);
      return;
    }
    const boldBtn = ev.target.closest('[data-bold]');
    if (boldBtn) {
      ev.preventDefault();
      toggleBlockBold(autoSave);
      return;
    }
    const strikeBtn = ev.target.closest('[data-strike]');
    if (strikeBtn) {
      ev.preventDefault();
      toggleBlockStrike(autoSave);
      return;
    }
    const colorBtn = ev.target.closest('[data-c]');
    if (colorBtn) {
      ev.preventDefault();
      applyBlockColor(colorBtn.dataset.c || '', autoSave, false);
    }
  });
  const pick = tb.querySelector('.cpick-in');
  if (pick) {
    pick.addEventListener('mousedown', () => { saveEditorSelection(); flushTypingHistory(); });
    pick.addEventListener('input', () => applyBlockColor(pick.value, autoSave, true));
    pick.addEventListener('change', () => applyBlockColor(pick.value, autoSave, false));
  }
}
async function fillLeftPage(turn) {
  const box = document.getElementById('leftpage');
  const e = entries.find(x => x.id === spreadId) || entries[0];
  if (!box) return;
  if (composing) return mountComposer(box);
  if (!e) return;
  const mine = e.id; // 빠르게 연달아 고를 때 마지막 선택만 반영
  try {
    const data = await api('/api/entries/' + e.id);
    if (!document.getElementById('leftpage') || (spreadId || entries[0].id) !== mine) return;
    box.scrollTop = 0;
    if (turn) { box.classList.remove('flipin'); void box.offsetWidth; box.classList.add('flipin'); }
    // 왼쪽 쪽에서 바로 편집: 같은 편집기를 이 자리에 붙인다
    curId = e.id; focusPath = null;
    blocks = data.blocks.length ? data.blocks : [mk()];
    resetHistory();
    box.innerHTML = '<div class="date">' + esc(fmtDate(e.date)) + '</div><h2 class="ltitle">' + esc(e.title || '(제목 없음)') + '</h2><div class="label">' + esc(e.label) + (e.note ? ' · ' + esc(e.note) : '') + '</div>'
      + toolbarHtml(true)
      + '<div id="editor"></div><div class="hint">Ctrl+Z 실행 취소 · Enter 새 줄 · Tab 들여쓰기 / Shift+Tab 내어쓰기 · 줄 시작에 <code>- </code> 점, <code>1. </code> 숫자, <code>[] </code> 체크박스, <code>&gt; </code> 토글</div>';
    bindToolbar(box.querySelector('.toolbar'), true);
    render();
  } catch (err) { box.innerHTML = '<div class="msg err">' + esc(err.message) + '</div>'; }
}

/* ---------- 글쓰기 ---------- */
let composing = false;
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
let editId = null; // 수정 중인 일기 id (null이면 새 글)
let composeDraft = null;
function startCompose(draft) {
  flushSave();
  composing = true; editId = null;
  composeDraft = draft && typeof draft === 'object' ? draft : null;
  if (location.hash !== '#/list') location.hash = '#/list'; // route()가 목록을 그리고 왼쪽에 글쓰기 폼을 붙인다
  else renderList();
}
function startEdit(id) { // 목록의 [수정]: 왼쪽에서 일자·제목·본문 수정
  flushSave();
  composing = true; editId = id; composeDraft = null;
  if (location.hash !== '#/list') location.hash = '#/list'; else renderList();
}
async function deleteEntry(id) {
  const e = entries.find(x => x.id === id); if (!e) return;
  if (!confirm('"' + (e.title || e.label || '제목 없음') + '" 일기를 삭제할까요?\n클라우드 DB(Firestore)에서도 함께 삭제됩니다.')) return;
  try {
    await api('/api/entries/' + id, { method: 'DELETE' });
    entries = entries.filter(x => x.id !== id);
    if (spreadId === id || curId === id) { spreadId = null; curId = null; composing = false; editId = null; }
    if (!entries.length) { $app.innerHTML = '<div class="msg">일기가 없어요.</div>'; return; }
    renderList();
  } catch (err) { alert('삭제하지 못했어요: ' + err.message); }
}
async function mountComposer(box) {
  curId = null; focusPath = null; blocks = [mk()];
  const ed = editId && entries.find(x => x.id === editId);
  if (editId && !ed) { composing = false; editId = null; }
  const draft = composeDraft;
  composeDraft = null;
  if (draft && Array.isArray(draft.blocks) && draft.blocks.length) {
    blocks = draft.blocks;
  } else if (ed) {
    try { const data = await api('/api/entries/' + ed.id); blocks = data.blocks.length ? data.blocks : [mk()]; }
    catch (err) { box.innerHTML = '<div class="msg err">' + esc(friendlyErr(err)) + '</div>'; return; }
  }
  const initDate = draft?.date ?? (ed ? String(ed.date).slice(0, 10) : todayStr());
  const initTitle = draft?.title ?? (ed ? ed.title : '');
  const initLabel = draft?.label ?? (ed ? (ed.label || '') : '');
  const initNote = draft?.note ?? (ed ? (ed.note || '') : '');
  box.innerHTML = '<div class="composer-head"><b>' + (ed ? '✏️ 일기 수정' : '✏️ 새 일기') + '</b><span class="status" id="status">' + (draft?.recovered ? '작성 중이던 일기를 복원했어요. 저장 버튼을 눌러 주세요.' : '') + '</span></div>'
    + '<div class="crow">'
    + '<div class="cfield cfield-date"><label>일자</label><input type="date" id="cDate" value="' + esc(initDate) + '"></div>'
    + '<div class="cfield cfield-label"><label>월·절기</label><input type="text" id="cLabel" placeholder="예: 키슬레브월 1일" maxlength="100" value="' + esc(initLabel) + '"></div>'
    + '</div>'
    + '<div class="cfield"><label>제목</label><input type="text" id="cTitle" placeholder="제목을 입력하세요" maxlength="200" value="' + esc(initTitle) + '"></div>'
    + '<div class="cfield"><label>메모</label><input type="text" id="cNote" placeholder="선택 메모" maxlength="200" value="' + esc(initNote) + '"></div>'
    + toolbarHtml(false)
    + '<div id="editor"></div>'
    + '<div class="cactions"><button class="btn primary" id="cSave">저장</button><button class="btn" id="cCancel">취소</button></div>';
  bindToolbar(box.querySelector('.toolbar'), false);
  resetHistory();
  render();
  document.getElementById('cTitle').focus();
  document.getElementById('cCancel').onclick = () => { composing = false; editId = null; renderList('current'); };
  document.getElementById('cSave').onclick = async () => {
    const date = document.getElementById('cDate').value || todayStr();
    const title = document.getElementById('cTitle').value.trim();
    const label = document.getElementById('cLabel').value.trim();
    const note = document.getElementById('cNote').value.trim();
    const body = blocks.filter(b => b.text || b.children.length);
    if (!title && !label && !body.length) { document.getElementById('status').textContent = '제목이나 내용을 입력해 주세요'; return; }
    try {
      if (ed) { // 수정 저장: 일자·제목·월절기·메모 + 본문
        const hdr = { 'Content-Type': 'application/json' };
        await api('/api/entries/' + ed.id + '/meta', { method: 'PUT', headers: hdr, body: JSON.stringify({ title, date, label, note }) });
        await api('/api/entries/' + ed.id, { method: 'PUT', headers: hdr, body: JSON.stringify({ blocks: body }) });
        ed.title = title; ed.date = date; ed.label = label; ed.note = note; ed.year = +date.slice(0, 4);
        entries.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
        composing = false; editId = null; spreadId = ed.id; curId = ed.id;
        return renderList('current');
      }
      const entry = await api('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, title, label, note, blocks: body }) });
      entries.push(entry);
      entries.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.created || 0) - (a.created || 0));
      composing = false; spreadId = entry.id; curId = entry.id;
      renderList('current');
    } catch (err) {
      const s = document.getElementById('status');
      if (s) s.textContent = '저장 실패: ' + friendlyErr(err);
    }
  };
}

/* ---------- 편집기 ---------- */
let blocks = [], curId = null, focusPath = null, saveTimer = null;
const mk = (type = 'p', text = '') => ({ type, text, checked: false, open: type === 'toggle' ? true : undefined, children: [] });
const getList = (path) => path.slice(0, -1).reduce((l, i) => l[i].children, blocks);
const getBlock = (path) => getList(path)[path[path.length - 1]];

/* ---------- 실행 취소 / 다시 실행 (Ctrl+Z / Ctrl+Y) ---------- */
let undoStack = [], redoStack = [], historyCur = null, historyTimer = 0;
const MAX_HISTORY = 120;
function captureEditorSel() {
  const act = document.activeElement;
  if (act && act.classList?.contains('blk-ed') && act.dataset.path) {
    const off = getEdSelectionOffsets(act);
    if (off) return { path: act.dataset.path.split('.').map(Number), start: off.start, end: off.end };
  }
  if (lastEdSel) return { path: [...lastEdSel.path], start: lastEdSel.start, end: lastEdSel.end };
  if (focusPath) return { path: [...focusPath], start: 0, end: 0 };
  return null;
}
function canUndo() {
  if (undoStack.length > 0) return true;
  return Boolean(historyCur && JSON.stringify(blocks) !== historyCur.blocksJson);
}
function syncHistoryButtons() {
  const enabled = canUndo();
  document.querySelectorAll('.toolbar .tundo').forEach(btn => { btn.disabled = !enabled; });
}
function resetHistory() {
  clearTimeout(historyTimer);
  historyTimer = 0;
  undoStack = [];
  redoStack = [];
  historyCur = { blocksJson: JSON.stringify(blocks), sel: null };
  syncHistoryButtons();
}
function updateHistorySelIfClean() {
  if (!historyCur || historyTimer) return;
  if (JSON.stringify(blocks) === historyCur.blocksJson) {
    const sel = captureEditorSel();
    if (sel) historyCur.sel = sel;
  }
}
function commitHistory(selBefore) {
  clearTimeout(historyTimer);
  historyTimer = 0;
  const nextJson = JSON.stringify(blocks);
  if (!historyCur) {
    historyCur = { blocksJson: nextJson, sel: captureEditorSel() };
    syncHistoryButtons();
    return;
  }
  if (nextJson === historyCur.blocksJson) {
    syncHistoryButtons();
    return;
  }
  undoStack.push({
    blocksJson: historyCur.blocksJson,
    sel: selBefore !== undefined ? selBefore : historyCur.sel,
  });
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  historyCur = { blocksJson: nextJson, sel: captureEditorSel() };
  syncHistoryButtons();
}
function flushTypingHistory() {
  if (historyTimer || (historyCur && JSON.stringify(blocks) !== historyCur.blocksJson)) {
    commitHistory();
  }
}
function scheduleTypingHistory() {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => commitHistory(), 450);
  syncHistoryButtons();
}
function restoreEditorSelection(sel) {
  if (!sel || !sel.path) {
    if (blocks.length) focusAt([0], true);
    return;
  }
  const ed = getEdElement(sel.path);
  if (!ed) {
    if (blocks.length) focusAt([0], true);
    return;
  }
  const b = getBlock(sel.path);
  const len = (b?.text || '').length;
  const start = Math.max(0, Math.min(len, sel.start ?? len));
  const end = Math.max(start, Math.min(len, sel.end ?? start));
  focusPath = sel.path;
  ed.focus();
  setEdSelectionOffsets(ed, start, end);
  saveEditorSelection();
  syncToolbarState();
}
function undoEditor() {
  commitHistory();
  if (!undoStack.length) { syncHistoryButtons(); return false; }
  const prev = undoStack.pop();
  redoStack.push(historyCur || { blocksJson: JSON.stringify(blocks), sel: captureEditorSel() });
  historyCur = prev;
  blocks = JSON.parse(prev.blocksJson);
  if (!blocks.length) blocks = [mk()];
  render();
  restoreEditorSelection(prev.sel);
  changed();
  syncHistoryButtons();
  return true;
}
function redoEditor() {
  flushTypingHistory();
  if (!redoStack.length) { syncHistoryButtons(); return false; }
  const next = redoStack.pop();
  undoStack.push(historyCur || { blocksJson: JSON.stringify(blocks), sel: captureEditorSel() });
  historyCur = next;
  blocks = JSON.parse(next.blocksJson);
  if (!blocks.length) blocks = [mk()];
  render();
  restoreEditorSelection(next.sel);
  changed();
  syncHistoryButtons();
  return true;
}

let turnDir = null; // 'next'(최신 쪽으로) | 'prev'(과거 쪽으로) — 넘기는 방향
async function openEntry(id) {
  const dir = turnDir; turnDir = null;
  curId = id; spreadId = id; // 편집하던 일기가 목록으로 돌아와도 왼쪽에 펼쳐지게
  if (!dir) $app.innerHTML = '<div class="msg">불러오는 중…</div>';
  try {
    if (!entries.length) entries = await api('/api/entries');
    const data = await api('/api/entries/' + id);
    blocks = data.blocks.length ? data.blocks : [mk()];
  } catch (e) { return showErr(e); }
  const e = entries.find(x => x.id === id) || {};
  const idx = entries.findIndex(x => x.id === id);
  const newer = entries[idx - 1], older = entries[idx + 1];
  window.scrollTo(0, 0);
  $app.innerHTML = `
    <div class="page${dir ? ' turn-in-' + dir : ''}" id="page">
    <div class="bar">
      <span class="pager">
        <button class="btn" id="goOlder" ${older ? '' : 'disabled'} title="이전 일기 (←)">◀ 이전</button>
        <span class="date">${idx + 1 > 0 ? entries.length - idx + ' / ' + entries.length : ''}</span>
        <button class="btn" id="goNewer" ${newer ? '' : 'disabled'} title="다음 일기 (→)">다음 ▶</button>
      </span>
      <a class="btn" href="#/list">☰ 목록</a></div>
    <div class="date" id="dt">${esc(fmtDate(e.date))}</div>
    <h1 class="title">${esc(e.title || '(제목 없음)')}</h1>
    <div class="label">${esc(e.label)}${e.note ? ' · ' + esc(e.note) : ''}</div>
    <div class="paper">
      ${toolbarHtml(true)}
      <div id="editor"></div>
      <div class="hint">Ctrl+Z 실행 취소 · Enter 새 줄 · Tab 들여쓰기 / Shift+Tab 내어쓰기 · 줄 시작에 <code>- </code> 점, <code>1. </code> 숫자, <code>[] </code> 체크박스, <code>&gt; </code> 토글</div>
    </div></div>`;
  document.getElementById('goOlder').onclick = () => turnTo(older, 'prev');
  document.getElementById('goNewer').onclick = () => turnTo(newer, 'next');
  bindToolbar(document.querySelector('.toolbar'), true);
  resetHistory();
  render();
}

function render(focus) {
  lastEdSel = null;
  const ed = document.getElementById('editor');
  ed.innerHTML = '';
  ed.appendChild(renderList2(blocks, []));
  if (focus) focusAt(focus);
  syncToolbarState();
}
function renderList2(list, base) {
  const wrap = document.createElement('div');
  let n = 0;
  list.forEach((b, i) => {
    const path = [...base, i];
    n = b.type === 'ol' ? n + 1 : 0;
    const row = document.createElement('div');
    row.className = `blk ${b.type}${b.type === 'todo' && b.checked ? ' done' : ''}${b.bold ? ' bold' : ''}${b.strike ? ' strike' : ''}`;
    const gut = document.createElement('div'); gut.className = 'gut';
    if (b.type === 'todo') {
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = b.checked;
      cb.onchange = () => { flushTypingHistory(); const beforeSel = captureEditorSel(); b.checked = cb.checked; row.classList.toggle('done', cb.checked); commitHistory(beforeSel); changed(); };
      gut.appendChild(cb);
    } else if (b.type === 'ul') gut.textContent = '•';
    else if (b.type === 'ol') { gut.className = 'gut num'; gut.textContent = n + '.'; }
    else if (b.type === 'toggle') {
      gut.className = 'gut tog' + (b.open ? ' open' : ''); gut.textContent = '▶';
      gut.onclick = () => { flushTypingHistory(); const beforeSel = captureEditorSel(); b.open = !b.open; commitHistory(beforeSel); changed(); render(); };
    }
    const ed = document.createElement('div');
    ed.className = 'blk-ed';
    ed.contentEditable = 'true';
    ed.setAttribute('role', 'textbox');
    ed.setAttribute('aria-multiline', 'true');
    ed.dataset.path = path.join('.');
    if (i === 0 && !base.length && list.length === 1) ed.dataset.placeholder = '여기에 일기를 써 보세요…';
    renderEdContent(ed, b);
    let composingIme = false;
    ed.addEventListener('compositionstart', () => { composingIme = true; });
    ed.addEventListener('compositionend', () => { composingIme = false; handleInput(ed, path, false); });
    ed.addEventListener('input', (ev) => handleInput(ed, path, composingIme || ev.isComposing));
    ed.addEventListener('keydown', (ev) => handleKey(ev, ed, path));
    ed.addEventListener('paste', (ev) => {
      ev.preventDefault();
      const txt = (ev.clipboardData || window.clipboardData)?.getData('text/plain') || '';
      if (!txt) return;
      flushTypingHistory();
      const beforeSel = captureEditorSel();
      if (!document.execCommand('insertText', false, txt)) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          const r = sel.getRangeAt(0);
          r.deleteContents();
          const tn = document.createTextNode(txt);
          r.insertNode(tn);
          r.setStartAfter(tn);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      }
      syncBlockFromDom(ed, b, false);
      commitHistory(beforeSel);
      changed();
    });
    ed.addEventListener('focus', () => {
      if (focusPath && focusPath.join('.') !== path.join('.')) flushTypingHistory();
      focusPath = path;
      saveEditorSelection();
      updateHistorySelIfClean();
      syncToolbarState();
    });
    ed.addEventListener('mouseup', () => { saveEditorSelection(); updateHistorySelIfClean(); syncToolbarState(); });
    ed.addEventListener('keyup', () => { saveEditorSelection(); updateHistorySelIfClean(); syncToolbarState(); });
    row.append(gut, ed);
    wrap.appendChild(row);
    if (b.children.length && (b.type !== 'toggle' || b.open)) {
      const kids = renderList2(b.children, path); kids.className = 'kids'; wrap.appendChild(kids);
    }
  });
  return wrap;
}
function focusAt(path, end = true) {
  const ed = getEdElement(path);
  if (!ed) return;
  ed.focus();
  const len = (getBlock(path)?.text || '').length;
  const p = end ? len : 0;
  setEdSelectionOffsets(ed, p, p);
  saveEditorSelection();
  updateHistorySelIfClean();
  syncToolbarState();
}
const SHORTCUTS = [[/^(?:-|\*|•) /, 'ul'], [/^\d+[.)] /, 'ol'], [/^\[ ?\] /, 'todo'], [/^> /, 'toggle']];
function handleInput(ed, path, composingIme) {
  const b = getBlock(path);
  syncBlockFromDom(ed, b, composingIme);
  if (!composingIme && (b.type === 'p' || b.type === 'h1' || b.type === 'h2' || b.type === 'h3')) {
    for (const [re, t] of SHORTCUTS) {
      if (re.test(b.text)) {
        b.type = t;
        const m = b.text.match(re);
        if (m) trimBlockPrefix(b, m[0].length);
        if (t === 'toggle') b.open = true;
        commitHistory();
        changed();
        return render(path);
      }
    }
  }
  if (!composingIme) scheduleTypingHistory();
  else syncHistoryButtons();
  changed();
}
function handleKey(ev, ed, path) {
  const b = getBlock(path), list = getList(path), idx = path[path.length - 1];
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
    const k = ev.key.toLowerCase();
    const isZ = k === 'z' || ev.code === 'KeyZ';
    const isY = k === 'y' || ev.code === 'KeyY';
    if (isZ && !ev.shiftKey) {
      ev.preventDefault();
      ev.stopPropagation();
      syncBlockFromDom(ed, b, false);
      undoEditor();
      return;
    }
    if ((isZ && ev.shiftKey) || (isY && !ev.shiftKey)) {
      ev.preventDefault();
      ev.stopPropagation();
      syncBlockFromDom(ed, b, false);
      redoEditor();
      return;
    }
  }
  if (ev.isComposing) return; // 한글 조합 중에는 무시
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key.toLowerCase() === 'b' || ev.code === 'KeyB')) {
    ev.preventDefault();
    focusPath = path;
    toggleBlockBold(!composing);
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && (ev.key.toLowerCase() === 'x' || ev.code === 'KeyX')) {
    ev.preventDefault();
    focusPath = path;
    toggleBlockStrike(!composing);
    return;
  }
  if (ev.key === 'Enter' && ev.shiftKey) {
    ev.preventDefault();
    flushTypingHistory();
    const beforeSel = captureEditorSel();
    const sel = window.getSelection();
    if (sel && sel.rangeCount) {
      const r = sel.getRangeAt(0);
      if (ed.contains(r.commonAncestorContainer)) {
        r.deleteContents();
        const tn = document.createTextNode('\n');
        r.insertNode(tn);
        r.setStartAfter(tn);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        syncBlockFromDom(ed, b, false);
        commitHistory(beforeSel);
        changed();
      }
    }
    return;
  }
  const off = getEdSelectionOffsets(ed) || { start: 0, end: 0 };
  if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault();
    flushTypingHistory();
    const beforeSel = captureEditorSel();
    if (!b.text && b.type !== 'p') { // 빈 줄에서 Enter → 목록 끝내기(본문으로)
      if (path.length > 1) return outdent(path);
      b.type = 'p'; commitHistory(beforeSel); changed(); return render(path);
    }
    const nt = ['todo', 'ul', 'ol'].includes(b.type) ? b.type : 'p';
    const nb = mk(nt);
    if (b.color) nb.color = b.color;
    if (b.type === 'toggle' && b.open) { b.children.unshift(mk('p')); commitHistory(beforeSel); changed(); return render([...path, 0]); }
    list.splice(idx + 1, 0, nb); commitHistory(beforeSel); changed(); render([...path.slice(0, -1), idx + 1]);
  } else if (ev.key === 'Tab') {
    ev.preventDefault();
    if (ev.shiftKey) return outdent(path);
    if (!idx) return;
    flushTypingHistory();
    const beforeSel = captureEditorSel();
    const prev = list[idx - 1]; list.splice(idx, 1); prev.children.push(b);
    if (prev.type === 'toggle') prev.open = true;
    commitHistory(beforeSel);
    changed(); render([...path.slice(0, -1), idx - 1, prev.children.length - 1]);
  } else if (ev.key === 'Backspace' && off.start === 0 && off.end === 0) {
    if (b.type !== 'p') {
      ev.preventDefault();
      flushTypingHistory();
      const beforeSel = captureEditorSel();
      b.type = 'p'; commitHistory(beforeSel); changed(); render(path);
    } else if (!b.text && (list.length > 1 || path.length > 1)) {
      ev.preventDefault();
      if (b.children.length) return;
      flushTypingHistory();
      const beforeSel = captureEditorSel();
      list.splice(idx, 1); commitHistory(beforeSel); changed();
      const target = idx > 0 ? lastDescendant([...path.slice(0, -1), idx - 1]) : path.slice(0, -1);
      render(target.length ? target : [0]);
    }
  } else if (ev.key === 'ArrowUp' && off.start === 0) {
    const all = [...document.querySelectorAll('#editor .blk-ed')], i = all.indexOf(ed);
    if (i > 0) { ev.preventDefault(); focusAt(all[i - 1].dataset.path.split('.').map(Number), true); }
  } else if (ev.key === 'ArrowDown' && off.end === (b.text || '').length) {
    const all = [...document.querySelectorAll('#editor .blk-ed')], i = all.indexOf(ed);
    if (i < all.length - 1) { ev.preventDefault(); focusAt(all[i + 1].dataset.path.split('.').map(Number), false); }
  }
}
function lastDescendant(path) {
  const b = getBlock(path);
  return b.children.length && (b.type !== 'toggle' || b.open) ? lastDescendant([...path, b.children.length - 1]) : path;
}
function outdent(path) {
  if (path.length < 2) return;
  flushTypingHistory();
  const beforeSel = captureEditorSel();
  const list = getList(path), idx = path[path.length - 1], parentPath = path.slice(0, -1);
  const [b] = list.splice(idx, 1);
  const pl = getList(parentPath), pi = parentPath[parentPath.length - 1];
  pl.splice(pi + 1, 0, b);
  commitHistory(beforeSel);
  changed(); render([...parentPath.slice(0, -1), pi + 1]);
}
document.addEventListener('keydown', (ev) => {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
  if (!document.getElementById('editor') || document.body.classList.contains('locked') || document.body.classList.contains('modal-open')) return;
  const t = ev.target?.tagName;
  if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
  const k = ev.key.toLowerCase();
  const isZ = k === 'z' || ev.code === 'KeyZ';
  const isY = k === 'y' || ev.code === 'KeyY';
  if (isZ && !ev.shiftKey) {
    ev.preventDefault();
    undoEditor();
  } else if ((isZ && ev.shiftKey) || (isY && !ev.shiftKey)) {
    ev.preventDefault();
    redoEditor();
  }
});

/* ---------- 자동 저장 ---------- */
let pendingSave = null;
async function doSave() {
  if (!pendingSave) return;
  const { id, snapshot } = pendingSave; pendingSave = null;
  try {
    await api('/api/entries/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: snapshot });
    const s = document.getElementById('status'); if (s && id === curId) s.textContent = '저장됨 ✓';
  } catch (e) { const s = document.getElementById('status'); if (s) s.textContent = '저장 실패: ' + friendlyErr(e); }
}
function flushSave() { clearTimeout(saveTimer); doSave(); } // 장을 넘기기 전에 바로 저장
function changed() {
  if (composing) { const st = document.getElementById('status'); if (st) st.textContent = '작성 중 (저장 버튼을 눌러 주세요)'; return; }
  const st = document.getElementById('status'); if (st) st.textContent = '저장 중…';
  clearTimeout(saveTimer);
  pendingSave = { id: curId, snapshot: JSON.stringify({ blocks }) };
  saveTimer = setTimeout(doSave, 600);
}

/* ---------- 라우팅 ---------- */
// 일기장 넘기기: 현재 장을 접어 넘긴 뒤 다음 장을 펼친다
function turnTo(target, dir) {
  if (!target || turning) return;
  turning = true;
  flushSave();
  const pg = document.getElementById('page');
  if (pg) pg.classList.add('turn-out-' + dir);
  setTimeout(() => { turning = false; turnDir = dir; location.hash = '#/e/' + target.id; }, 260);
}
let turning = false;
document.addEventListener('keydown', (ev) => {
  if (!/^#\/e\//.test(location.hash) || ev.isComposing) return;
  const t = ev.target.tagName;
  if (t === 'TEXTAREA' || t === 'INPUT' || ev.target.isContentEditable) return;
  const i = entries.findIndex(x => x.id === curId);
  if (ev.key === 'ArrowLeft') turnTo(entries[i + 1], 'prev');
  if (ev.key === 'ArrowRight') turnTo(entries[i - 1], 'next');
});
let sx = 0, sy = 0;
document.addEventListener('touchstart', (ev) => { sx = ev.touches[0].clientX; sy = ev.touches[0].clientY; }, { passive: true });
document.addEventListener('touchend', (ev) => {
  if (!/^#\/e\//.test(location.hash)) return;
  const dx = ev.changedTouches[0].clientX - sx, dy = ev.changedTouches[0].clientY - sy;
  if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  const i = entries.findIndex(x => x.id === curId);
  if (dx < 0) turnTo(entries[i - 1], 'next'); else turnTo(entries[i + 1], 'prev');
});

/* ---------- Google 일정 ---------- */
let calYear = new Date().getFullYear(), calMonth = new Date().getMonth();
let calViewMode = (() => { try { return localStorage.getItem('calViewMode') === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } })();
let calSelectedDate = '';
function fmtCalTime(ev) {
  if (ev.allDay) return '종일';
  const fmt = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const s = fmt(ev.start), e = fmt(ev.end);
  return s && e && s !== e ? s + ' – ' + e : (s || '');
}
function googleSignInButtonHtml(text) {
  return `<button class="gsi-material-button" id="calConnectBtn" type="button">
    <div class="gsi-material-button-state"></div>
    <div class="gsi-material-button-content-wrapper">
      <div class="gsi-material-button-icon">
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style="display:block;">
          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
          <path fill="none" d="M0 0h48v48H0z"></path>
        </svg>
      </div>
      <span class="gsi-material-button-contents">${esc(text)}</span>
      <span style="display:none;">${esc(text)}</span>
    </div>
  </button>`;
}
let calEventsCache = [];
function syncModalOpenBody() {
  if (!document.getElementById('calModal') && !document.getElementById('torahModal') && !document.getElementById('financeModal') && !document.getElementById('bookmarkModal')) {
    document.body.classList.remove('modal-open');
  }
}
function closeCalendarModal() {
  const modal = document.getElementById('calModal');
  if (modal) modal.remove();
  syncModalOpenBody();
}
function showCalendarConfirm({ title, message, confirmLabel, danger }) {
  return new Promise((resolve) => {
    const modal = document.querySelector('#calModal .cal-modal');
    if (!modal) return resolve(false);
    const prev = modal.querySelector('.cal-confirm-overlay');
    if (prev) prev.remove();
    const ov = document.createElement('div');
    ov.className = 'cal-confirm-overlay';
    ov.innerHTML = `<div class="cal-confirm-box" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
      <h4>${esc(title)}</h4>
      <p>${esc(message)}</p>
      <div class="cal-confirm-acts">
        <button type="button" class="btn" data-ans="no">취소</button>
        <button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-ans="yes">${esc(confirmLabel)}</button>
      </div>
    </div>`;
    const finish = (val) => { ov.remove(); resolve(val); };
    ov.querySelector('[data-ans="no"]').onclick = () => finish(false);
    ov.querySelector('[data-ans="yes"]').onclick = () => finish(true);
    ov.onclick = (e) => { if (e.target === ov) finish(false); };
    modal.appendChild(ov);
    ov.querySelector('[data-ans="yes"]').focus();
  });
}
function openCalendarEventForm(ev) {
  const paper = document.querySelector('#calModal .cal-paper');
  if (!paper) return;
  const isEdit = Boolean(ev && ev.id);
  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-`;
  const fallbackDate = (calSelectedDate && calSelectedDate.startsWith(monthPrefix))
    ? calSelectedDate
    : `${monthPrefix}${String(calYear === new Date().getFullYear() && calMonth === new Date().getMonth() ? new Date().getDate() : 1).padStart(2, '0')}`;
  const initDate = (ev && ev.date) || fallbackDate;
  const initEndDate = (ev && ev.endDate) || initDate;
  const initAllDay = Boolean(ev && ev.allDay);
  const initStartTime = (ev && ev.startTime) || '09:00';
  const initEndTime = (ev && ev.endTime) || '10:00';
  paper.innerHTML = `<form class="cal-form" id="calEvForm">
    <div class="cal-form-head">
      <b>${isEdit ? '✏️ Google 일정 수정' : '📅 새 Google 일정'}</b>
      <span class="status" id="calFormStatus"></span>
    </div>
    <div class="cfield"><label>제목</label><input type="text" id="calEvTitle" maxlength="200" required placeholder="일정 제목을 입력하세요" value="${esc(ev ? ev.summary : '')}"></div>
    <div class="cfield cal-check-row"><label>종일</label><label class="cal-check"><input type="checkbox" id="calEvAllDay"${initAllDay ? ' checked' : ''}><span>하루 종일 일정</span></label></div>
    <div class="crow">
      <div class="cfield cfield-date"><label>시작</label><input type="date" id="calEvDate" required value="${esc(initDate)}"></div>
      <div class="cfield cal-time-wrap"><input type="time" id="calEvStartTime" value="${esc(initStartTime)}"></div>
    </div>
    <div class="crow">
      <div class="cfield cfield-date"><label>종료</label><input type="date" id="calEvEndDate" required value="${esc(initEndDate)}"></div>
      <div class="cfield cal-time-wrap"><input type="time" id="calEvEndTime" value="${esc(initEndTime)}"></div>
    </div>
    <div class="cfield"><label>장소</label><input type="text" id="calEvLoc" maxlength="500" placeholder="장소 (선택)" value="${esc(ev ? (ev.location || '') : '')}"></div>
    <div class="cfield cal-desc-row"><label>설명</label><textarea id="calEvDesc" rows="3" maxlength="4000" placeholder="일정 설명 (선택)">${esc(ev ? (ev.description || '') : '')}</textarea></div>
    <div class="cal-form-acts">
      <button type="submit" class="btn primary" id="calEvSave">${isEdit ? '수정 저장' : '일정 추가'}</button>
      ${isEdit ? '<button type="button" class="btn danger" id="calEvDelete">삭제</button>' : ''}
      <button type="button" class="btn" id="calEvCancel">목록으로</button>
    </div>
    <div class="cal-form-err" id="calFormErr"></div>
  </form>`;

  const allDayCb = document.getElementById('calEvAllDay');
  const startDateIn = document.getElementById('calEvDate');
  const endDateIn = document.getElementById('calEvEndDate');
  const syncTimes = () => {
    paper.querySelectorAll('.cal-time-wrap').forEach(el => { el.style.display = allDayCb.checked ? 'none' : 'flex'; });
  };
  syncTimes();
  allDayCb.onchange = syncTimes;
  startDateIn.onchange = () => {
    if (startDateIn.value && (!endDateIn.value || endDateIn.value < startDateIn.value)) {
      endDateIn.value = startDateIn.value;
    }
  };
  document.getElementById('calEvTitle').focus();
  document.getElementById('calEvCancel').onclick = () => openCalendar();

  const statusEl = document.getElementById('calFormStatus');
  const errBox = document.getElementById('calFormErr');
  if (isEdit) {
    document.getElementById('calEvDelete').onclick = async () => {
      const timeDesc = ev.allDay ? `${ev.date} (종일)` : `${ev.date} ${fmtCalTime(ev)}`;
      const ok = await showCalendarConfirm({
        title: 'Google 일정 삭제 확인',
        message: `"${ev.summary}" (${timeDesc}) 일정을 Google Calendar에서 삭제할까요? 삭제 후에는 되돌릴 수 없습니다.`,
        confirmLabel: '삭제',
        danger: true,
      });
      if (!ok) return;
      statusEl.textContent = '삭제 중…';
      errBox.textContent = '';
      try {
        const res = await api('/api/calendar/events/' + encodeURIComponent(ev.id), { method: 'DELETE' });
        if (res.needsAuth) return openCalendar(res.error);
        openCalendar(undefined, '일정이 Google Calendar에서 삭제되었어요.');
      } catch (err) {
        statusEl.textContent = '';
        errBox.textContent = err.message;
      }
    };
  }

  document.getElementById('calEvForm').onsubmit = async (e) => {
    e.preventDefault();
    errBox.textContent = '';
    const summary = document.getElementById('calEvTitle').value.trim();
    const date = startDateIn.value;
    const endDate = endDateIn.value || date;
    const allDay = allDayCb.checked;
    const startTime = document.getElementById('calEvStartTime').value || '09:00';
    const endTime = document.getElementById('calEvEndTime').value || '10:00';
    const locationVal = document.getElementById('calEvLoc').value.trim();
    const description = document.getElementById('calEvDesc').value.trim();
    if (!summary) { errBox.textContent = '일정 제목을 입력해 주세요.'; return; }

    if (isEdit) {
      const timeDesc = allDay ? `${date}${endDate !== date ? ' ~ ' + endDate : ''} (종일)` : `${date} ${startTime} ~ ${endTime}`;
      const ok = await showCalendarConfirm({
        title: 'Google 일정 수정 확인',
        message: `"${summary}" (${timeDesc}) 내용으로 Google Calendar 일정을 수정할까요?`,
        confirmLabel: '수정 저장',
        danger: false,
      });
      if (!ok) return;
    }

    const saveBtn = document.getElementById('calEvSave');
    saveBtn.disabled = true;
    statusEl.textContent = '저장 중…';
    try {
      const endpoint = isEdit ? '/api/calendar/events/' + encodeURIComponent(ev.id) : '/api/calendar/events';
      const method = isEdit ? 'PATCH' : 'POST';
      const res = await api(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary, date, endDate, allDay, startTime, endTime, location: locationVal, description }),
      });
      if (res.needsAuth) return openCalendar(res.error);
      const [sy, sm] = String(date || '').split('-').map(Number);
      if (sy && sm) { calYear = sy; calMonth = sm - 1; calSelectedDate = date; }
      openCalendar(undefined, isEdit ? '일정이 Google Calendar에 수정 반영되었어요.' : '새 일정이 Google Calendar에 추가되었어요.');
    } catch (err) {
      saveBtn.disabled = false;
      statusEl.textContent = '';
      errBox.textContent = err.message;
    }
  };
}
function calEvCardHtml(ev, idx) {
  const desc = ev.description ? ev.description.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  return `<div class="cal-ev">
    <div class="cal-ev-time">${esc(fmtCalTime(ev))}</div>
    <div class="cal-ev-body">
      <div class="cal-ev-title">${esc(ev.summary)}</div>
      ${ev.location ? `<div class="cal-ev-meta">📍 ${esc(ev.location)}</div>` : ''}
      ${desc ? `<div class="cal-ev-desc">${esc(desc)}</div>` : ''}
    </div>
    <div class="cal-ev-acts">
      <button type="button" class="btn cal-write" data-idx="${idx}">✏️ 일기</button>
      <button type="button" class="btn cal-edit" data-idx="${idx}">수정</button>
      <button type="button" class="btn danger cal-del" data-idx="${idx}">삭제</button>
    </div>
  </div>`;
}
function bindCalendarEventActions(container, paper) {
  container.querySelectorAll('.cal-write').forEach(b => b.onclick = () => {
    const ev = calEventsCache[+b.dataset.idx];
    if (!ev) return;
    closeCalendarModal();
    startCompose({ date: ev.date || todayStr(), title: ev.summary || '' });
  });
  container.querySelectorAll('.cal-edit').forEach(b => b.onclick = () => {
    const ev = calEventsCache[+b.dataset.idx];
    if (ev) openCalendarEventForm(ev);
  });
  container.querySelectorAll('.cal-del').forEach(b => b.onclick = async () => {
    const ev = calEventsCache[+b.dataset.idx];
    if (!ev) return;
    const timeDesc = ev.allDay ? `${ev.date} (종일)` : `${ev.date} ${fmtCalTime(ev)}`;
    const ok = await showCalendarConfirm({
      title: 'Google 일정 삭제 확인',
      message: `"${ev.summary}" (${timeDesc}) 일정을 Google Calendar에서 삭제할까요? 삭제 후에는 되돌릴 수 없습니다.`,
      confirmLabel: '삭제',
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await api('/api/calendar/events/' + encodeURIComponent(ev.id), { method: 'DELETE' });
      if (res.needsAuth) return openCalendar(res.error);
      openCalendar(undefined, '일정이 Google Calendar에서 삭제되었어요.');
    } catch (err) {
      paper.insertAdjacentHTML('afterbegin', `<div class="msg err">${esc(err.message)}</div>`);
    }
  });
}
function buildMonthDayMap(list, year, month) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const mStart = `${year}-${String(month + 1).padStart(2, '0')}-01`;
  const mEnd = `${year}-${String(month + 1).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  const map = new Map();
  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    const s = ev.date || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) continue;
    const e = ev.endDate && /^\d{4}-\d{2}-\d{2}$/.test(ev.endDate) && ev.endDate >= s ? ev.endDate : s;
    const from = s < mStart ? mStart : s;
    const to = e > mEnd ? mEnd : e;
    if (from > to) continue;
    const cur = new Date(from + 'T00:00:00Z');
    const endDt = new Date(to + 'T00:00:00Z');
    let guard = 0;
    while (cur <= endDt && guard++ < 32) {
      const k = cur.toISOString().slice(0, 10);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push({ ev, idx: i });
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  return map;
}
function renderCalendarBody(paper, monthLabel, toastMsg) {
  const modalBox = document.querySelector('#calModal .cal-modal');
  if (modalBox) modalBox.classList.toggle('is-grid', calViewMode === 'grid');
  document.querySelectorAll('#calModal [data-view]').forEach(btn => {
    const active = btn.dataset.view === calViewMode;
    btn.classList.toggle('on', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const list = calEventsCache;
  const noticeHtml = toastMsg ? `<div class="cal-toast">${esc(toastMsg)}</div>` : '';

  if (calViewMode === 'list') {
    if (!list.length) {
      paper.innerHTML = `${noticeHtml}<div class="msg">${monthLabel}에 등록된 Google 일정이 없어요.</div>`;
      return;
    }
    const byDate = new Map();
    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      const k = ev.date || '날짜 없음';
      if (!byDate.has(k)) byDate.set(k, []);
      byDate.get(k).push({ ev, idx: i });
    }
    let html = noticeHtml;
    for (const [dKey, items] of byDate.entries()) {
      const dObj = new Date(dKey + 'T00:00:00');
      const dTitle = isNaN(dObj) ? dKey : `${dObj.getMonth() + 1}월 ${dObj.getDate()}일 (${'일월화수목금토'[dObj.getDay()]})`;
      html += `<div class="cal-day"><div class="cal-day-hd">${esc(dTitle)}</div>`;
      for (const { ev, idx } of items) html += calEvCardHtml(ev, idx);
      html += '</div>';
    }
    paper.innerHTML = html;
    bindCalendarEventActions(paper, paper);
    return;
  }

  // 달력 그리드 보기
  const dayMap = buildMonthDayMap(list, calYear, calMonth);
  const today = todayStr();
  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-`;
  if (!calSelectedDate || !calSelectedDate.startsWith(monthPrefix)) {
    if (today.startsWith(monthPrefix)) calSelectedDate = today;
    else {
      const firstWithEv = [...dayMap.keys()].sort()[0];
      calSelectedDate = firstWithEv || `${monthPrefix}01`;
    }
  }

  const firstOfMonth = new Date(calYear, calMonth, 1);
  const startDow = firstOfMonth.getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

  const fmtCellStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let gridHtml = noticeHtml + '<div class="cal-grid">';
  for (let w = 0; w < 7; w++) {
    const cls = w === 0 ? ' sun' : (w === 6 ? ' sat' : '');
    gridHtml += `<div class="cal-wd${cls}">${'일월화수목금토'[w]}</div>`;
  }
  for (let c = 0; c < totalCells; c++) {
    const cellDate = new Date(calYear, calMonth, 1 - startDow + c);
    const dateStr = fmtCellStr(cellDate);
    const inMonth = cellDate.getMonth() === calMonth;
    const dow = cellDate.getDay();
    const dayItems = inMonth ? (dayMap.get(dateStr) || []) : [];
    const cls = [
      'cal-cell',
      inMonth ? '' : 'muted',
      dateStr === today ? 'today' : '',
      inMonth && dateStr === calSelectedDate ? 'sel' : '',
      dow === 0 ? 'sun' : (dow === 6 ? 'sat' : ''),
    ].filter(Boolean).join(' ');

    const chips = dayItems.slice(0, 3).map(({ ev, idx }) =>
      `<button type="button" class="cal-chip${ev.allDay ? ' allday' : ''}" data-chip-date="${esc(dateStr)}" data-idx="${idx}" title="${esc(ev.summary)}">${ev.allDay ? '' : `<span class="cal-chip-t">${esc(ev.startTime || '')}</span> `}${esc(ev.summary)}</button>`
    ).join('');
    const more = dayItems.length > 3 ? `<div class="cal-more">+${dayItems.length - 3}개 더</div>` : '';

    gridHtml += `<div class="${cls}" data-cell-date="${inMonth ? esc(dateStr) : ''}">
      <div class="cal-cell-top">
        <span class="cal-cell-num">${cellDate.getDate()}</span>
        ${inMonth ? `<button type="button" class="cal-cell-add" data-add-date="${esc(dateStr)}" title="${esc(dateStr)} 일정 추가" aria-label="${esc(dateStr)} 일정 추가">+</button>` : ''}
      </div>
      <div class="cal-chips">${chips}${more}</div>
    </div>`;
  }
  gridHtml += '</div>';

  const selObj = new Date(calSelectedDate + 'T00:00:00');
  const selTitle = isNaN(selObj) ? calSelectedDate : `${selObj.getFullYear()}년 ${selObj.getMonth() + 1}월 ${selObj.getDate()}일 (${'일월화수목금토'[selObj.getDay()]})`;
  const selItems = dayMap.get(calSelectedDate) || [];
  gridHtml += `<div class="cal-detail" id="calDayDetail">
    <div class="cal-detail-hd">
      <b>${esc(selTitle)}</b>
      <button type="button" class="btn primary cal-detail-add" data-date="${esc(calSelectedDate)}">+ 이 날에 일정 추가</button>
    </div>
    ${selItems.length ? selItems.map(({ ev, idx }) => calEvCardHtml(ev, idx)).join('') : '<div class="cal-detail-empty">선택한 날짜에 등록된 일정이 없어요.</div>'}
  </div>`;

  paper.innerHTML = gridHtml;
  bindCalendarEventActions(paper, paper);

  paper.querySelectorAll('.cal-cell-add').forEach(btn => btn.onclick = (e) => {
    e.stopPropagation();
    const d = btn.dataset.addDate;
    if (d) { calSelectedDate = d; openCalendarEventForm({ date: d, endDate: d }); }
  });
  paper.querySelectorAll('.cal-detail-add').forEach(btn => btn.onclick = () => {
    const d = btn.dataset.date || calSelectedDate;
    openCalendarEventForm({ date: d, endDate: d });
  });
  paper.querySelectorAll('.cal-chip').forEach(chip => chip.onclick = (e) => {
    e.stopPropagation();
    const d = chip.dataset.chipDate;
    if (d && d !== calSelectedDate) {
      calSelectedDate = d;
      renderCalendarBody(paper, monthLabel);
      const det = document.getElementById('calDayDetail');
      if (det) det.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    const ev = calEventsCache[+chip.dataset.idx];
    if (ev) openCalendarEventForm(ev);
  });
  paper.querySelectorAll('.cal-cell[data-cell-date]').forEach(cell => cell.onclick = () => {
    const d = cell.dataset.cellDate;
    if (!d) return;
    calSelectedDate = d;
    renderCalendarBody(paper, monthLabel);
  });
}
async function openCalendar(authNotice, toastMsg) {
  closeTorahModal();
  closeFinanceModal();
  closeBookmarkModal();
  let backdrop = document.getElementById('calModal');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'calModal';
    backdrop.className = 'cal-modal-backdrop';
    backdrop.onclick = (ev) => { if (ev.target === backdrop) closeCalendarModal(); };
    document.body.appendChild(backdrop);
  }
  document.body.classList.add('modal-open');
  const start = new Date(calYear, calMonth, 1);
  const end = new Date(calYear, calMonth + 1, 1);
  const monthLabel = `${calYear}년 ${calMonth + 1}월`;
  backdrop.innerHTML = `<div class="cal-modal${calViewMode === 'grid' ? ' is-grid' : ''}" role="dialog" aria-modal="true" aria-label="Google 일정">
    <div class="cal-modal-head">
      <div><b>📅 Google 일정</b><span class="cal-acct" id="calAcct"></span></div>
      <button class="btn cal-close" id="calClose" type="button" aria-label="닫기">✕ 닫기</button>
    </div>
    <div class="cal-bar">
      <div class="cal-nav">
        <button class="btn" id="calPrev" type="button">◀ 이전 달</button>
        <b class="cal-month">${monthLabel}</b>
        <button class="btn" id="calNext" type="button">다음 달 ▶</button>
        <button class="btn" id="calToday" type="button">이번 달</button>
      </div>
      <div class="cal-tools">
        <div class="cal-view-seg" role="tablist" aria-label="보기 방식">
          <button class="btn${calViewMode === 'list' ? ' on' : ''}" type="button" data-view="list" role="tab" aria-selected="${calViewMode === 'list'}">목록</button>
          <button class="btn${calViewMode === 'grid' ? ' on' : ''}" type="button" data-view="grid" role="tab" aria-selected="${calViewMode === 'grid'}">달력</button>
        </div>
        <button class="btn primary" id="calAddBtn" type="button">+ 새 일정</button>
        <button class="btn" id="calRefresh" type="button">↻ 새로고침</button>
      </div>
    </div>
    <div class="cal-paper"><div class="msg">Google 일정을 불러오는 중…</div></div>
  </div>`;

  const shiftMonth = (delta) => {
    const d = new Date(calYear, calMonth + delta, 1);
    calYear = d.getFullYear(); calMonth = d.getMonth();
    openCalendar();
  };
  document.getElementById('calClose').onclick = closeCalendarModal;
  document.getElementById('calPrev').onclick = () => shiftMonth(-1);
  document.getElementById('calNext').onclick = () => shiftMonth(1);
  document.getElementById('calToday').onclick = () => { const n = new Date(); calYear = n.getFullYear(); calMonth = n.getMonth(); calSelectedDate = todayStr(); openCalendar(); };
  document.getElementById('calRefresh').onclick = () => openCalendar();
  const addBtn = document.getElementById('calAddBtn');
  addBtn.onclick = () => openCalendarEventForm(null);

  const paper = backdrop.querySelector('.cal-paper');
  backdrop.querySelectorAll('[data-view]').forEach(btn => btn.onclick = () => {
    const next = btn.dataset.view === 'list' ? 'list' : 'grid';
    calViewMode = next;
    try { localStorage.setItem('calViewMode', next); } catch {}
    if (!addBtn.disabled) renderCalendarBody(paper, monthLabel);
  });

  try {
    const data = authNotice
      ? { needsAuth: true, error: authNotice, events: [] }
      : await api('/api/calendar/events?' + new URLSearchParams({ timeMin: start.toISOString(), timeMax: end.toISOString() }).toString());
    if (!document.getElementById('calModal')) return;
    const acctLabel = data.calendarEmail || data.diaryEmail || '';
    if (acctLabel) {
      const acctEl = document.getElementById('calAcct');
      if (acctEl) acctEl.textContent = ' · ' + acctLabel;
    }
    if (data.needsAuth) {
      addBtn.disabled = true;
      let forceSelect = false;
      paper.innerHTML = `<div class="cal-auth">
        <h3>📅 Google Calendar 연결</h3>
        <p>${esc(data.error || 'Google Calendar 일정을 보거나 편집하려면 Google 계정 연결이 필요해요.')}</p>
        ${data.diaryEmail ? `<p class="cal-auth-acct">신부의 일기 계정(<b>${esc(data.diaryEmail)}</b>)과 동일한 계정으로 연결됩니다.</p>` : ''}
        ${googleSignInButtonHtml('Sign in with Google')}
        <div class="cover-err cal-err" id="calErr"></div>
      </div>`;
      const btn = document.getElementById('calConnectBtn');
      const errEl = document.getElementById('calErr');
      btn.onclick = async () => {
        btn.disabled = true;
        errEl.textContent = '';
        try {
          await api('/api/calendar/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ selectAccount: forceSelect }),
          });
          openCalendar();
        } catch (err) {
          forceSelect = true;
          btn.disabled = false;
          errEl.textContent = err.message;
        }
      };
      return;
    }
    calEventsCache = Array.isArray(data.events) ? data.events : [];
    renderCalendarBody(paper, monthLabel, toastMsg);
  } catch (err) {
    if (!document.getElementById('calModal')) return;
    paper.innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
  }
}
const TORAH_URL = 'https://urimdesign7.github.io/TorahPortion/';
const FINANCE_URL = 'https://urimdesign7.github.io/StewardMap/';
function closeTorahModal() {
  const modal = document.getElementById('torahModal');
  if (modal) modal.remove();
  syncModalOpenBody();
}
function openTorahModal() {
  closeCalendarModal();
  closeFinanceModal();
  closeBookmarkModal();
  let backdrop = document.getElementById('torahModal');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'torahModal';
    backdrop.className = 'cal-modal-backdrop';
    backdrop.onclick = (ev) => { if (ev.target === backdrop) closeTorahModal(); };
    document.body.appendChild(backdrop);
  }
  document.body.classList.add('modal-open');
  backdrop.innerHTML = `<div class="cal-modal torah-modal" role="dialog" aria-modal="true" aria-label="이번주 토라">
    <div class="cal-modal-head">
      <div><b>📖 이번주 토라</b></div>
      <div class="torah-head-acts">
        <a class="btn torah-ext" href="${TORAH_URL}" target="_blank" rel="noopener noreferrer">새 탭으로 열기 ↗</a>
        <button class="btn cal-close" id="torahClose" type="button" aria-label="닫기">✕ 닫기</button>
      </div>
    </div>
    <div class="torah-paper">
      <iframe class="torah-frame" src="${TORAH_URL}" title="이번주 토라" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-presentation"></iframe>
    </div>
  </div>`;
  document.getElementById('torahClose').onclick = closeTorahModal;
}
function closeFinanceModal() {
  const modal = document.getElementById('financeModal');
  if (modal) modal.remove();
  syncModalOpenBody();
}
function openFinanceModal() {
  closeCalendarModal();
  closeTorahModal();
  closeBookmarkModal();
  let backdrop = document.getElementById('financeModal');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'financeModal';
    backdrop.className = 'cal-modal-backdrop';
    backdrop.onclick = (ev) => { if (ev.target === backdrop) closeFinanceModal(); };
    document.body.appendChild(backdrop);
  }
  document.body.classList.add('modal-open');
  backdrop.innerHTML = `<div class="cal-modal finance-modal" role="dialog" aria-modal="true" aria-label="재정관리">
    <div class="cal-modal-head">
      <div><b>💰 재정관리</b></div>
      <div class="torah-head-acts">
        <a class="btn torah-ext" href="${FINANCE_URL}" target="_blank" rel="noopener noreferrer">새 탭으로 열기 ↗</a>
        <button class="btn cal-close" id="financeClose" type="button" aria-label="닫기">✕ 닫기</button>
      </div>
    </div>
    <div class="torah-paper">
      <iframe class="torah-frame" src="${FINANCE_URL}" title="재정관리" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-presentation"></iframe>
    </div>
  </div>`;
  document.getElementById('financeClose').onclick = closeFinanceModal;
}

/* ---------- 북마크 ---------- */
let bookmarksCache = [];
let bookmarksLoaded = false;
let bmEditingId = null;
let bmFormOpen = false;
let bmViewing = null;
let bmReorderTimer = null;
let bmPendingPrevOrder = null;
let bmOrderStatus = '';
let bmOrderStatusTimer = null;

function setBookmarkOrderStatus(text, autoClear) {
  bmOrderStatus = text || '';
  clearTimeout(bmOrderStatusTimer);
  const el = document.getElementById('bmOrderStatus');
  if (el) el.textContent = bmOrderStatus;
  if (autoClear && bmOrderStatus) {
    bmOrderStatusTimer = setTimeout(() => {
      if (bmOrderStatus === text) {
        bmOrderStatus = '';
        const cur = document.getElementById('bmOrderStatus');
        if (cur) cur.textContent = '';
      }
    }, 2200);
  }
}
async function flushBookmarkOrderSave() {
  if (!bmReorderTimer && !bmPendingPrevOrder) return;
  clearTimeout(bmReorderTimer);
  bmReorderTimer = null;
  const prevOrder = bmPendingPrevOrder;
  bmPendingPrevOrder = null;
  const ids = bookmarksCache.map((b) => b.id);
  setBookmarkOrderStatus('순서 저장 중…');
  try {
    const res = await api('/api/bookmarks/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!bmReorderTimer && Array.isArray(res.bookmarks)) {
      bookmarksCache = res.bookmarks;
    }
    setBookmarkOrderStatus('순서 저장됨 ✓', true);
  } catch (err) {
    if (prevOrder && !bmReorderTimer) {
      bookmarksCache = prevOrder;
      renderBookmarkModal();
    }
    setBookmarkOrderStatus('');
    const paper = document.querySelector('#bookmarkModal .bm-paper');
    if (paper) paper.insertAdjacentHTML('afterbegin', `<div class="msg err">${esc(friendlyErr(err, '순서를 저장하지 못했어요.'))}</div>`);
  }
}
function applyBookmarkOrder(nextList) {
  if (!bmPendingPrevOrder) bmPendingPrevOrder = bookmarksCache.slice();
  bookmarksCache = nextList;
  setBookmarkOrderStatus('순서 저장 중…');
  renderBookmarkModal();
  clearTimeout(bmReorderTimer);
  bmReorderTimer = setTimeout(() => { void flushBookmarkOrderSave(); }, 280);
}
function closeBookmarkModal() {
  if (bmReorderTimer || bmPendingPrevOrder) void flushBookmarkOrderSave();
  bmEditingId = null;
  bmViewing = null;
  bmOrderStatus = '';
  clearTimeout(bmOrderStatusTimer);
  const modal = document.getElementById('bookmarkModal');
  if (modal) modal.remove();
  syncModalOpenBody();
}
function normalizeBookmarkInputUrl(raw) {
  let s = String(raw || '').trim();
  if (!s || s.length > 1000) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    return u.toString();
  } catch {
    return null;
  }
}
function formatBookmarkDisplayUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
    return u.hostname.replace(/^www\./, '') + path;
  } catch {
    return rawUrl;
  }
}
function showBookmarkConfirm({ title, message, confirmLabel }) {
  return new Promise((resolve) => {
    const modal = document.querySelector('#bookmarkModal .bm-modal');
    if (!modal) return resolve(false);
    const prev = modal.querySelector('.cal-confirm-overlay');
    if (prev) prev.remove();
    const ov = document.createElement('div');
    ov.className = 'cal-confirm-overlay';
    ov.innerHTML = `<div class="cal-confirm-box" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
      <h4>${esc(title)}</h4>
      <p>${esc(message)}</p>
      <div class="cal-confirm-acts">
        <button type="button" class="btn" data-ans="no">취소</button>
        <button type="button" class="btn danger" data-ans="yes">${esc(confirmLabel)}</button>
      </div>
    </div>`;
    const finish = (val) => { ov.remove(); resolve(val); };
    ov.querySelector('[data-ans="no"]').onclick = () => finish(false);
    ov.querySelector('[data-ans="yes"]').onclick = () => finish(true);
    ov.onclick = (e) => { if (e.target === ov) finish(false); };
    modal.appendChild(ov);
    ov.querySelector('[data-ans="yes"]').focus();
  });
}
function renderBookmarkModal(toastMsg) {
  const backdrop = document.getElementById('bookmarkModal');
  if (!backdrop) return;

  if (bmViewing) {
    backdrop.innerHTML = `<div class="cal-modal torah-modal bm-modal is-viewer" role="dialog" aria-modal="true" aria-label="${esc(bmViewing.title)}">
      <div class="cal-modal-head">
        <div class="bm-viewer-title">
          <button class="btn bm-back" id="bmBackBtn" type="button">← 목록</button>
          <b>🔖 ${esc(bmViewing.title)}</b>
        </div>
        <div class="torah-head-acts">
          <a class="btn torah-ext" href="${esc(bmViewing.url)}" target="_blank" rel="noopener noreferrer">새 탭으로 열기 ↗</a>
          <button class="btn cal-close" id="bmClose" type="button" aria-label="닫기">✕ 닫기</button>
        </div>
      </div>
      <div class="torah-paper">
        <iframe class="torah-frame" src="${esc(bmViewing.url)}" title="${esc(bmViewing.title)}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-presentation"></iframe>
      </div>
      <div class="bm-viewer-foot">보안 정책으로 화면이 보이지 않는 사이트는 오른쪽 위 <b>새 탭으로 열기 ↗</b>를 눌러 주세요.</div>
    </div>`;
    document.getElementById('bmBackBtn').onclick = () => { bmViewing = null; renderBookmarkModal(); };
    document.getElementById('bmClose').onclick = closeBookmarkModal;
    return;
  }

  const editingItem = bmEditingId ? bookmarksCache.find((b) => b.id === bmEditingId) : null;
  if (bmEditingId && !editingItem) bmEditingId = null;
  const showForm = bmFormOpen || Boolean(editingItem) || (bookmarksLoaded && bookmarksCache.length === 0);
  const canReorder = bookmarksCache.length > 1;

  const listHtml = !bookmarksLoaded
    ? '<div class="msg">북마크를 불러오는 중…</div>'
    : bookmarksCache.length === 0
      ? '<div class="bm-empty">저장된 북마크가 아직 없어요.<br>자주 방문하는 링크를 위에서 추가해 두면 언제든 바로 열 수 있어요.</div>'
      : `<div class="bm-list" id="bmList">${bookmarksCache.map((b, idx) => {
          const initial = (b.title || formatBookmarkDisplayUrl(b.url) || '?').trim().slice(0, 1).toUpperCase();
          return `<div class="bm-item${bmEditingId === b.id ? ' editing' : ''}" data-bm-id="${esc(b.id)}"${canReorder ? ' draggable="true"' : ''}>
            ${canReorder ? '<span class="bm-drag" title="드래그하여 순서 변경" aria-hidden="true">⋮⋮</span>' : ''}
            <a class="bm-link" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer" title="${esc(b.url)}" draggable="false">
              <span class="bm-badge" aria-hidden="true">${esc(initial)}</span>
              <span class="bm-info">
                <span class="bm-title">${esc(b.title)} <span class="bm-ext-ico" aria-hidden="true">↗</span></span>
                <span class="bm-url">${esc(formatBookmarkDisplayUrl(b.url))}</span>
              </span>
            </a>
            <div class="bm-acts">
              <button type="button" class="btn bm-ico-btn" data-bm-act="popup" data-id="${esc(b.id)}" title="팝업으로 열기" aria-label="${esc(b.title)} 팝업으로 열기">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/></svg>
              </button>
              <button type="button" class="btn bm-ico-btn" data-bm-act="edit" data-id="${esc(b.id)}" title="수정" aria-label="${esc(b.title)} 수정">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
              <button type="button" class="btn danger bm-ico-btn" data-bm-act="del" data-id="${esc(b.id)}" title="삭제" aria-label="${esc(b.title)} 삭제">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>
            </div>
          </div>`;
        }).join('')}</div>`;

  backdrop.innerHTML = `<div class="cal-modal bm-modal" role="dialog" aria-modal="true" aria-label="북마크">
    <div class="cal-modal-head">
      <div class="bm-head-left">
        <b>🔖 북마크</b>${bookmarksCache.length ? `<span class="bm-count">${bookmarksCache.length}</span>` : ''}
        <span class="bm-order-status" id="bmOrderStatus">${esc(bmOrderStatus)}</span>
      </div>
      <div class="torah-head-acts">
        <button class="btn primary bm-add-toggle" id="bmAddToggle" type="button">${showForm && !editingItem ? '입력 닫기' : '+ 링크 추가'}</button>
        <button class="btn cal-close" id="bmClose" type="button" aria-label="닫기">✕ 닫기</button>
      </div>
    </div>
    <div class="cal-paper bm-paper">
      ${toastMsg ? `<div class="cal-toast">${esc(toastMsg)}</div>` : ''}
      ${showForm ? `<form class="bm-form" id="bmForm">
        <div class="bm-form-title">${editingItem ? '✏️ 북마크 수정' : '🔗 새 북마크 추가'}</div>
        <div class="bm-form-grid">
          <div class="cfield"><label for="bmTitle">이름</label><input type="text" id="bmTitle" maxlength="100" placeholder="예: 성경사전, 교회 홈페이지 (선택)" value="${esc(editingItem ? editingItem.title : '')}"></div>
          <div class="cfield"><label for="bmUrl">링크</label><input type="text" id="bmUrl" maxlength="1000" required placeholder="https://example.com" value="${esc(editingItem ? editingItem.url : '')}"></div>
        </div>
        <div class="bm-form-acts">
          <button type="submit" class="btn primary" id="bmSaveBtn">${editingItem ? '수정 저장' : '북마크 추가'}</button>
          ${(editingItem || bookmarksCache.length > 0) ? '<button type="button" class="btn" id="bmCancelBtn">취소</button>' : ''}
          <span class="bm-form-err" id="bmErr"></span>
        </div>
      </form>` : ''}
      ${listHtml}
      ${canReorder ? '<div class="bm-order-hint">카드를 드래그해서 북마크 순서를 바꿀 수 있어요.</div>' : ''}
    </div>
  </div>`;

  document.getElementById('bmClose').onclick = closeBookmarkModal;
  document.getElementById('bmAddToggle').onclick = () => {
    if (editingItem) {
      bmEditingId = null;
      bmFormOpen = true;
    } else {
      bmFormOpen = !showForm;
    }
    renderBookmarkModal();
    if (bmFormOpen) document.getElementById('bmUrl')?.focus();
  };

  const form = document.getElementById('bmForm');
  if (form) {
    const titleIn = document.getElementById('bmTitle');
    const urlIn = document.getElementById('bmUrl');
    const errEl = document.getElementById('bmErr');
    const saveBtn = document.getElementById('bmSaveBtn');
    const cancelBtn = document.getElementById('bmCancelBtn');
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        bmEditingId = null;
        bmFormOpen = false;
        renderBookmarkModal();
      };
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      const normalized = normalizeBookmarkInputUrl(urlIn.value);
      if (!normalized) {
        errEl.textContent = '올바른 웹 주소(http:// 또는 https://)를 입력해 주세요.';
        urlIn.focus();
        return;
      }
      const titleVal = titleIn.value.trim();
      saveBtn.disabled = true;
      saveBtn.textContent = '저장 중…';
      try {
        await flushBookmarkOrderSave();
        const endpoint = editingItem ? '/api/bookmarks/' + encodeURIComponent(editingItem.id) : '/api/bookmarks';
        const method = editingItem ? 'PUT' : 'POST';
        const res = await api(endpoint, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: titleVal, url: normalized }),
        });
        bookmarksCache = Array.isArray(res.bookmarks) ? res.bookmarks : bookmarksCache;
        bookmarksLoaded = true;
        const wasEdit = Boolean(editingItem);
        bmEditingId = null;
        bmFormOpen = false;
        renderBookmarkModal(wasEdit ? '북마크가 수정되었어요.' : '새 북마크가 추가되었어요.');
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.textContent = editingItem ? '수정 저장' : '북마크 추가';
        errEl.textContent = friendlyErr(err, '북마크를 저장하지 못했어요.');
      }
    };
  }

  backdrop.querySelectorAll('[data-bm-act]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.id;
      const act = btn.dataset.bmAct;
      const idx = bookmarksCache.findIndex((b) => b.id === id);
      if (idx === -1) return;
      const item = bookmarksCache[idx];
      if (act === 'popup') {
        if (bmReorderTimer || bmPendingPrevOrder) void flushBookmarkOrderSave();
        bmViewing = item;
        renderBookmarkModal();
        return;
      }
      if (act === 'edit') {
        bmEditingId = item.id;
        bmFormOpen = true;
        renderBookmarkModal();
        document.getElementById('bmTitle')?.focus();
        return;
      }
      if (act === 'del') {
        const ok = await showBookmarkConfirm({
          title: '북마크 삭제',
          message: `"${item.title}" 북마크를 삭제할까요?`,
          confirmLabel: '삭제',
        });
        if (!ok) return;
        try {
          await flushBookmarkOrderSave();
          const res = await api('/api/bookmarks/' + encodeURIComponent(item.id), { method: 'DELETE' });
          bookmarksCache = Array.isArray(res.bookmarks) ? res.bookmarks : bookmarksCache.filter((b) => b.id !== item.id);
          if (bmEditingId === item.id) bmEditingId = null;
          renderBookmarkModal('북마크가 삭제되었어요.');
        } catch (err) {
          const paper = backdrop.querySelector('.bm-paper');
          if (paper) paper.insertAdjacentHTML('afterbegin', `<div class="msg err">${esc(friendlyErr(err, '삭제에 실패했어요.'))}</div>`);
        }
      }
    };
  });

  if (canReorder) {
    let dragId = null;
    const listEl = document.getElementById('bmList');
    const clearDragIndicators = () => {
      listEl?.querySelectorAll('.bm-item').forEach((el) => {
        el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
      });
    };
    listEl?.querySelectorAll('.bm-item').forEach((row) => {
      row.addEventListener('dragstart', (ev) => {
        if (ev.target && ev.target.closest('button')) {
          ev.preventDefault();
          return;
        }
        dragId = row.dataset.bmId || null;
        if (!dragId) return;
        row.classList.add('dragging');
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', dragId);
        }
      });
      row.addEventListener('dragover', (ev) => {
        if (!dragId || row.dataset.bmId === dragId) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        const rect = row.getBoundingClientRect();
        const isTwoCol = window.innerWidth > 600;
        const isBefore = isTwoCol
          ? ev.clientX < rect.left + rect.width / 2
          : ev.clientY < rect.top + rect.height / 2;
        listEl.querySelectorAll('.bm-item').forEach((el) => {
          if (el !== row) el.classList.remove('drag-over-top', 'drag-over-bottom');
        });
        row.classList.toggle('drag-over-top', isBefore);
        row.classList.toggle('drag-over-bottom', !isBefore);
      });
      row.addEventListener('dragleave', () => {
        row.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      row.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const targetId = row.dataset.bmId;
        const rect = row.getBoundingClientRect();
        const isTwoCol = window.innerWidth > 600;
        const insertBefore = isTwoCol
          ? ev.clientX < rect.left + rect.width / 2
          : ev.clientY < rect.top + rect.height / 2;
        const fromId = dragId || ev.dataTransfer?.getData('text/plain');
        dragId = null;
        clearDragIndicators();
        if (!fromId || !targetId || fromId === targetId) return;
        const fromIdx = bookmarksCache.findIndex((b) => b.id === fromId);
        if (fromIdx === -1) return;
        const nextList = bookmarksCache.slice();
        const [moved] = nextList.splice(fromIdx, 1);
        let toIdx = nextList.findIndex((b) => b.id === targetId);
        if (toIdx === -1) return;
        if (!insertBefore) toIdx += 1;
        nextList.splice(toIdx, 0, moved);
        if (nextList.every((b, i) => b.id === bookmarksCache[i]?.id)) return;
        applyBookmarkOrder(nextList);
      });
      row.addEventListener('dragend', () => {
        dragId = null;
        clearDragIndicators();
      });
    });
  }
}
async function openBookmarkModal() {
  closeCalendarModal();
  closeTorahModal();
  closeFinanceModal();
  bmViewing = null;
  let backdrop = document.getElementById('bookmarkModal');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'bookmarkModal';
    backdrop.className = 'cal-modal-backdrop';
    backdrop.onclick = (ev) => { if (ev.target === backdrop) closeBookmarkModal(); };
    document.body.appendChild(backdrop);
  }
  document.body.classList.add('modal-open');
  renderBookmarkModal();
  try {
    const data = await api('/api/bookmarks');
    if (!document.getElementById('bookmarkModal')) return;
    bookmarksCache = Array.isArray(data.bookmarks) ? data.bookmarks : [];
    bookmarksLoaded = true;
    renderBookmarkModal();
  } catch (err) {
    if (!document.getElementById('bookmarkModal')) return;
    const paper = backdrop.querySelector('.bm-paper');
    if (paper) paper.innerHTML = `<div class="msg err">${esc(friendlyErr(err, '북마크를 불러오지 못했어요.'))}</div>`;
  }
}

document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  if (document.getElementById('calModal')) closeCalendarModal();
  if (document.getElementById('torahModal')) closeTorahModal();
  if (document.getElementById('financeModal')) closeFinanceModal();
  if (document.getElementById('bookmarkModal')) closeBookmarkModal();
});

async function route() {
  const h = location.hash;
  if (h === '#/calendar') { location.replace('#/list'); openCalendar(); return; }
  const m = h.match(/^#\/e\/([0-9a-f-]+)/i);
  if (m) return openEntry(m[1]);
  if (h === '#/list') { if (entries.length) return renderList('current'); await loadList(); return; }
  // 첫 화면: 왼쪽에 최근 일기, 오른쪽에 목록이 있는 펼침 화면
  location.replace('#/list');
}
$search.addEventListener('input', () => { closeCalendarModal(); closeTorahModal(); closeFinanceModal(); closeBookmarkModal(); if (location.hash !== '#/list') location.hash = '#/list'; else renderList(); });
document.getElementById('write').onclick = () => { closeCalendarModal(); closeTorahModal(); closeFinanceModal(); closeBookmarkModal(); startCompose(); };
document.getElementById('calendarBtn').onclick = () => openCalendar();
document.getElementById('torahBtn').onclick = () => openTorahModal();
document.getElementById('financeBtn').onclick = () => openFinanceModal();
document.getElementById('bookmarkBtn').onclick = () => openBookmarkModal();
document.querySelector('.brand').addEventListener('click', async (e) => { // 제목을 누르면 ↻ 새로 불러오기 때와 같은 목록 펼침 화면 (로컬 DB 기준)
  e.preventDefault();
  closeCalendarModal();
  closeTorahModal();
  closeFinanceModal();
  closeBookmarkModal();
  composing = false; editId = null; spreadId = null; composeDraft = null; entries = [];
  if (location.hash !== '#/list') location.hash = '#/list'; // route()가 목록을 불러와 그린다
  else await loadList();
});
document.getElementById('logout').onclick = logout;
window.addEventListener('hashchange', () => { if (!document.body.classList.contains('locked')) route(); });
(async function boot() {
  if (!window.__staticApi) {
    await new Promise((resolve) => {
      window.__resolveStaticApiReady = resolve;
    });
  }
  let st = { authed: false };
  try { st = await api('/api/auth'); } catch {}
  initCustomScrollbars();
  if (st.authed) route(); else showLogin();
})();

function initCustomScrollbars() {
  if (document.documentElement.classList.contains('custom-scroll')) return;
  document.documentElement.classList.add('custom-scroll');

  const mkTrack = (cls) => {
    const track = document.createElement('div');
    track.className = 'cscroll-track ' + cls;
    track.style.display = 'none';
    const thumb = document.createElement('div');
    thumb.className = 'cscroll-thumb';
    track.appendChild(thumb);
    document.body.appendChild(track);
    return { track, thumb, timer: 0 };
  };

  const pageBar = mkTrack('page-scroll');
  const lpBar = mkTrack('lp-scroll');

  const pulse = (bar) => {
    bar.track.classList.add('active');
    clearTimeout(bar.timer);
    bar.timer = setTimeout(() => bar.track.classList.remove('active'), 900);
  };

  const bindDrag = (bar, getMetrics, setScroll) => {
    let dragging = false, startY = 0, startTop = 0;
    bar.thumb.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      dragging = true;
      startY = ev.clientY;
      startTop = parseFloat(bar.thumb.style.top || '0') || 0;
      bar.track.classList.add('active');
      bar.thumb.setPointerCapture?.(ev.pointerId);
    });
    const onMove = (ev) => {
      if (!dragging) return;
      const m = getMetrics();
      if (!m || m.maxScroll <= 0) return;
      const nextTop = Math.min(m.maxThumbTop, Math.max(0, startTop + (ev.clientY - startY)));
      setScroll((nextTop / m.maxThumbTop) * m.maxScroll);
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      pulse(bar);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    bar.track.addEventListener('pointerdown', (ev) => {
      if (ev.target === bar.thumb) return;
      const m = getMetrics();
      if (!m || m.maxScroll <= 0) return;
      const r = bar.track.getBoundingClientRect();
      const targetTop = Math.min(m.maxThumbTop, Math.max(0, ev.clientY - r.top - m.thumbH / 2));
      setScroll((targetTop / m.maxThumbTop) * m.maxScroll);
      pulse(bar);
    });
  };

  const calcMetrics = (trackH, viewH, scrollH) => {
    const maxScroll = Math.max(0, scrollH - viewH);
    if (maxScroll <= 2 || trackH <= 24) return null;
    const normalThumb = trackH * (viewH / scrollH);
    const thumbH = Math.min(Math.max(16, trackH - 12), Math.max(18, Math.round(normalThumb * 0.1)));
    const maxThumbTop = Math.max(1, trackH - thumbH);
    return { maxScroll, thumbH, maxThumbTop };
  };

  const getPageMetrics = () => {
    const topEl = document.querySelector('.top');
    const topOff = Math.max(8, Math.round((topEl ? topEl.getBoundingClientRect().bottom : 58) + 4));
    pageBar.track.style.top = topOff + 'px';
    pageBar.track.style.bottom = '8px';
    pageBar.track.style.right = '3px';
    const trackH = window.innerHeight - topOff - 8;
    return calcMetrics(trackH, window.innerHeight, document.documentElement.scrollHeight);
  };

  const getLpMetrics = () => {
    const lp = document.getElementById('leftpage');
    if (!lp) return null;
    lp.classList.add('custom-scroll');
    if (!lp._csBound) {
      lp._csBound = true;
      lp.addEventListener('scroll', () => { pulse(lpBar); scheduleSync(); }, { passive: true });
    }
    const r = lp.getBoundingClientRect();
    if (r.width < 10 || r.height < 40) return null;
    const trackH = Math.max(20, Math.round(r.height - 12));
    lpBar.track.style.top = Math.max(4, Math.round(r.top + 6)) + 'px';
    lpBar.track.style.height = trackH + 'px';
    lpBar.track.style.left = Math.round(r.right - 16) + 'px';
    return calcMetrics(trackH, lp.clientHeight, lp.scrollHeight);
  };

  const applyBar = (bar, m, scrollTop) => {
    if (!m) { bar.track.style.display = 'none'; return; }
    bar.track.style.display = 'block';
    const top = Math.min(m.maxThumbTop, Math.max(0, (scrollTop / m.maxScroll) * m.maxThumbTop));
    bar.thumb.style.height = m.thumbH + 'px';
    bar.thumb.style.top = top + 'px';
  };

  const syncAll = () => {
    applyBar(pageBar, getPageMetrics(), window.scrollY || document.documentElement.scrollTop || 0);
    const lp = document.getElementById('leftpage');
    applyBar(lpBar, getLpMetrics(), lp ? lp.scrollTop : 0);
  };

  let raf = 0;
  function scheduleSync() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; syncAll(); });
  }

  bindDrag(pageBar, getPageMetrics, (y) => window.scrollTo(0, y));
  bindDrag(lpBar, getLpMetrics, (y) => { const lp = document.getElementById('leftpage'); if (lp) lp.scrollTop = y; });

  window.addEventListener('scroll', () => { pulse(pageBar); scheduleSync(); }, { passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });
  new MutationObserver(scheduleSync).observe($app, { childList: true, subtree: true });
  new ResizeObserver(scheduleSync).observe(document.body);
  scheduleSync();
}
