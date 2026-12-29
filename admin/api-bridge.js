/* 원장 경영 관리 v3.0.0 — GitHub Pages PWA ↔ Apps Script JSON API 브릿지
 * - 세션 토큰은 JS 메모리만 사용 (localStorage·쿠키·SW 캐시 저장 금지)
 * - #api=<url> 해시 연결 검증 및 즉시 주소창 제거
 * - GIS 1회용 챌린지 + SHA-256(apiUrl|challenge) nonce 바인딩 로그인
 * - SESSION_EXPIRED 시 화면·입력값 유지한 채 재로그인 후 실패 요청 자동 재전송
 */
(function () {
  const APP_PREFIX = 'clinic-dashboard-admin:';
  const CLIENT_ID = '902136624346-dhppvosjoigdor3oambsim5sm97e0e59.apps.googleusercontent.com';
  const API_VER = '3.0.0';
  const CUR_VER = 'v3.0.0';
  const API_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  // 세션은 JS 메모리에만 보관
  let SESSION_TOKEN = '';
  let SESSION_USER = null;
  let DEMO_MODE = false;
  let REAUTH_PROMISE = null;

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
    if (DEMO_MODE) {
      bar.innerHTML = '<span><b>견본 체험 모드</b> · 샘플의원의 지어낸 데이터예요 (저장되지 않아요)</span>'
        + '<button id="v3BtnConnect">' + (url ? '내 병원 로그인' : '내 병원 연결') + '</button>'
        + '<a href="../staff/">직원 입력 보기</a>';
      bar.style.display = 'flex';
      document.getElementById('v3BtnConnect').onclick = () => openAuthModal({ mode: url ? 'login' : 'connect', cancellable: true });
    } else if (SESSION_USER) {
      bar.innerHTML = '<span>실제 병원 연결됨 · <b>' + SESSION_USER.email + '</b> (' + SESSION_USER.roleLabel + ')</span>'
        + '<button id="v3BtnSwitch">병원 주소 변경</button>'
        + '<button id="v3BtnLogout">로그아웃</button>';
      bar.style.display = 'flex';
      document.getElementById('v3BtnSwitch').onclick = () => openAuthModal({ mode: 'connect', cancellable: true });
      document.getElementById('v3BtnLogout').onclick = () => {
        SESSION_TOKEN = ''; SESSION_USER = null;
        openAuthModal({ mode: 'login', cancellable: true });
      };
    } else {
      bar.style.display = 'none';
    }
  }

  function openAuthModal(opts) {
    if (REAUTH_PROMISE && opts && opts.reauth) return REAUTH_PROMISE;
    const p = new Promise(async (resolve, reject) => {
      const bg = ensureModalRoot();
      const mode = (opts && opts.mode) || (getApiUrl() ? 'login' : 'connect');
      const isReauth = !!(opts && opts.reauth);
      bg.style.display = 'flex';

      const drawConnect = (errText) => {
        bg.innerHTML = '<div class="v3-modal"><h3>내 병원 API 연결</h3>'
          + '<p>설치 마법사 또는 관리자에게 받은 Apps Script 웹앱 주소(<code>/exec</code>)를 입력해 주세요.</p>'
          + '<input id="v3UrlInp" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="' + getApiUrl().replace(/"/g, '&quot;') + '">'
          + '<div class="v3-err" id="v3ModalErr">' + (errText || '') + '</div>'
          + '<div class="row">'
          + '<button class="btn pri" id="v3UrlSave">연결하고 구글 로그인</button>'
          + '<button class="btn" id="v3UseDemo">견본 체험 보기</button>'
          + (opts && opts.cancellable ? '<button class="btn" id="v3Close">닫기</button>' : '')
          + '</div></div>';
        document.getElementById('v3UrlSave').onclick = () => {
          const v = String(document.getElementById('v3UrlInp').value || '').trim().replace(/\/+$/, '');
          if (!API_RE.test(v)) {
            document.getElementById('v3ModalErr').textContent = '올바른 https://script.google.com/macros/s/.../exec 주소가 아니에요.';
            return;
          }
          lsSet('apiUrl', v);
          SESSION_TOKEN = '';
          DEMO_MODE = false;
          drawLogin();
        };
        document.getElementById('v3UseDemo').onclick = () => {
          DEMO_MODE = true; SESSION_TOKEN = ''; SESSION_USER = null;
          bg.style.display = 'none'; renderTopBar();
          resolve({ demo: true });
          if (typeof load === 'function') load();
        };
        if (document.getElementById('v3Close')) {
          document.getElementById('v3Close').onclick = () => { bg.style.display = 'none'; reject(new Error('취소했어요.')); };
        }
      };

      const drawLogin = async (errText) => {
        bg.innerHTML = '<div class="v3-modal"><h3>' + (isReauth ? '세션이 만료됐어요 — 다시 로그인' : '병원 경영 관리 구글 로그인') + '</h3>'
          + '<p>' + (isReauth ? '작성하던 화면과 입력값은 그대로 유지돼요. 다시 로그인하면 방금 요청을 이어서 처리해요.' : '허용된 원장·관리자·편집·보기 전용 구글 계정으로 로그인해 주세요.') + '</p>'
          + '<div class="v3-gis" id="v3GisBox">로그인 버튼 준비 중…</div>'
          + '<div class="v3-err" id="v3ModalErr">' + (errText || '') + '</div>'
          + '<div class="row">'
          + '<button class="btn sm" id="v3ChgUrl">병원 주소 변경</button>'
          + '<button class="btn sm" id="v3GoDemo">견본 미리보기</button>'
          + '</div></div>';
        document.getElementById('v3ChgUrl').onclick = () => drawConnect();
        document.getElementById('v3GoDemo').onclick = () => {
          DEMO_MODE = true; SESSION_TOKEN = ''; SESSION_USER = null;
          bg.style.display = 'none'; renderTopBar();
          resolve({ demo: true });
          if (typeof load === 'function') load();
        };
        try {
          await loadGisScript();
          const chRes = await postApi('authChallenge', {});
          if (!chRes.ok || !chRes.data || !chRes.data.challenge) {
            throw new Error(chRes.error || '로그인 챌린지를 받지 못했어요.');
          }
          const challenge = chRes.data.challenge;
          const clientId = chRes.data.clientId || CLIENT_ID;
          const nonce = await sha256Hex(getApiUrl() + '|' + challenge);
          const box = document.getElementById('v3GisBox');
          box.innerHTML = '';
          window.google.accounts.id.initialize({
            client_id: clientId,
            nonce: nonce,
            callback: async (resp) => {
              try {
                document.getElementById('v3ModalErr').textContent = '권한 확인 중…';
                const loginRes = await postApi('authLogin', { idToken: resp.credential, challenge: challenge });
                if (!loginRes.ok) {
                  document.getElementById('v3ModalErr').textContent = loginRes.error || '로그인에 실패했어요.';
                  return;
                }
                SESSION_TOKEN = loginRes.data.sessionToken;
                SESSION_USER = loginRes.data;
                DEMO_MODE = false;
                bg.style.display = 'none';
                renderTopBar();
                resolve(loginRes.data);
                if (!isReauth && typeof load === 'function') load();
              } catch (e) {
                document.getElementById('v3ModalErr').textContent = e.message || String(e);
              }
            }
          });
          window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'rectangular', width: 280 });
        } catch (e) {
          document.getElementById('v3ModalErr').textContent = e.message || String(e);
        }
      };

      if (mode === 'connect') drawConnect(); else drawLogin();
    }).finally(() => { REAUTH_PROMISE = null; });
    if (opts && opts.reauth) REAUTH_PROMISE = p;
    return p;
  }

  async function invokeServer(action, payload) {
    if (DEMO_MODE) {
      const demoFn = window.__V3_DEMO_HANDLER__;
      if (typeof demoFn === 'function') return demoFn(action, payload);
      throw new Error('견본 데이터를 불러오지 못했어요.');
    }
    if (!SESSION_TOKEN) {
      const r = await openAuthModal({ mode: 'login', reauth: true });
      if (r && r.demo) return invokeServer(action, payload);
    }
    let res = await postApi(action, payload);
    if (!res.ok && res.code === 'SESSION_EXPIRED') {
      SESSION_TOKEN = '';
      const r = await openAuthModal({ mode: 'login', reauth: true });
      if (r && r.demo) return invokeServer(action, payload);
      res = await postApi(action, payload);
    }
    if (!res.ok) throw new Error(res.error || '요청을 처리하지 못했어요 (' + (res.code || 'ERROR') + ')');
    return res.data;
  }

  // 기존 google.script.run 호환 Proxy (AdminPage · FinanceView · MarketView · CostView 100% 무수정 연동)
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

  // PWA Service Worker 등록 + version.json 업데이트 확인 (자기 앱 캐시만 삭제)
  window.addEventListener('DOMContentLoaded', function () {
    ensureModalRoot();
    renderTopBar();
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
    fetch('../version.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(v => {
      if (v && v.ver && v.ver !== CUR_VER && typeof window.checkAppVer === 'function') {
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

  window.__V3_ADMIN__ = { openAuthModal, renderTopBar, getApiUrl, isDemo: () => DEMO_MODE };
})();
