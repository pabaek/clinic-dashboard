/* 원장 경영 관리 v3.0.1 — GitHub Pages PWA ↔ Apps Script JSON API 브릿지
 * - 세션 토큰은 JS 메모리만 사용 (localStorage·쿠키·SW 캐시 저장 금지)
 * - 모든 동적 텍스트는 escHtml()/textContent로만 주입 (XSS 방지)
 * - GIS 1회용 챌린지 + SHA-256(apiUrl|challenge) nonce 바인딩 로그인 (실패 시 새 챌린지 재발급)
 * - SESSION_EXPIRED 시 동일 병원·동일 계정으로 재로그인된 경우에만 실패 요청 자동 재전송
 */
(function () {
  const APP_PREFIX = 'clinic-dashboard-admin:';
  const CLIENT_ID = '902136624346-dhppvosjoigdor3oambsim5sm97e0e59.apps.googleusercontent.com';
  const API_VER = '3.0.0';
  const CUR_VER = 'v4.1.1';
  const cmpVer = (a, b) => {
    const pa = String(a || '').replace(/^v/i, '').split('.').map(Number);
    const pb = String(b || '').replace(/^v/i, '').split('.').map(Number);
    for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
    return 0;
  };
  const API_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  let SESSION_TOKEN = '';
  let SESSION_USER = null;
  let DEMO_MODE = false;
  let REAUTH_PROMISE = null;
  // 메모리 읽기 캐시 (45초 TTL · 세대/URL/계정 고정 · 만료 세션 차단 · 쓰기/로그아웃/force:true 시 즉시 비움)
  const READ_CACHE_ACTIONS = { getAdminData: 45000, getHr: 45000, getFin: 45000, getCostData: 45000, getMarket: 45000 };
  const MEM_CACHE = new Map();
  let CACHE_GEN = 0;
  function clearMemCache() { CACHE_GEN++; MEM_CACHE.clear(); }
  function resetAppGlobals() {
    clearMemCache();
    try { if (typeof LAST !== 'undefined') LAST = null; } catch (e) {}
    try { if (typeof H !== 'undefined') H = null; } catch (e) {}
    try { if (typeof F !== 'undefined') F = null; } catch (e) {}
    try { if (typeof C !== 'undefined') C = null; } catch (e) {}
    try { if (typeof M !== 'undefined') M = null; } catch (e) {}
  }
  function memCacheKey(url, email, action, payload) {
    let norm = '';
    if (action === 'getHr' || action === 'getFin') norm = String(typeof payload === 'string' ? payload : ((payload && payload.ym) || ''));
    else if (payload && typeof payload === 'object') { const c = Object.assign({}, payload); delete c.force; norm = Object.keys(c).length ? JSON.stringify(c) : ''; }
    else if (payload != null) norm = String(payload);
    return url + '|' + email + '|' + action + '|' + norm;
  }

  const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lsGet = k => { try { return localStorage.getItem(APP_PREFIX + k) || ''; } catch (e) { return ''; } };
  const lsSet = (k, v) => { try { if (v) localStorage.setItem(APP_PREFIX + k, v); else localStorage.removeItem(APP_PREFIX + k); } catch (e) {} };

  function getApiUrl() { return lsGet('apiUrl'); }

  function parseHashApi() {
    const h = String(location.hash || '');
    const m = h.match(/[#&]api=([^&]+)/);
    if (!m) return;
    let url = '';
    try { url = decodeURIComponent(m[1]).trim().replace(/\/+$/, ''); } catch (e) {}
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (!API_RE.test(url)) {
      alert('올바른 Google Apps Script /exec 주소가 아니에요.');
      return;
    }
    const prev = getApiUrl();
    if (prev && prev !== url) {
      if (!confirm('이미 연결된 병원 주소가 있어요. 새 병원 주소로 바꿀까요?\n\n' + url)) return;
    }
    lsSet('apiUrl', url);
    SESSION_TOKEN = '';
    SESSION_USER = null;
    DEMO_MODE = false;
  }
  parseHashApi();

  if (!getApiUrl()) DEMO_MODE = true;

  async function sha256Hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function makeReqId() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  async function postApi(action, payload, extra) {
    const url = getApiUrl();
    if (!url || !API_RE.test(url)) throw new Error('병원 API 주소가 설정되지 않았어요.');
    const body = Object.assign({
      action: action,
      apiVer: API_VER,
      requestId: makeReqId(),
      sessionToken: SESSION_TOKEN,
      payload: payload
    }, extra || {});
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      cache: 'no-store'
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) {
      throw new Error('서버 응답을 해석하지 못했어요. API 주소와 배포 상태를 확인해 주세요.');
    }
    return json;
  }

  function loadGisScript() {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Google 로그인 스크립트를 불러오지 못했어요.'));
      document.head.appendChild(s);
    });
  }

  function ensureModalRoot() {
    let el = document.getElementById('v3AuthModal');
    if (el) return el;
    const st = document.createElement('style');
    st.textContent = `
      .v3-bar{background:#1f2937;color:#fff;font-size:13px;padding:8px 14px;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
      .v3-bar button,.v3-bar a{background:rgba(255,255,255,.15);color:#fff;border:1px solid rgba(255,255,255,.28);border-radius:7px;padding:4px 10px;font-size:12px;cursor:pointer;text-decoration:none}
      .v3-modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:none;align-items:center;justify-content:center;padding:18px}
      .v3-modal{background:var(--surface-1,#fff);color:var(--text-primary,#191919);border:1px solid var(--line,#e6e3de);border-radius:14px;max-width:430px;width:100%;padding:22px;box-shadow:0 12px 36px rgba(0,0,0,.22)}
      .v3-modal h3{margin:0 0 8px;font-size:17px}.v3-modal p{margin:0 0 12px;font-size:13px;color:var(--text-secondary,#666);line-height:1.55}
      .v3-modal input{width:100%;padding:8px 10px;border:1px solid var(--line,#ddd);border-radius:8px;font-size:13px;margin-bottom:10px;background:var(--surface-1,#fff);color:var(--text-primary,#191919)}
      .v3-modal .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
      .v3-err{color:#c0392b;font-size:12.5px;margin:8px 0 0;min-height:16px}
      .v3-gis{margin:12px 0;min-height:44px;display:flex;justify-content:center}
    `;
    document.head.appendChild(st);
    el = document.createElement('div');
    el.id = 'v3AuthModal';
    el.className = 'v3-modal-bg';
    document.body.appendChild(el);
    return el;
  }

  function renderTopBar() {
    let bar = document.getElementById('v3TopBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'v3TopBar';
      bar.className = 'v3-bar';
      document.body.insertBefore(bar, document.body.firstChild);
    }
    const url = getApiUrl();
    bar.style.display = 'flex';
    if (DEMO_MODE) {
      bar.innerHTML = '<span><b>견본 체험 모드</b> · 샘플의원의 지어낸 데이터예요 (저장되지 않아요)</span>'
        + '<button id="v3BtnConnect">' + (url ? '내 병원 로그인' : '내 병원 연결') + '</button>'
        + '<a href="../staff/">직원 입력 보기</a>';
      document.getElementById('v3BtnConnect').onclick = () => openAuthModal({ mode: url ? 'login' : 'connect', cancellable: true }).catch(() => {});
    } else if (SESSION_USER) {
      bar.innerHTML = '<span>실제 병원 연결됨 · <b>' + escHtml(SESSION_USER.email) + '</b> (' + escHtml(SESSION_USER.roleLabel) + ')</span>'
        + '<button id="v3BtnSwitch">병원 주소 변경</button>'
        + '<button id="v3BtnLogout">로그아웃</button>';
      document.getElementById('v3BtnSwitch').onclick = () => openAuthModal({ mode: 'connect', cancellable: true }).catch(() => {});
      document.getElementById('v3BtnLogout').onclick = () => {
        SESSION_TOKEN = ''; SESSION_USER = null; resetAppGlobals(); renderTopBar();
        openAuthModal({ mode: 'login', cancellable: true }).catch(() => {});
      };
    } else {
      // 미로그인 상태에서도 항상 로그인/변경/견본 버튼 노출
      bar.innerHTML = '<span>실제 병원 연결됨 · 로그인 필요</span>'
        + '<button id="v3BtnLoginNow">구글 로그인</button>'
        + '<button id="v3BtnSwitch">병원 주소 변경</button>'
        + '<button id="v3BtnDemoNow">견본 체험</button>';
      document.getElementById('v3BtnLoginNow').onclick = () => openAuthModal({ mode: 'login', cancellable: true }).then(r => { if (r && !r.demo && typeof load === 'function') load(); }).catch(() => {});
      document.getElementById('v3BtnSwitch').onclick = () => openAuthModal({ mode: 'connect', cancellable: true }).catch(() => {});
      document.getElementById('v3BtnDemoNow').onclick = () => { DEMO_MODE = true; renderTopBar(); if (typeof load === 'function') load(); };
    }
  }

  function openAuthModal(opts) {
    if (REAUTH_PROMISE) return REAUTH_PROMISE;
    const p = new Promise((resolve, reject) => {
      const bg = ensureModalRoot();
      const mode = (opts && opts.mode) || (getApiUrl() ? 'login' : 'connect');
      const isReauth = !!(opts && opts.reauth);
      bg.style.display = 'flex';

      const drawConnect = (errText) => {
        bg.innerHTML = '<div class="v3-modal"><h3>내 병원 연결 또는 견본 체험</h3>'
          + '<p>내 병원 Apps Script 주소(<code>/exec</code>)를 연결해 구글 로그인하거나, 아직 연결 전이라면 로그인 없이 <b>샘플의원 견본</b>으로 먼저 둘러볼 수 있어요.</p>'
          + '<input id="v3UrlInp" type="url" placeholder="https://script.google.com/macros/s/.../exec">'
          + '<div class="v3-err" id="v3ModalErr"></div>'
          + '<div class="row">'
          + '<button class="btn pri" id="v3UrlSave">연결하고 구글 로그인</button>'
          + '<button class="btn" id="v3UseDemo">견본 미리보기 (로그인 불필요)</button>'
          + (opts && opts.cancellable ? '<button class="btn" id="v3Close">닫기</button>' : '')
          + '</div></div>';
        document.getElementById('v3UrlInp').value = getApiUrl();
        document.getElementById('v3ModalErr').textContent = errText || '';
        document.getElementById('v3UrlSave').onclick = () => {
          const v = String(document.getElementById('v3UrlInp').value || '').trim().replace(/\/+$/, '');
          if (!API_RE.test(v)) {
            document.getElementById('v3ModalErr').textContent = '올바른 https://script.google.com/macros/s/.../exec 주소가 아니에요.';
            return;
          }
          lsSet('apiUrl', v);
          SESSION_TOKEN = '';
          SESSION_USER = null;
          DEMO_MODE = false;
          resetAppGlobals();
          renderTopBar();
          drawLogin();
        };
        document.getElementById('v3UseDemo').onclick = () => {
          DEMO_MODE = true; SESSION_TOKEN = ''; SESSION_USER = null; resetAppGlobals();
          bg.style.display = 'none'; renderTopBar();
          resolve({ demo: true });
          if (typeof load === 'function') load();
        };
        if (document.getElementById('v3Close')) {
          document.getElementById('v3Close').onclick = () => { bg.style.display = 'none'; renderTopBar(); reject(new Error('로그인이 취소됐어요.')); };
        }
      };

      const drawLogin = async (errText, errCode) => {
        const isDenied = errCode === 'FORBIDDEN';
        bg.innerHTML = '<div class="v3-modal"><h3>' + (isReauth ? '세션이 만료됐어요 — 다시 로그인' : isDenied ? '접근 권한이 없는 계정이에요' : '병원 경영 관리 구글 로그인') + '</h3>'
          + '<p>' + (isReauth ? '작성하던 화면과 입력값은 유지돼요. 같은 계정으로 다시 로그인하면 요청을 이어서 처리해요.' : isDenied ? '권한이 등록된 다른 구글 계정으로 로그인하거나, 원장님께 권한 추가를 요청해 주세요. 권한이 없어도 아래 버튼으로 <b>샘플의원 견본 화면</b>을 바로 미리 볼 수 있어요.' : '허용된 원장·관리자·편집·보기 전용 구글 계정으로 로그인해 주세요. 아직 권한 등록 전이라면 아래 견본 미리보기로 화면을 먼저 체험할 수 있어요.') + '</p>'
          + (isDenied ? '<div style="margin:0 0 10px"><button class="btn pri" id="v3GoDemoHero" style="width:100%">샘플의원 견본 미리보기</button></div>' : '')
          + '<div class="v3-gis" id="v3GisBox">로그인 버튼 준비 중…</div>'
          + '<div class="v3-err" id="v3ModalErr"></div>'
          + '<div class="row">'
          + '<button class="btn sm" id="v3RetryCh">새로고침</button>'
          + '<button class="btn sm" id="v3ChgUrl">병원 주소 변경</button>'
          + (!isDenied ? '<button class="btn sm" id="v3GoDemo">견본 미리보기</button>' : '')
          + (opts && opts.cancellable ? '<button class="btn sm" id="v3Close2">닫기</button>' : '')
          + '</div></div>';
        document.getElementById('v3ModalErr').textContent = errText || '';
        document.getElementById('v3RetryCh').onclick = () => drawLogin();
        document.getElementById('v3ChgUrl').onclick = () => drawConnect();
        const goDemoFn = () => {
          DEMO_MODE = true; SESSION_TOKEN = ''; SESSION_USER = null;
          bg.style.display = 'none'; renderTopBar();
          resolve({ demo: true });
          if (typeof load === 'function') load();
        };
        if (document.getElementById('v3GoDemo')) document.getElementById('v3GoDemo').onclick = goDemoFn;
        if (document.getElementById('v3GoDemoHero')) document.getElementById('v3GoDemoHero').onclick = goDemoFn;
        if (document.getElementById('v3Close2')) {
          document.getElementById('v3Close2').onclick = () => { bg.style.display = 'none'; renderTopBar(); reject(new Error('로그인이 취소됐어요.')); };
        }
        try {
          const curUrl = getApiUrl();
          const [, chRes] = await Promise.all([loadGisScript(), postApi('authChallenge', {})]);
          if (!chRes.ok || !chRes.data || !chRes.data.challenge) {
            throw new Error(chRes.error || '로그인 챌린지를 받지 못했어요.');
          }
          const challenge = chRes.data.challenge;
          const clientId = chRes.data.clientId || CLIENT_ID;
          const nonce = await sha256Hex(curUrl + '|' + challenge);
          const box = document.getElementById('v3GisBox');
          if (!box) return;
          box.innerHTML = '';
          window.google.accounts.id.initialize({
            client_id: clientId,
            nonce: nonce,
            callback: async (resp) => {
              try {
                document.getElementById('v3ModalErr').textContent = '권한 확인 중…';
                const loginRes = await postApi('authLogin', { idToken: resp.credential, challenge: challenge });
                if (!loginRes.ok) {
                  // 실패 시 1회용 챌린지는 이미 소모되었으므로 새 챌린지·GIS 버튼 즉시 재발급
                  drawLogin(loginRes.error || '로그인에 실패했어요. 다시 시도해 주세요.', loginRes.code);
                  return;
                }
                SESSION_TOKEN = loginRes.data.sessionToken;
                SESSION_USER = loginRes.data;
                DEMO_MODE = false;
                bg.style.display = 'none';
                renderTopBar();
                resolve(Object.assign({ apiUrl: curUrl }, loginRes.data));
              } catch (e) {
                drawLogin(e.message || String(e));
              }
            }
          });
          window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', width: 280 });
        } catch (e) {
          const errEl = document.getElementById('v3ModalErr');
          if (errEl) errEl.textContent = e.message || String(e);
        }
      };

      if (mode === 'connect') drawConnect(); else drawLogin();
    }).finally(() => { REAUTH_PROMISE = null; });
    REAUTH_PROMISE = p;
    return p;
  }

  async function invokeServer(action, payload) {
    if (DEMO_MODE) {
      const demoFn = window.__V3_DEMO_HANDLER__;
      if (typeof demoFn === 'function') return demoFn(action, payload);
      throw new Error('견본 데이터를 불러오지 못했어요.');
    }
    const origUrl = getApiUrl();
    const origEmail = SESSION_USER ? SESSION_USER.email : '';
    if (!SESSION_TOKEN) {
      const r = await openAuthModal({ mode: 'login', reauth: false, cancellable: true });
      if (r && r.demo) return invokeServer(action, payload);
      if (origUrl && getApiUrl() !== origUrl) {
        if (typeof load === 'function') load();
        throw new Error('병원 주소가 바뀌어 이전 요청을 중단했어요. 화면을 확인한 뒤 다시 실행해 주세요.');
      }
    }
    const forceBypass = !!(payload && typeof payload === 'object' && payload.force);
    const cacheTtl = READ_CACHE_ACTIONS[action] || 0;
    const isSessionValid = !!(SESSION_TOKEN && SESSION_USER && Number(SESSION_USER.exp || 0) > Date.now() + 5000);
    if (forceBypass) clearMemCache();
    // 요청 시작 시점의 URL·계정·토큰·세대·캐시키를 고정 (지연 응답의 교차 병원/계정 오염 차단)
    const reqUrl = getApiUrl();
    const reqEmail = SESSION_USER ? SESSION_USER.email : '';
    const reqToken = SESSION_TOKEN;
    const reqGen = CACHE_GEN;
    const reqCacheKey = cacheTtl ? memCacheKey(reqUrl, reqEmail, action, payload) : '';
    if (cacheTtl && !forceBypass && isSessionValid) {
      const hit = MEM_CACHE.get(reqCacheKey);
      if (hit && Date.now() - hit.at < cacheTtl) return JSON.parse(JSON.stringify(hit.data));
    }
    const reqId = makeReqId();
    let res = await postApi(action, payload, { requestId: reqId });
    if (!res.ok && res.code === 'SESSION_EXPIRED') {
      SESSION_TOKEN = ''; clearMemCache();
      renderTopBar();
      const r = await openAuthModal({ mode: 'login', reauth: true, cancellable: true });
      if (r && r.demo) return invokeServer(action, payload);
      // 재로그인 중 병원 주소나 계정이 바뀌었으면 기존 쓰기 요청 자동 재전송 금지
      if ((origUrl && getApiUrl() !== origUrl) || (origEmail && r && r.email && r.email !== origEmail)) {
        if (typeof load === 'function') load();
        throw new Error('로그인 계정 또는 병원 주소가 바뀌어 이전 요청을 중단했어요. 화면을 확인한 뒤 다시 실행해 주세요.');
      }
      res = await postApi(action, payload, { requestId: reqId });
    }
    if (!res.ok) {
      renderTopBar();
      throw new Error(res.error || '요청을 처리하지 못했어요 (' + (res.code || 'ERROR') + ')');
    }
    // 응답 도착 시점 컨텍스트 검증: 병원/계정/모드가 바뀌었으면 폐기
    if (DEMO_MODE || getApiUrl() !== reqUrl || (SESSION_USER ? SESSION_USER.email : '') !== reqEmail) {
      throw new Error('계정 또는 병원 연결이 바뀌어 이전 응답을 반영하지 않았어요.');
    }
    if (cacheTtl) {
      if (CACHE_GEN === reqGen && SESSION_TOKEN === reqToken && Number((SESSION_USER && SESSION_USER.exp) || 0) > Date.now() + 5000) {
        MEM_CACHE.set(reqCacheKey, { at: Date.now(), data: res.data });
      }
    } else if (action !== 'getAppVersion' && action !== 'getClinicSettings' && action !== 'getAdminAccessList' && action !== 'getStaffDevices' && action !== 'auditDriveSharing') {
      clearMemCache();
    }
    return res.data;
  }

  window.google = window.google || {};
  window.google.script = {
    run: new Proxy({}, {
      get: function (_, prop) {
        let onOk = function () {}, onFail = function () {};
        const runner = new Proxy({}, {
          get: function (_, fn) {
            if (fn === 'withSuccessHandler') return function (f) { onOk = f; return runner; };
            if (fn === 'withFailureHandler') return function (f) { onFail = f; return runner; };
            return function (arg) {
              invokeServer(fn, arg).then(
                d => { try { onOk(d); } catch (e) { console.error(e); } },
                e => { try { onFail(e); } catch (e2) { console.error(e2); } }
              );
            };
          }
        });
        return runner[prop];
      }
    })
  };

  window.addEventListener('DOMContentLoaded', function () {
    ensureModalRoot();
    renderTopBar();
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
    fetch('../version.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(v => {
      if (v && v.ver && cmpVer(v.ver, CUR_VER) > 0 && typeof window.checkAppVer === 'function') {
        window.checkAppVer(v.ver, !!v.required);
        const go = document.getElementById('verGo');
        if (go) go.onclick = async () => {
          if (window.caches) {
            const ks = await caches.keys();
            await Promise.all(ks.filter(k => k.startsWith(APP_PREFIX)).map(k => caches.delete(k)));
          }
          location.reload();
        };
      }
    }).catch(() => {});
  });

  window.__V3_ADMIN__ = { openAuthModal, renderTopBar, getApiUrl, clearCache: clearMemCache, isDemo: () => DEMO_MODE };
})();
