/* 직원 일일 입력 v3.0.0 — GitHub Pages PWA ↔ Apps Script JSON API 브릿지
 * - 1회용 6자리 등록 코드로 기기별 deviceToken 발급·저장 (고정 PIN 유출·재등록 차단)
 * - #api=<url> 해시 연결 검증 및 즉시 주소창 제거
 */
(function () {
  const APP_PREFIX = 'clinic-dashboard-staff:';
  const API_VER = '3.0.0';
  const CUR_VER = 'v3.0.0';
  const API_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  let DEMO_MODE = false;
  const lsGet = k => { try { return localStorage.getItem(APP_PREFIX + k) || ''; } catch (e) { return ''; } };
  const lsSet = (k, v) => { try { if (v) localStorage.setItem(APP_PREFIX + k, v); else localStorage.removeItem(APP_PREFIX + k); } catch (e) {} };

  function getApiUrl() { return lsGet('apiUrl'); }
  function getDevToken() { return lsGet('deviceToken'); }

  (function parseHashApi() {
    const h = String(location.hash || '');
    const m = h.match(/[#&]api=([^&]+)/);
    if (!m) return;
    let url = '';
    try { url = decodeURIComponent(m[1]).trim().replace(/\/+$/, ''); } catch (e) {}
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (!API_RE.test(url)) { alert('올바른 병원 API 주소가 아니에요.'); return; }
    const prev = getApiUrl();
    if (prev && prev !== url && !confirm('이미 연결된 병원 주소가 있어요. 새 병원 주소로 바꿀까요?')) return;
    lsSet('apiUrl', url);
    if (prev && prev !== url) lsSet('deviceToken', '');
    DEMO_MODE = false;
  })();

  if (!getApiUrl()) DEMO_MODE = true;

  function makeReqId() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  async function postApi(action, payload) {
    const url = getApiUrl();
    if (!url || !API_RE.test(url)) throw new Error('병원 API 주소가 설정되지 않았어요.');
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, apiVer: API_VER, requestId: makeReqId(), deviceToken: getDevToken(), payload: payload }),
      cache: 'no-store'
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { throw new Error('서버 응답을 해석하지 못했어요.'); }
    return json;
  }

  function ensureUi() {
    if (!document.getElementById('v3StaffStyle')) {
      const st = document.createElement('style');
      st.id = 'v3StaffStyle';
      st.textContent = `
        .v3-sbar{background:#1f2937;color:#fff;font-size:13px;padding:8px 14px;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
        .v3-sbar button,.v3-sbar a{background:rgba(255,255,255,.15);color:#fff;border:1px solid rgba(255,255,255,.28);border-radius:7px;padding:4px 10px;font-size:12px;cursor:pointer;text-decoration:none}
        .v3-sbg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:none;align-items:center;justify-content:center;padding:18px}
        .v3-sbox{background:#fff;color:#191919;border-radius:14px;max-width:400px;width:100%;padding:22px;box-shadow:0 12px 36px rgba(0,0,0,.22)}
        .v3-sbox h3{margin:0 0 8px;font-size:17px}.v3-sbox p{margin:0 0 12px;font-size:13px;color:#666;line-height:1.55}
        .v3-sbox input{width:100%;padding:9px 10px;border:1px solid #ddd;border-radius:8px;font-size:14px;margin-bottom:10px;box-sizing:border-box}
        .v3-sbox .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
        .v3-sbox button{padding:8px 14px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer;font-size:13px}
        .v3-sbox button.pri{background:#257de0;border-color:#257de0;color:#fff;font-weight:600}
        .v3-serr{color:#c0392b;font-size:12.5px;min-height:16px;margin-bottom:6px}
      `;
      document.head.appendChild(st);
    }
    let bg = document.getElementById('v3StaffModal');
    if (!bg) {
      bg = document.createElement('div');
      bg.id = 'v3StaffModal';
      bg.className = 'v3-sbg';
      document.body.appendChild(bg);
    }
    return bg;
  }

  function renderBar() {
    ensureUi();
    let bar = document.getElementById('v3StaffBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'v3StaffBar';
      bar.className = 'v3-sbar';
      document.body.insertBefore(bar, document.body.firstChild);
    }
    if (DEMO_MODE) {
      bar.innerHTML = '<span><b>견본 체험 모드</b> · 입력해 볼 수 있어요 (실제 저장되지 않아요)</span>'
        + '<button id="v3SConnect">내 병원 연결</button><a href="../admin/">원장 사이트 보기</a>';
      document.getElementById('v3SConnect').onclick = () => openStaffModal('connect');
    } else {
      bar.innerHTML = '<span>병원 직원 입력 연결됨 (' + CUR_VER + ')</span>'
        + '<button id="v3SReReg">기기 재등록 / 주소 변경</button>';
      document.getElementById('v3SReReg').onclick = () => openStaffModal('connect');
    }
  }

  function openStaffModal(step, errMsg) {
    return new Promise((resolve) => {
      const bg = ensureUi();
      bg.style.display = 'flex';
      const drawConnect = (eText) => {
        bg.innerHTML = '<div class="v3-sbox"><h3>병원 직원 입력 연결</h3>'
          + '<p>원장님께 받은 병원 API 주소(<code>/exec</code>)를 입력해 주세요.</p>'
          + '<input id="v3SUrl" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="' + getApiUrl().replace(/"/g, '&quot;') + '">'
          + '<div class="v3-serr" id="v3SErr">' + (eText || '') + '</div>'
          + '<div class="row"><button class="pri" id="v3SNext">다음 (기기 등록)</button><button id="v3SDemo">견본 체험</button></div></div>';
        document.getElementById('v3SNext').onclick = () => {
          const v = String(document.getElementById('v3SUrl').value || '').trim().replace(/\/+$/, '');
          if (!API_RE.test(v)) { document.getElementById('v3SErr').textContent = '올바른 /exec 주소가 아니에요.'; return; }
          lsSet('apiUrl', v);
          DEMO_MODE = false;
          drawRegister();
        };
        document.getElementById('v3SDemo').onclick = () => {
          DEMO_MODE = true; bg.style.display = 'none'; renderBar(); location.reload(); resolve({ demo: true });
        };
      };
      const drawRegister = (eText) => {
        bg.innerHTML = '<div class="v3-sbox"><h3>직원 기기 1회 등록</h3>'
          + '<p>원장님 설정 화면에서 발급한 <b>1회용 6자리 코드</b>와 본인 이름/기기명을 입력해 주세요. 한 번 등록하면 다음부터는 코드 없이 바로 입력돼요.</p>'
          + '<input id="v3SCode" inputmode="numeric" maxlength="6" placeholder="6자리 등록 코드">'
          + '<input id="v3SLabel" placeholder="예: 홍길동 아이폰">'
          + '<div class="v3-serr" id="v3SErr">' + (eText || '') + '</div>'
          + '<div class="row"><button class="pri" id="v3SRegBtn">기기 등록</button><button id="v3SBack">주소 변경</button><button id="v3SDemo2">견본 체험</button></div></div>';
        document.getElementById('v3SBack').onclick = () => drawConnect();
        document.getElementById('v3SDemo2').onclick = () => {
          DEMO_MODE = true; bg.style.display = 'none'; renderBar(); location.reload(); resolve({ demo: true });
        };
        document.getElementById('v3SRegBtn').onclick = async () => {
          const code = String(document.getElementById('v3SCode').value || '').trim();
          const label = String(document.getElementById('v3SLabel').value || '').trim();
          document.getElementById('v3SErr').textContent = '등록 중…';
          try {
            const r = await postApi('staffRegister', { code: code, label: label });
            if (!r.ok) { document.getElementById('v3SErr').textContent = r.error || '등록에 실패했어요.'; return; }
            lsSet('deviceToken', r.data.deviceToken);
            DEMO_MODE = false;
            bg.style.display = 'none';
            renderBar();
            resolve(r.data);
            location.reload();
          } catch (e) {
            document.getElementById('v3SErr').textContent = e.message || String(e);
          }
        };
      };
      if (step === 'register') drawRegister(errMsg); else drawConnect(errMsg);
    });
  }

  const MAP = {
    getInit: 'staffGetInit',
    getDay: 'staffGetDay',
    submitWork: 'staffSubmitWork',
    submitSale: 'staffSubmitSale',
    submitSwap: 'staffSubmitSwap'
  };

  async function invokeStaff(fn, arg) {
    if (DEMO_MODE) {
      const h = window.__V3_STAFF_DEMO__;
      if (typeof h === 'function') return h(fn, arg);
      throw new Error('견본 데이터를 불러오지 못했어요.');
    }
    if (!getDevToken()) {
      await openStaffModal('register');
    }
    const action = MAP[fn] || fn;
    const res = await postApi(action, arg);
    if (!res.ok && (res.code === 'DEVICE_UNREGISTERED' || res.code === 'DEVICE_REVOKED')) {
      lsSet('deviceToken', '');
      await openStaffModal('register', res.error);
      throw new Error(res.error);
    }
    if (!res.ok) throw new Error(res.error || '요청을 처리하지 못했어요.');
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
              invokeStaff(fn, arg).then(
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
    renderBar();
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    }
    fetch('../version.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(v => {
      if (v && v.ver && v.ver !== CUR_VER) {
        const bar = document.getElementById('v3StaffBar');
        if (bar) {
          const btn = document.createElement('button');
          btn.textContent = '새 버전(' + v.ver + ') 업데이트';
          btn.onclick = async () => {
            if (window.caches) {
              const ks = await caches.keys();
              await Promise.all(ks.filter(k => k.startsWith(APP_PREFIX)).map(k => caches.delete(k)));
            }
            location.reload();
          };
          bar.appendChild(btn);
        }
      }
    }).catch(() => {});
  });
})();
