/* 직원 일일 입력 v3.0.1 — GitHub Pages PWA ↔ Apps Script JSON API 브릿지
 * - 1회용 6자리 등록 코드로 기기별 deviceToken 발급·저장 (고정 PIN 유출·재등록 차단)
 * - 동시 등록 모달 직렬화(REG_PROMISE) + 재등록 성공 시 입력값 유지한 채 대기 요청 자동 재전송
 * - 견본 모드 상태 유지(새로고침 초기화 방지) + 모든 텍스트 textContent 이스케이프
 */
(function () {
  const APP_PREFIX = 'clinic-dashboard-staff:';
  const API_VER = '3.0.0';
  const CUR_VER = 'v4.2.1';
  const cmpVer = (a, b) => {
    const pa = String(a || '').replace(/^v/i, '').split('.').map(Number);
    const pb = String(b || '').replace(/^v/i, '').split('.').map(Number);
    for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
    return 0;
  };
  const API_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  let REG_PROMISE = null;
  const lsGet = k => { try { return localStorage.getItem(APP_PREFIX + k) || ''; } catch (e) { return ''; } };
  const lsSet = (k, v) => { try { if (v) localStorage.setItem(APP_PREFIX + k, v); else localStorage.removeItem(APP_PREFIX + k); } catch (e) {} };

  function getApiUrl() { return lsGet('apiUrl'); }
  function getDevToken() { return lsGet('deviceToken'); }
  let DEMO_MODE = !getApiUrl() || lsGet('demoMode') === '1';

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
    lsSet('demoMode', '');
    if (prev && prev !== url) lsSet('deviceToken', '');
    DEMO_MODE = false;
  })();

  function makeReqId() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  async function postApi(action, payload, reqId) {
    const url = getApiUrl();
    if (!url || !API_RE.test(url)) throw new Error('병원 API 주소가 설정되지 않았어요.');
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, apiVer: API_VER, requestId: reqId || makeReqId(), deviceToken: getDevToken(), payload: payload }),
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
        .v3-sbox{background:var(--surface-1);color:var(--text-primary);border:1px solid var(--line);border-radius:var(--rad);max-width:400px;width:100%;padding:22px;box-shadow:0 12px 36px rgba(0,0,0,.22)}
        .v3-sbox h3{margin:0 0 8px;font-size:17px}.v3-sbox p{margin:0 0 12px;font-size:13px;color:var(--text-secondary);line-height:1.55}
        .v3-sbox input{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;font-size:14px;margin-bottom:10px;box-sizing:border-box;background:var(--surface-1);color:var(--text-primary)}
        .v3-sbox .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
        .v3-sbox button{padding:8px 14px;border-radius:8px;border:1px solid var(--line);background:var(--surface-1);color:var(--text-primary);cursor:pointer;font-size:13px}
        .v3-sbox button.pri{background:var(--series-1);border-color:var(--series-1);color:var(--on);font-weight:600}
        .v3-serr{color:var(--crit);font-size:12.5px;min-height:16px;margin-bottom:6px}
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
        + '<button id="v3SConnect">' + (getApiUrl() ? '내 병원 복귀' : '내 병원 연결') + '</button><a href="../admin/">원장 사이트 보기</a>';
      document.getElementById('v3SConnect').onclick = () => {
        if (getApiUrl()) { lsSet('demoMode', ''); DEMO_MODE = false; renderBar(); location.reload(); }
        else openStaffModal('connect').catch(() => {});
      };
    } else {
      bar.innerHTML = '<span>병원 직원 입력 연결됨 (' + CUR_VER + ')</span>'
        + '<button id="v3SReReg">기기 재등록 / 주소 변경</button>'
        + '<button id="v3SGoDemo">견본 체험</button>';
      document.getElementById('v3SReReg').onclick = () => openStaffModal('connect').catch(() => {});
      document.getElementById('v3SGoDemo').onclick = () => { lsSet('demoMode', '1'); DEMO_MODE = true; renderBar(); location.reload(); };
    }
  }

  function openStaffModal(step, errMsg) {
    if (REG_PROMISE) return REG_PROMISE;
    const p = new Promise((resolve, reject) => {
      const bg = ensureUi();
      bg.style.display = 'flex';
      const drawConnect = (eText) => {
        bg.innerHTML = '<div class="v3-sbox"><h3>병원 직원 입력 연결</h3>'
          + '<p>원장님께 받은 병원 API 주소(<code>/exec</code>)를 입력해 주세요.</p>'
          + '<input id="v3SUrl" type="url" placeholder="https://script.google.com/macros/s/.../exec">'
          + '<div class="v3-serr" id="v3SErr"></div>'
          + '<div class="row"><button class="pri" id="v3SNext">다음 (기기 등록)</button><button id="v3SDemo">견본 체험</button><button id="v3SClose">닫기</button></div></div>';
        document.getElementById('v3SUrl').value = getApiUrl();
        document.getElementById('v3SErr').textContent = eText || '';
        document.getElementById('v3SNext').onclick = () => {
          const v = String(document.getElementById('v3SUrl').value || '').trim().replace(/\/+$/, '');
          if (!API_RE.test(v)) { document.getElementById('v3SErr').textContent = '올바른 /exec 주소가 아니에요.'; return; }
          if (getApiUrl() && getApiUrl() !== v) lsSet('deviceToken', '');
          lsSet('apiUrl', v);
          lsSet('demoMode', '');
          DEMO_MODE = false;
          drawRegister();
        };
        document.getElementById('v3SDemo').onclick = () => {
          lsSet('demoMode', '1'); DEMO_MODE = true; bg.style.display = 'none'; renderBar(); resolve({ demo: true }); location.reload();
        };
        document.getElementById('v3SClose').onclick = () => { bg.style.display = 'none'; reject(new Error('기기 등록이 취소됐어요.')); };
      };
      const drawRegister = (eText) => {
        bg.innerHTML = '<div class="v3-sbox"><h3>직원 기기 1회 등록</h3>'
          + '<p>원장님 설정 화면에서 발급한 <b>1회용 6자리 코드</b>와 본인 이름/기기명을 입력해 주세요. 등록 후 입력하던 내용은 그대로 이어서 처리돼요.</p>'
          + '<input id="v3SCode" inputmode="numeric" maxlength="6" placeholder="6자리 등록 코드">'
          + '<input id="v3SLabel" placeholder="예: 홍길동 아이폰">'
          + '<div class="v3-serr" id="v3SErr"></div>'
          + '<div class="row"><button class="pri" id="v3SRegBtn">기기 등록</button><button id="v3SBack">주소 변경</button><button id="v3SDemo2">견본 체험</button><button id="v3SClose2">닫기</button></div></div>';
        document.getElementById('v3SErr').textContent = eText || '';
        document.getElementById('v3SBack').onclick = () => drawConnect();
        document.getElementById('v3SDemo2').onclick = () => {
          lsSet('demoMode', '1'); DEMO_MODE = true; bg.style.display = 'none'; renderBar(); resolve({ demo: true }); location.reload();
        };
        document.getElementById('v3SClose2').onclick = () => { bg.style.display = 'none'; reject(new Error('기기 등록이 취소됐어요.')); };
        document.getElementById('v3SRegBtn').onclick = async () => {
          const code = String(document.getElementById('v3SCode').value || '').trim();
          const label = String(document.getElementById('v3SLabel').value || '').trim();
          document.getElementById('v3SErr').textContent = '등록 중…';
          try {
            const r = await postApi('staffRegister', { code: code, label: label });
            if (!r.ok) { document.getElementById('v3SErr').textContent = r.error || '등록에 실패했어요.'; return; }
            lsSet('deviceToken', r.data.deviceToken);
            lsSet('demoMode', '');
            DEMO_MODE = false;
            bg.style.display = 'none';
            renderBar();
            resolve(r.data);
          } catch (e) {
            document.getElementById('v3SErr').textContent = e.message || String(e);
          }
        };
      };
      if (step === 'register') drawRegister(errMsg); else drawConnect(errMsg);
    }).finally(() => { REG_PROMISE = null; });
    REG_PROMISE = p;
    return p;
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
    const origUrl = getApiUrl();
    if (!getDevToken()) {
      const reg = await openStaffModal('register');
      if (reg && reg.demo) return invokeStaff(fn, arg);
      if (origUrl && getApiUrl() !== origUrl) {
        location.reload();
        throw new Error('병원 주소가 바뀌어 화면을 새로고침해요.');
      }
    }
    const action = MAP[fn] || fn;
    const reqId = makeReqId();
    let res = await postApi(action, arg, reqId);
    if (!res.ok && (res.code === 'DEVICE_UNREGISTERED' || res.code === 'DEVICE_REVOKED')) {
      lsSet('deviceToken', '');
      const reg = await openStaffModal('register', res.error);
      if (reg && reg.demo) return invokeStaff(fn, arg);
      if (origUrl && getApiUrl() !== origUrl) {
        location.reload();
        throw new Error('병원 주소가 바뀌어 화면을 새로고침해요.');
      }
      // 등록 성공 시 작성하던 요청을 새 deviceToken으로 그대로 재전송 (입력값 유지)
      res = await postApi(action, arg, reqId);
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
      if (v && v.ver && cmpVer(v.ver, CUR_VER) > 0) {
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
