(() => {
  const API = 'https://fldvxoqegvqhuvxjetzw.supabase.co/functions/v1/admin';
  const HEADERS = { 'content-type': 'application/json', 'x-region': 'ap-northeast-1' };
  const REAL = ['Người dùng', 'Của bạn'];
  // The newest release is the one the App Store sells: its lookup answers
  // any page (CORS *), so nothing here has to be raised with a release, which
  // left the tile on 1.1.2 after 1.1.3 shipped. The number below is only for
  // when Apple does not answer; Android ships the same version numbers.
  let LATEST = '1.1.3';
  fetch('https://itunes.apple.com/lookup?bundleId=com.nguyenanhtuan.nook&country=vn', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((body) => {
      const v = body && body.results && body.results[0] && body.results[0].version;
      if (typeof v !== 'string' || !/^\d+(\.\d+){1,3}$/.test(v) || v === LATEST) return;
      LATEST = v;
      $('t-latest').textContent = v;
      if (data) render();
    })
    .catch(() => {});
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch {} },
    clear() { try { sessionStorage.removeItem('nk.access'); sessionStorage.removeItem('nk.refresh'); } catch {} },
  };
  let data = null;
  // When the numbers on screen were read. Coming back to the tab after more
  // than five minutes reads them again: a page left open all afternoon kept
  // the morning's, and its pictures' links (two hours) ran out.
  let loadedAt = 0;
  const STALE_AFTER = 5 * 60e3;
  // Between the password and the code: the password's session (it opens
  // nothing here by itself) and which code to check. Never stored.
  let pending = null;

  const show = (view) => {
    $('login').hidden = view !== 'login';
    $('code-form').hidden = view !== 'code';
    $('loading').hidden = view !== 'loading';
    $('main').hidden = view !== 'main';
  };
  // ---- tabs ---------------------------------------------------------------
  // One page in five tabs, all drawn from the one /overview answer, so
  // switching asks the server nothing. The tab is the address's #, so a
  // reload or Back keeps it and a link can open the reports straight away.
  const TABS = ['tong-quan', 'bao-cao', 'nguoi-dung', 'tang-truong', 'he-thong'];
  let tab = null;
  function showTab(name) {
    if (!TABS.includes(name)) name = TABS[0];
    if (name === tab) return;
    tab = name;
    TABS.forEach((t) => { $('p-' + t).hidden = t !== name; });
    document.querySelectorAll('#tabs a').forEach((a) => {
      if (a.dataset.tab === name) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      else a.removeAttribute('aria-current');
    });
    // A new tab starts at its top, under the bar, not wherever the last
    // one had been scrolled to.
    const top = document.querySelector('#main > header').getBoundingClientRect().bottom + window.scrollY;
    if (window.scrollY > top) window.scrollTo(0, top);
    // The charts are drawn at their box's size, which a hidden tab has not.
    if (data && name === 'tong-quan') renderCharts();
  }
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));
  showTab(location.hash.slice(1));

  const message = (body) => (body && body.error && body.error.message) || 'Máy chủ không trả lời. Thử lại sau ít phút.';

  async function call(path, options = {}) {
    const res = await fetch(API + path, { ...options, headers: { ...HEADERS, ...(options.headers || {}) } });
    let body = null;
    try { body = await res.json(); } catch {}
    return { ok: res.ok, status: res.status, body };
  }

  function keep(tokens) {
    store.set('nk.access', tokens.accessToken);
    store.set('nk.refresh', tokens.refreshToken);
  }

  // A call as the administrator, with a new token when the old one ran out.
  // Null when the session is over: the sign-in form is up by then.
  async function signedCall(path, options = {}) {
    const go = (token) => call(path, { ...options, headers: { authorization: 'Bearer ' + token } });
    let r = await go(store.get('nk.access'));
    if (r.status === 401 && store.get('nk.refresh')) {
      const fresh = await call('/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: store.get('nk.refresh') }) });
      if (fresh.ok) {
        keep(fresh.body);
        r = await go(fresh.body.accessToken);
      }
    }
    if (r.status === 401 || r.status === 403) {
      store.clear();
      data = null;
      loginError(message(r.body));
      show('login');
      return null;
    }
    return r;
  }

  async function load() {
    const access = store.get('nk.access');
    if (!access) { show('login'); return; }
    if (!data) show('loading');
    $('reload').disabled = true;
    try {
      const r = await signedCall('/overview');
      if (!r) return;
      if (!r.ok) throw new Error(message(r.body));
      data = r.body;
      loadedAt = Date.now();
      $('main-error').hidden = true;
      // Shown first: the charts are drawn at their box's size, which a
      // hidden page does not have.
      show('main');
      render();
    } catch (error) {
      if (data) {
        $('main-error').textContent = 'Chưa tải lại được: ' + (error.message || error) + ' Số đang hiện là của lần trước.';
        $('main-error').hidden = false;
        show('main');
      } else {
        loginError(error.message || 'Không kết nối được máy chủ.');
        show('login');
      }
    } finally {
      $('reload').disabled = false;
    }
  }

  function loginError(text) {
    $('login-error').textContent = text;
    $('login-error').hidden = !text;
  }

  // Ends a session on the server too, so its refresh token is no use to
  // anyone afterwards. The page does not wait for it.
  const endSession = (token) => {
    if (token) call('/logout', { method: 'POST', headers: { authorization: 'Bearer ' + token } }).catch(() => {});
  };

  $('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    loginError('');
    $('login-button').disabled = true;
    try {
      const r = await call('/login', { method: 'POST', body: JSON.stringify({ username: $('username').value, password: $('password').value }) });
      if (!r.ok) { loginError(message(r.body)); return; }
      $('password').value = '';
      if (r.body && (r.body.next === 'code' || r.body.next === 'enroll')) { askForCode(r.body); return; }
      keep(r.body); // a server from before codes
      await load();
    } catch {
      loginError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    } finally {
      $('login-button').disabled = false;
    }
  });

  function codeError(text) {
    $('code-error').textContent = text;
    $('code-error').hidden = !text;
  }

  // The first sign-in sets the authenticator up (a QR code, and the key for
  // typing in); every one after asks only for its code.
  function askForCode(body) {
    pending = { ticket: body.ticket, factorId: body.factorId };
    const enrolling = body.next === 'enroll';
    $('code-title').textContent = enrolling ? 'Bật xác thực 2 bước' : 'Nhập mã xác thực';
    $('code-lede').textContent = enrolling
      ? 'Trang quản lý cần thêm mã từ app xác thực, ngoài mật khẩu.'
      : 'Mở app xác thực và nhập mã 6 số của Nook Admin.';
    $('enroll').hidden = !enrolling;
    const qr = typeof body.qr === 'string' && body.qr.startsWith('data:image/svg+xml') ? body.qr : '';
    $('qr-box').hidden = !qr;
    $('qr').src = qr || 'data:,';
    $('secret').textContent = enrolling ? String(body.secret || '').replace(/(.{4})(?=.)/g, '$1 ') : '';
    const uri = typeof body.uri === 'string' && body.uri.startsWith('otpauth://') ? body.uri : '';
    $('otpauth').hidden = !uri;
    if (uri) $('otpauth').href = uri; else $('otpauth').removeAttribute('href');
    $('code').value = '';
    codeError('');
    show('code');
    $('code').focus();
  }

  function leaveCode() {
    pending = null;
    $('secret').textContent = '';
    $('qr').src = 'data:,';
    $('code').value = '';
    codeError('');
  }

  $('code').addEventListener('input', () => {
    const digits = $('code').value.replace(/\D/g, '').slice(0, 6);
    if (digits !== $('code').value) $('code').value = digits;
    // Six digits is the whole code: no need to reach for the button.
    if (digits.length === 6 && !$('code-button').disabled) $('code-form').requestSubmit();
  });

  $('code-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!pending) { show('login'); return; }
    codeError('');
    $('code-button').disabled = true;
    try {
      const r = await call('/mfa', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + pending.ticket.accessToken },
        body: JSON.stringify({ factorId: pending.factorId, code: $('code').value }),
      });
      if (r.status === 401 || r.status === 403) {
        leaveCode();
        loginError(message(r.body));
        show('login');
        return;
      }
      if (!r.ok) {
        codeError(message(r.body));
        $('code').value = '';
        $('code').focus();
        return;
      }
      leaveCode();
      keep(r.body);
      await load();
    } catch {
      codeError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    } finally {
      $('code-button').disabled = false;
    }
  });

  $('code-back').addEventListener('click', () => {
    if (pending) endSession(pending.ticket.accessToken);
    leaveCode();
    loginError('');
    show('login');
    $('username').focus();
  });

  $('reload').addEventListener('click', load);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && data && Date.now() - loadedAt > STALE_AFTER && !$('reload').disabled) load();
  });
  $('logout').addEventListener('click', () => {
    endSession(store.get('nk.access'));
    store.clear();
    data = null;
    loginError('');
    show('login');
  });
  $('group').addEventListener('change', () => data && renderAccounts());
  window.addEventListener('resize', () => { if (data && tab === 'tong-quan') renderCharts(); });

  // ---- drawing --------------------------------------------------------
  const vnDay = (iso) => {
    if (!iso) return null;
    const t = new Date(iso);
    return new Date(t.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
  };
  const dayLabel = (day) => (day ? day.slice(8, 10) + '/' + day.slice(5, 7) + '/' + day.slice(0, 4) : '—');
  const fmt = (n) => Number(n || 0).toLocaleString('vi-VN');
  const shift = (day, n) => { const t = new Date(day + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

  function render() {
    const now = new Date(data.generatedAt || Date.now());
    const today = vnDay(now.toISOString());
    const accounts = data.accounts.map((a) => {
      const last = a.last_active_at ? new Date(a.last_active_at) : null;
      const lastDay = vnDay(a.last_active_at);
      return {
        ...a,
        joined: vnDay(a.joined_at),
        last_day: lastDay,
        days_away: lastDay ? Math.round((new Date(today) - new Date(lastDay)) / 864e5) : null,
        active24: !!last && now - last <= 24 * 3600e3,
        active7: !!last && now - last <= 7 * 24 * 3600e3,
      };
    });
    data.view = accounts;
    const real = accounts.filter((a) => REAL.includes(a.group));
    const week = shift(today, -6), prevWeek = shift(today, -13);
    const s = {
      real: real.length,
      own: real.filter((a) => a.group === 'Của bạn').length,
      active7: real.filter((a) => a.active7).length,
      active24: real.filter((a) => a.active24).length,
      new7: real.filter((a) => a.joined >= week && a.joined <= today).length,
      newprev: real.filter((a) => a.joined >= prevWeek && a.joined < week).length,
      posts: real.reduce((n, a) => n + Number(a.posts), 0),
      messages: real.reduce((n, a) => n + Number(a.messages), 0),
      paid: accounts.filter((a) => a.plus === 'Trả tiền').length,
      gifted: accounts.filter((a) => a.plus === 'Tặng').length,
      on11: real.filter((a) => a.version === LATEST).length,
      onreal: real.length,
      push: real.filter((a) => a.platform).length,
      pushreal: real.length,
      missed: data.pushes ? data.pushes.no_device + data.pushes.failed : 0,
      reports: data.reportsWaiting || 0,
    };
    $('t-reports').className = 'big' + (s.reports ? ' bad' : '');
    ['real', 'active7', 'paid'].forEach((k) => { $('s-' + k).textContent = fmt(s[k]); });
    Object.keys(s).forEach((k) => { const el = $('t-' + k); if (el) el.textContent = fmt(s[k]); });
    $('t-latest').textContent = LATEST;
    $('as-of').textContent = 'Lúc ' + now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }) + ' ' + dayLabel(today);
    $('as-of-m').textContent = 'Số liệu ' + $('as-of').textContent.toLowerCase();
    renderCountries(real);
    renderWidgets();
    renderHealth();
    if (tab === 'tong-quan') renderCharts();
    renderReports();
    renderCampaign(now);
    renderRetention(accounts, today);
    renderAccounts();
    renderPushes();
    renderCrashes();
    renderAttention();
  }

  // What wants looking at, on the overview and on the tabs' names: reports
  // waiting, a server in trouble, a campaign whose announcement did not go.
  function renderAttention() {
    const waiting = Number(data.reportsWaiting || 0);
    const broken = $('health').classList.contains('broken');
    $('tab-reports').hidden = !waiting;
    $('tab-reports').textContent = waiting ? fmt(waiting) : '';
    $('tab-system').hidden = !broken;
    const items = [];
    if (waiting) items.push([fmt(waiting) + ' báo cáo chờ xem', 'bao-cao']);
    if (broken) items.push(['máy chủ có vấn đề', 'he-thong']);
    if (!$('campaign').hidden && $('campaign-line').classList.contains('bad')) items.push(['chiến dịch Giáng sinh', 'tang-truong']);
    const box = $('attention');
    box.replaceChildren();
    box.hidden = !items.length;
    if (!items.length) return;
    box.append('Cần xem: ');
    items.forEach(([text, to], i) => {
      if (i) box.append(' · ');
      const a = document.createElement('a');
      a.href = '#' + to;
      a.textContent = text;
      box.append(a);
    });
  }

  function renderCharts() {
    columns($('c-active'), [{ key: 'active_people', label: 'Người hoạt động', color: 'var(--accent)' }]);
    columns($('c-content'), [
      { key: 'posts', label: 'Ảnh và video', color: 'var(--accent)' },
      { key: 'messages', label: 'Tin nhắn', color: 'var(--accent2)' },
    ]);
    columns($('c-signups'), [{ key: 'signups', label: 'Tài khoản mới', color: 'var(--accent)' }]);
  }

  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (name, attrs, parent) => {
    const el = document.createElementNS(NS, name);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    if (parent) parent.append(el);
    return el;
  };

  function columns(box, series) {
    box.replaceChildren();
    const rows = data.daily;
    // Drawn at the box's own size, which the stylesheet makes shorter on a phone.
    const width = Math.max(220, box.clientWidth), height = box.clientHeight || 170;
    const m = { top: 8, right: 4, bottom: 22, left: 26 };
    const totals = rows.map((r) => series.reduce((n, s) => n + Number(r[s.key] || 0), 0));
    const rawMax = Math.max(1, ...totals);
    const step = rawMax <= 5 ? 1 : rawMax <= 10 ? 2 : rawMax <= 25 ? 5 : 10;
    const max = Math.ceil(rawMax / step) * step;
    const y = (v) => m.top + (height - m.top - m.bottom) * (1 - v / max);
    const band = (width - m.left - m.right) / rows.length;
    const barW = Math.max(2, band * 0.74);
    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': series.map((s) => s.label).join(' và ') + ' mỗi ngày trong 30 ngày qua' }, box);
    for (let t = 0; t <= max; t += step) {
      svgEl('line', { x1: m.left, x2: width - m.right, y1: y(t), y2: y(t), stroke: 'var(--line)' }, svg);
      const label = svgEl('text', { x: m.left - 6, y: y(t), dy: '0.32em', 'text-anchor': 'end' }, svg);
      label.textContent = t;
    }
    const every = width < 360 ? 10 : 7;
    rows.forEach((r, i) => {
      const x = m.left + i * band + (band - barW) / 2;
      let base = 0;
      series.forEach((s) => {
        const v = Number(r[s.key] || 0);
        if (v > 0) svgEl('rect', { x, width: barW, y: y(base + v), height: y(base) - y(base + v), rx: 1.5, fill: s.color }, svg);
        base += v;
      });
      if ((rows.length - 1 - i) % every === 0) {
        const t = svgEl('text', { x: x + barW / 2, y: height - 6, 'text-anchor': 'middle' }, svg);
        t.textContent = r.day.slice(8, 10) + '/' + r.day.slice(5, 7);
      }
    });
    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    box.append(tip);
    rows.forEach((r, i) => {
      const hit = svgEl('rect', { x: m.left + i * band, width: band, y: m.top, height: height - m.top - m.bottom, fill: 'transparent' }, svg);
      hit.addEventListener('pointerenter', () => {
        const head = document.createElement('strong');
        head.textContent = dayLabel(r.day);
        tip.replaceChildren(head, ...series.map((s) => { const d = document.createElement('div'); d.textContent = s.label + ': ' + fmt(r[s.key]); return d; }));
        tip.hidden = false;
        const cx = m.left + i * band + band / 2;
        tip.style.left = Math.min(Math.max(0, cx - tip.offsetWidth / 2), box.clientWidth - tip.offsetWidth) + 'px';
      });
      hit.addEventListener('pointerleave', () => { tip.hidden = true; });
    });
  }

  const cell = (tr, content, cls) => {
    const td = document.createElement('td');
    if (cls) td.className = cls;
    if (content instanceof Node) td.append(content); else td.textContent = content;
    tr.append(td);
    return td;
  };
  const chip = (text, cls) => { const s = document.createElement('span'); s.className = 'chip' + (cls ? ' ' + cls : ''); s.textContent = text; return s; };
  const div = (cls) => { const d = document.createElement('div'); if (cls) d.className = cls; return d; };
  const span = (text, cls) => { const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = text; return s; };
  const away = (n) => (n === null ? 'Chưa' : n <= 0 ? 'Hôm nay' : n === 1 ? 'Hôm qua' : n + ' ngày trước');

  const deviceNames = (p) => (p || '').split(', ').map((x) => (x === 'ios' ? 'iPhone' : x === 'android' ? 'Android' : x)).filter(Boolean).join(', ');

  const REASONS = { spam: 'Spam hoặc quảng cáo', nudity: 'Ảnh nhạy cảm', violence: 'Bạo lực', harassment: 'Quấy rối', other: 'Lý do khác' };

  function emptyRow(body, list, text, span) {
    const tr = document.createElement('tr');
    cell(tr, text, 'muted').colSpan = span;
    body.append(tr);
    list.append(Object.assign(div('mcard mmeta'), { textContent: text }));
  }

  const ACTIONS = { remove_post: 'Đã gỡ bài', suspend: 'Đã khoá tài khoản', unsuspend: 'Đã mở khoá' };
  // Blurred until asked: what these are about is not for a glance.
  const VEILED = new Set(['nudity', 'violence']);

  // A group's report names the group; a photo's, its author.
  const aboutOf = (r) => (r.is_group
    ? 'Nhóm “' + (r.group_name || 'không rõ tên') + '”'
    : (r.reported || 'Không rõ') + (r.post_gone ? '' : ' (một bài đăng)'));

  const actionWords = (a) => (ACTIONS[a.action] || a.action) + ' ' + vnStamp(a.at);

  function stateOf(r, withActions = true) {
    const box = div('');
    box.append(r.reviewed_at ? chip('Đã xem', '') : chip('Chờ xem', 'new'));
    if (r.reported_suspended) box.append(' ', chip('Đã khoá', 'off'));
    if (withActions) (r.actions || []).forEach((a) => box.append(Object.assign(div('done'), { textContent: actionWords(a) })));
    return box;
  }

  function reportButtons(r) {
    const box = div('acts');
    const look = document.createElement('button');
    look.type = 'button';
    look.className = 'mini primary';
    look.textContent = 'Xem';
    look.setAttribute('aria-label', 'Xem nội dung bị báo cáo');
    look.addEventListener('click', () => openReport(r));
    box.append(look, reviewButton(r));
    return box;
  }

  function renderReports() {
    const body = $('reports'), list = $('reports-m');
    body.replaceChildren();
    list.replaceChildren();
    const rows = data.reports || [];
    if (!rows.length) return emptyRow(body, list, 'Chưa có báo cáo nào.', 7);
    rows.forEach((r) => {
      const reason = REASONS[r.reason] || r.reason;
      const about = aboutOf(r);
      const day = dayLabel(vnDay(r.created_at));
      const tr = document.createElement('tr');
      cell(tr, stateOf(r));
      cell(tr, reason);
      cell(tr, about);
      cell(tr, r.reporter || 'Không rõ');
      cell(tr, day);
      cell(tr, r.note || '—', 'msg');
      cell(tr, reportButtons(r), 'num');
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(reason, 'mname'), stateOf(r, false));
      const meta = div('mmeta');
      meta.textContent = about + ' · do ' + (r.reporter || 'không rõ') + ' báo · ' + day;
      card.append(head, meta);
      if ((r.actions || []).length) card.append(Object.assign(div('mmeta'), { textContent: r.actions.map(actionWords).join(' · ') }));
      if (r.note) card.append(Object.assign(div('mkind'), { textContent: r.note }));
      card.append(reportButtons(r));
      list.append(card);
    });
  }

  // The report open in the sheet, so a late answer for another is dropped.
  let opened = null;
  const sheetError = (text) => { $('sheet-error').textContent = text; $('sheet-error').hidden = !text; };
  // What was just done, said for a few seconds.
  let doneTimer = 0;
  const done = (id, text) => {
    ['reports-done', 'accounts-done'].forEach((x) => { $(x).hidden = true; });
    $(id).textContent = text;
    $(id).hidden = !text;
    clearTimeout(doneTimer);
    doneTimer = setTimeout(() => { $(id).hidden = true; }, 8000);
  };

  async function openReport(r) {
    opened = r;
    $('sheet-title').textContent = REASONS[r.reason] || r.reason;
    $('sheet-sub').textContent = aboutOf(r) + ' · do ' + (r.reporter || 'không rõ') + ' báo · ' + dayLabel(vnDay(r.created_at));
    $('sheet-content').replaceChildren(Object.assign(div('muted small'), { textContent: 'Đang tải…' }));
    $('sheet-actions').replaceChildren();
    sheetError('');
    if (!$('report-sheet').open) $('report-sheet').showModal();
    try {
      const res = await signedCall('/reports/content', { method: 'POST', body: JSON.stringify({ id: r.id }) });
      if (opened !== r) return;
      if (!res) { $('report-sheet').close(); return; }
      if (!res.ok) { $('sheet-content').replaceChildren(); sheetError(message(res.body)); return; }
      drawReport(r, res.body);
    } catch {
      if (opened !== r) return;
      $('sheet-content').replaceChildren();
      sheetError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
  }

  function drawReport(r, c) {
    const box = $('sheet-content');
    box.replaceChildren();
    box.classList.toggle('veiled', VEILED.has(r.reason) && !!(c.post || (c.person && c.person.recent.length)));
    if (box.classList.contains('veiled')) {
      const veil = div('veil');
      const show = document.createElement('button');
      show.type = 'button';
      show.className = 'mini';
      show.textContent = 'Hiện';
      show.addEventListener('click', () => { box.classList.remove('veiled'); veil.remove(); });
      veil.append(span('Có thể là nội dung nhạy cảm nên đang làm mờ.'), show);
      box.append(veil);
    }
    if (r.note) box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Người báo cáo ghi: “' + r.note + '”' }));

    if (c.post) {
      const media = div('media');
      if (c.post.kind === 'video') {
        const v = document.createElement('video');
        v.controls = true;
        v.playsInline = true;
        v.preload = 'metadata';
        if (c.post.posterUrl) v.poster = c.post.posterUrl;
        if (c.post.url) v.src = c.post.url;
        media.append(v);
      } else if (c.post.url) {
        const img = document.createElement('img');
        img.alt = 'Ảnh bị báo cáo';
        img.src = c.post.url;
        media.append(img);
      }
      if (c.post.url) box.append(media);
      else box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Không lấy được tệp của bài này.' }));
      const line = [(c.post.kind === 'video' ? 'Video' : 'Ảnh') + ' đăng ' + vnStamp(c.post.createdAt)];
      if (c.post.caption) line.push('chú thích “' + c.post.caption + '”');
      box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: line.join(', ') }));
    } else if ((r.actions || []).some((a) => a.action === 'remove_post')) {
      box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Bài này đã được gỡ.' }));
    } else if (!r.is_group && r.post_gone && !r.reported_id) {
      box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Bài hoặc tài khoản này không còn nữa.' }));
    }

    if (c.person) {
      const p = c.person;
      const who = div('user');
      const names = div('');
      names.append(span(p.username, 'mname'));
      if (p.suspended) names.append(' ', chip('Đã khoá', 'off'));
      const sub = document.createElement('small');
      sub.textContent = [p.displayName && p.displayName !== p.username ? p.displayName : '', 'tham gia ' + dayLabel(vnDay(p.joinedAt)), fmt(p.posts) + ' bài'].filter(Boolean).join(' · ');
      names.append(sub);
      who.append(avatar({ avatar: p.avatar, username: p.username, display_name: p.displayName }), names);
      box.append(who);
      // Someone reported, not a photo: what they post is what can be seen.
      if (!c.post && p.recent.length) {
        const grid = div('thumbs');
        p.recent.forEach((t) => {
          const img = document.createElement('img');
          img.alt = (t.kind === 'video' ? 'Video' : 'Ảnh') + ' đăng ' + vnStamp(t.createdAt);
          img.loading = 'lazy';
          if (t.url) img.src = t.url;
          grid.append(img);
        });
        box.append(Object.assign(document.createElement('h3'), { textContent: 'Bài gần đây' }), grid);
      }
    }

    if (c.group) {
      box.append(Object.assign(document.createElement('p'), {
        className: 'said',
        textContent: 'Nhóm “' + (c.group.name || 'không rõ tên') + '”' + (c.group.gone ? ', đã giải tán.' : ', ' + fmt(c.group.members) + ' người.') +
          ' Tin nhắn trong nhóm là riêng tư nên không xem được ở đây.',
      }));
    }
    drawSheetActions(r, c);
  }

  function drawSheetActions(r, c) {
    const box = $('sheet-actions');
    box.replaceChildren();
    const button = (text, cls, run) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = text;
      b.addEventListener('click', async () => {
        sheetError('');
        box.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        try { await run(); } finally { box.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
      });
      box.append(b);
    };
    if (c.post) button('Gỡ bài này', 'danger', () => removePost(r));
    if (c.person) {
      const p = c.person;
      button(p.suspended ? 'Mở khoá tài khoản' : 'Khoá tài khoản', p.suspended ? '' : 'danger', async () => {
        const ok = await setSuspended(p, !p.suspended, r.id, sheetError);
        if (ok) { $('report-sheet').close(); await load(); }
      });
    }
    button(r.reviewed_at ? 'Bỏ đánh dấu' : 'Đánh dấu đã xem', '', async () => {
      const ok = await markReviewed(r, sheetError);
      if (ok) drawSheetActions(r, c);
    });
  }

  async function removePost(r) {
    if (!confirm('Gỡ bài này?\n\nBài bị xoá với mọi người, cả người đăng, và không lấy lại được. Không ai được báo.')) return;
    try {
      const res = await signedCall('/reports/remove-post', { method: 'POST', body: JSON.stringify({ id: r.id }) });
      if (!res) { $('report-sheet').close(); return; }
      if (!res.ok) {
        sheetError(message(res.body));
        if (res.status === 409) await load();
        return;
      }
      $('report-sheet').close();
      done('reports-done', 'Đã gỡ bài. Các báo cáo về bài này được đánh dấu đã xem.');
      await load();
    } catch {
      sheetError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
  }

  // Keeps someone out, or lets them back in; true once the server has.
  async function setSuspended(person, on, reportId, onError, doneId = 'reports-done') {
    const name = person.username || 'này';
    const ask = on
      ? 'Khoá tài khoản ' + name + '?\n\nHọ bị đăng xuất trên mọi máy ngay, không đăng nhập lại được và không nhận thông báo nữa. Ảnh của họ vẫn còn: bài nào cần gỡ thì gỡ riêng. Không ai được báo.'
      : 'Mở khoá tài khoản ' + name + '?\n\nHọ đăng nhập lại được như trước.';
    if (!confirm(ask)) return false;
    try {
      const res = await signedCall('/accounts/suspend', { method: 'POST', body: JSON.stringify({ userId: person.id, suspended: on, reportId: reportId || null }) });
      if (!res) { if ($('report-sheet').open) $('report-sheet').close(); return false; }
      if (!res.ok) { onError(message(res.body)); return false; }
      done(doneId, on ? 'Đã khoá tài khoản ' + name + '.' : 'Đã mở khoá tài khoản ' + name + '.');
      return true;
    } catch {
      onError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
      return false;
    }
  }

  $('sheet-close').addEventListener('click', () => $('report-sheet').close());
  // A tap on the dimmed page closes it too.
  $('report-sheet').addEventListener('click', (e) => { if (e.target === $('report-sheet')) $('report-sheet').close(); });
  // Closed: the video stops and its signed links go with it.
  $('report-sheet').addEventListener('close', () => { opened = null; $('sheet-content').replaceChildren(); $('sheet-actions').replaceChildren(); });

  function reviewButton(r) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini';
    b.textContent = r.reviewed_at ? 'Bỏ đánh dấu' : 'Đánh dấu đã xem';
    b.addEventListener('click', () => review(r, b));
    return b;
  }

  async function review(r, button) {
    const error = (text) => { $('reports-error').textContent = text; $('reports-error').hidden = !text; };
    error('');
    button.disabled = true;
    try { await markReviewed(r, error); } finally { button.disabled = false; }
  }

  // Marks a report looked at, or not; true once the server has.
  async function markReviewed(r, onError) {
    try {
      const res = await signedCall('/reports/review', { method: 'POST', body: JSON.stringify({ id: r.id, reviewed: !r.reviewed_at }) });
      if (!res) { if ($('report-sheet').open) $('report-sheet').close(); return false; }
      if (!res.ok) { onError(message(res.body)); return false; }
      const was = !!r.reviewed_at;
      r.reviewed_at = res.body.reviewedAt;
      if (data && was !== !!r.reviewed_at) data.reportsWaiting = Math.max(0, (data.reportsWaiting || 0) + (was ? 1 : -1));
      if (data) render();
      return true;
    } catch {
      onError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
      return false;
    }
  }

  const JOBS = {
    'locket-drain-notifications': 'Gửi thông báo',
    'locket-keep-api-warm': 'Giữ máy chủ sẵn sàng',
    'locket-anniversary-reminders': 'Nhắc ngày kỷ niệm',
    'locket-purge-rate-limits': 'Dọn bộ đếm chống spam',
    'locket-purge-cron-history': 'Dọn nhật ký',
    'christmas-2026-announce': 'Báo chiến dịch Giáng sinh',
    'christmas-2026-pay': 'Trả thưởng Giáng sinh',
  };
  // What a schedule's own words leave out: both Christmas jobs unschedule
  // themselves when they are done (20261205000300).
  const JOB_NOTES = {
    'christmas-2026-announce': 'một lần',
    'christmas-2026-pay': 'đến 03/01',
  };
  const pad2 = (n) => String(n).padStart(2, '0');
  // pg_cron's schedule (GMT) in Vietnam's time. An older database sends no
  // schedule, only whether it runs every minute.
  const isDated = (s) => /^\d+ \d+ \d+ \d+ \*$/.test(s || '');
  function planOf(j) {
    const s = j.schedule, note = JOB_NOTES[j.name];
    let plan;
    if (!s) plan = j.every_minute ? 'Mỗi phút' : 'Mỗi ngày';
    else if (s === '* * * * *') plan = 'Mỗi phút';
    else {
      const f = s.split(' ').map(Number);
      if (/^\d+ \d+ \* \* \*$/.test(s)) plan = 'Mỗi ngày ' + pad2((f[1] + 7) % 24) + ':' + pad2(f[0]);
      else if (isDated(s)) {
        const t = new Date(Date.UTC(2026, f[3] - 1, f[2], f[1] + 7, f[0]));
        plan = 'Ngày ' + pad2(t.getUTCDate()) + '/' + pad2(t.getUTCMonth() + 1) + ' lúc ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
      } else plan = s + ' (giờ GMT)';
    }
    return note ? plan + ', ' + note : plan;
  }
  const vnTime = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
  const vnStamp = (iso) => vnTime(iso) + ' ' + dayLabel(vnDay(iso));
  const jobState = (j) => (!j.active ? ['Đã tắt', 'bad']
    : j.late ? ['Không chạy đúng giờ', 'bad']
    : !j.last_at ? [isDated(j.schedule) ? 'Chờ đến ngày chạy' : 'Chưa chạy lần nào', 'muted']
    : j.last_status === 'failed' ? ['Lần cuối bị lỗi', 'bad']
    : ['Đang chạy tốt', 'fresh']);

  function renderHealth() {
    const h = data.server, line = $('health'), body = $('jobs'), list = $('jobs-m');
    const set = (text, cls) => { line.textContent = text; line.className = 'health flush ' + cls; };
    body.replaceChildren();
    list.replaceChildren();
    if (!h) {
      set('Chưa đọc được tình trạng máy chủ.', 'care');
      $('server-line').textContent = '—';
      return emptyRow(body, list, 'Chưa đọc được.', 5);
    }
    const q = h.queue || {}, c = h.calls, jobs = h.jobs || [];
    const wrong = jobs.filter((j) => jobState(j)[1] === 'bad');
    const problems = [];
    if (q.stuck) problems.push(fmt(q.stuck) + ' thông báo bị kẹt từ ' + vnStamp(q.stuck_since));
    wrong.forEach((j) => problems.push((JOBS[j.name] || j.name) + ': ' + jobState(j)[0].toLowerCase()));
    if (c && !c.ok) problems.push(c.bad ? 'máy chủ không trả lời lần nào trong 1 giờ qua' : 'không có lần gọi nào trong 1 giờ qua');
    // A call that failed now and then is worth knowing, not an alarm; nor is
    // what could not be read good news.
    if (problems.length) set('Máy chủ có vấn đề: ' + problems.join('; ') + '.', 'broken');
    else if (!c || !h.jobs) set('Chưa đọc được hết tình trạng máy chủ.', 'care');
    else if (c.bad) set('Máy chủ đang chạy, nhưng ' + fmt(c.bad) + ' lần gọi bị lỗi trong 1 giờ qua.', 'care');
    else set('Máy chủ đang chạy tốt.', 'good');
    $('server-line').textContent = fmt(q.waiting) + ' thông báo đang chờ gửi · ' + fmt(q.stuck) + ' bị kẹt'
      + (c ? ' · 1 giờ qua: ' + fmt(c.ok) + ' lần gọi được, ' + fmt(c.bad) + ' lần lỗi' : '');
    if (!jobs.length) return emptyRow(body, list, 'Chưa đọc được các việc tự động.', 5);
    jobs.forEach((j) => {
      const name = JOBS[j.name] || j.name, [text, cls] = jobState(j);
      const when = j.last_at ? vnStamp(j.last_at) : '—', plan = planOf(j);
      const tr = document.createElement('tr');
      cell(tr, name);
      cell(tr, plan);
      cell(tr, when);
      cell(tr, fmt(j.failed_7d), 'num' + (j.failed_7d ? ' warn' : ''));
      cell(tr, text, cls);
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(name, 'mname'), span(text, 'small ' + cls));
      const meta = div('mmeta');
      meta.append(plan + ' · gần nhất ' + when);
      if (j.failed_7d) meta.append(' · ', span(fmt(j.failed_7d) + ' lỗi trong 7 ngày', 'warn'));
      card.append(head, meta);
      list.append(card);
    });
  }

  function renderPushes() {
    const body = $('missed'), list = $('missed-m');
    body.replaceChildren();
    list.replaceChildren();
    const p = data.pushes;
    $('push-line').textContent = p
      ? fmt(p.sent) + ' đã gửi · ' + fmt(p.no_device) + ' không có máy nhận · ' + fmt(p.failed) + ' gửi lỗi'
      : '—';
    const rows = data.missed || [];
    if (!rows.length) return emptyRow(body, list, 'Không ai bị mất thông báo.', 4);
    const platforms = new Map(data.view.map((a) => [a.username, a.platform]));
    rows.forEach((m) => {
      const ok = !!platforms.get(m.username);
      const now = () => span(ok ? 'Đã nhận lại được' : 'Vẫn chưa có máy', ok ? 'fresh' : 'warn');
      const day = dayLabel(vnDay(m.last_at));
      const tr = document.createElement('tr');
      cell(tr, m.username);
      cell(tr, fmt(m.count), 'num');
      cell(tr, day);
      cell(tr, now());
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(m.username, 'mname'), span(fmt(m.count) + ' thông báo · ' + day, 'mmeta'));
      const meta = div('mmeta');
      meta.append(now());
      card.append(head, meta);
      list.append(card);
    });
  }

  // The account's picture, or its initial: none set, or one that did not load
  // (a link lives two hours, so a page left open outlives it).
  function avatar(a) {
    const box = div('avatar');
    box.setAttribute('aria-hidden', 'true');
    const initial = [...(a.display_name || a.username).trim()][0] || '?';
    if (!a.avatar) { box.textContent = initial.toUpperCase(); return box; }
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => { box.textContent = initial.toUpperCase(); });
    img.src = a.avatar;
    box.append(img);
    return box;
  }

  // "🇻🇳 Việt Nam" from "VN", in Vietnamese where the browser knows the name.
  const regionNames = (() => { try { return new Intl.DisplayNames(['vi'], { type: 'region' }); } catch { return null; } })();
  const countryLabel = (code) => {
    const flag = [...code].map((c) => String.fromCodePoint(0x1f1a5 + c.charCodeAt(0))).join('');
    let name = code;
    try { name = (regionNames && regionNames.of(code)) || code; } catch {}
    return flag + ' ' + name;
  };

  // Real people by the country they were last seen in, most first.
  function renderCountries(real) {
    const counts = new Map();
    real.forEach((a) => counts.set(a.country || '', (counts.get(a.country || '') || 0) + 1));
    const known = [...counts].filter(([c]) => c).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
    const box = $('countries');
    box.replaceChildren('Người dùng thật theo nước: ');
    if (!known.length) { box.append(span('chưa rõ ai ở đâu', 'muted')); return; }
    known.forEach(([c, n], i) => {
      if (i) box.append(' · ');
      const item = span(countryLabel(c) + ' ', 'nowrap');
      const b = document.createElement('b');
      b.textContent = fmt(n);
      item.append(b);
      box.append(item);
    });
    if (counts.get('')) box.append(' · ', span('chưa rõ ' + fmt(counts.get('')), 'muted nowrap'));
  }

  // ---- Christmas 2026 ---------------------------------------------------
  // Shown from a week before it starts until a month after its last payout.
  function renderCampaign(now) {
    const c = data.campaign, box = $('campaign');
    const t = (iso) => new Date(iso).getTime(), at = now.getTime();
    box.hidden = !c || at < t(c.announce_at) - 7 * 864e5 || at > t(c.posts_until) + 30 * 864e5;
    if (box.hidden) return;
    const pairs = c.pairs || [];
    const eligible = pairs.filter((p) => Number(p.photos) > 0);
    const paid = pairs.filter((p) => p.paid);
    const waiting = eligible.length - paid.length;
    $('k-joined').textContent = fmt(pairs.length);
    $('k-eligible').textContent = fmt(eligible.length);
    $('k-paid').textContent = fmt(c.paid_people);
    $('k-pairs').textContent = fmt(paid.length);
    let text, cls = '';
    if (at < t(c.announce_at)) {
      text = 'Chưa bắt đầu. 20:00 ngày 15/12 sẽ gửi thông báo tới mọi người có máy nhận thông báo.';
    } else {
      const queued = Number(c.announced), sent = Number(c.announce_sent);
      if (!queued) {
        text = 'Đã quá giờ báo mà chưa có thông báo nào được gửi. Xem việc "Báo chiến dịch Giáng sinh" ở phần Tình trạng máy chủ.';
        cls = 'bad';
      } else {
        text = 'Đã báo tới ' + fmt(sent) + ' người' + (queued > sent ? ' (' + fmt(queued - sent) + ' người chưa nhận được)' : '') + '.';
      }
      if (at >= t(c.posts_until)) {
        text += ' Chiến dịch đã kết thúc.';
        if (waiting > 0) { text += ' ' + fmt(waiting) + ' lời mời đủ điều kiện mà chưa được trả.'; cls = 'bad'; }
      } else {
        if (at >= t(c.joins_until)) text += ' Đã hết hạn mời; ai đã vào vẫn được tính khi đăng ảnh đến 03/01.';
        if (waiting > 0) text += ' ' + fmt(waiting) + ' lời mời đủ điều kiện, sẽ được trả lúc 20:30.';
      }
    }
    $('campaign-line').textContent = text;
    $('campaign-line').className = 'small flush' + (cls ? ' ' + cls : '');

    const body = $('campaign-rows'), list = $('campaign-m');
    body.replaceChildren();
    list.replaceChildren();
    if (!pairs.length) {
      return emptyRow(body, list, at < t(c.announce_at) ? 'Chưa có ai: chiến dịch bắt đầu ngày 15/12.' : 'Chưa có ai vào qua link mời.', 5);
    }
    const state = (p) => (p.paid ? chip('Đã nhận', 'paid')
      : Number(p.photos) > 0 ? chip(at < t(c.posts_until) ? 'Chờ trả 20:30' : 'Chưa được trả', 'gift')
      : span('Chưa đăng ảnh', 'muted'));
    pairs.forEach((p) => {
      const tr = document.createElement('tr');
      cell(tr, p.inviter);
      cell(tr, p.invitee);
      cell(tr, vnStamp(p.joined_at));
      cell(tr, fmt(p.photos), 'num');
      cell(tr, state(p));
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(p.inviter + ' → ' + p.invitee, 'mname'), state(p));
      card.append(head, Object.assign(div('mmeta'), { textContent: 'Vào lúc ' + vnStamp(p.joined_at) + ' · ' + fmt(p.photos) + ' ảnh' }));
      list.append(card);
    });
  }

  // ---- do new people stay -----------------------------------------------
  // People in the "Người dùng" group only: the developer's own accounts came
  // back every week and would carry the numbers.
  const AFTER = [1, 2, 4];
  const mondayOf = (day) => shift(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const ratio = (n, of) => {
    if (!of) return span('—', 'dash');
    const box = document.createElement('span');
    box.append(Math.round((n / of) * 100) + '%');
    const small = document.createElement('small');
    small.textContent = fmt(n) + '/' + fmt(of) + ' người';
    box.append(small);
    return box;
  };
  const ratioText = (n, of) => (of ? Math.round((n / of) * 100) + '% (' + fmt(n) + '/' + fmt(of) + ')' : 'chưa đến');

  function renderRetention(accounts, today) {
    const body = $('cohorts'), list = $('cohorts-m'), funnel = $('funnel');
    body.replaceChildren();
    list.replaceChildren();
    funnel.replaceChildren();
    // An older database sends neither the weeks nor the first steps.
    if (accounts.length && !('active_weeks' in accounts[0])) {
      funnel.append(span('Máy chủ chưa gửi số này (cần bản cập nhật của admin_overview).', 'muted'));
      return emptyRow(body, list, 'Chưa có số.', 7);
    }
    const people = accounts.filter((a) => a.group === 'Người dùng' && a.joined);
    const daysIn = (a) => Math.round((new Date(today) - new Date(a.joined)) / 864e5);
    // Of those whose week k after joining is over, who did something in it.
    const kept = (group, k) => {
      const due = group.filter((a) => daysIn(a) >= 7 * k + 7);
      return [due.filter((a) => (a.active_weeks || []).includes(k)).length, due.length];
    };
    renderFunnel(funnel, people);

    const weeks = new Map();
    people.forEach((a) => {
      const w = mondayOf(a.joined);
      if (!weeks.has(w)) weeks.set(w, []);
      weeks.get(w).push(a);
    });
    const rows = [...weeks.entries()].sort((x, y) => y[0].localeCompare(x[0]))
      .map(([w, group]) => ({ label: dayLabel(w).slice(0, 5) + ' – ' + dayLabel(shift(w, 6)).slice(0, 5), group }));
    if (rows.length > 1) rows.push({ label: 'Tất cả', group: people, total: true });
    if (!rows.length) return emptyRow(body, list, 'Chưa có người dùng nào.', 7);
    rows.forEach(({ label, group, total }) => {
      const friends = group.filter((a) => a.first_friend_at).length;
      const posted = group.filter((a) => a.first_post_at).length;
      const tr = document.createElement('tr');
      if (total) tr.className = 'total';
      cell(tr, label);
      cell(tr, fmt(group.length), 'num');
      cell(tr, ratio(friends, group.length), 'num');
      cell(tr, ratio(posted, group.length), 'num');
      AFTER.forEach((k) => cell(tr, ratio(...kept(group, k)), 'num'));
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(total ? label : 'Tuần ' + label, 'mname'), span(fmt(group.length) + ' người mới', 'mmeta'));
      const steps = div('mmeta');
      steps.textContent = 'Có bạn ' + ratioText(friends, group.length) + ' · đăng ảnh ' + ratioText(posted, group.length);
      const back = div('mmeta');
      back.textContent = AFTER.map((k) => 'sau ' + k + ' tuần ' + ratioText(...kept(group, k))).join(' · ');
      card.append(head, steps, back);
      list.append(card);
    });
  }

  function renderFunnel(box, people) {
    const total = people.length;
    const withinDay = (a, at) => at && new Date(at) - new Date(a.joined_at) <= 864e5;
    const friend = people.filter((a) => a.first_friend_at);
    const both = friend.filter((a) => a.first_post_at);
    const photoAlone = people.filter((a) => a.first_post_at && !a.first_friend_at).length;
    const widgets = Array.isArray(data.widgets) ? data.widgets.find((d) => d.opened > 0) : null;
    const steps = [
      { label: 'Đăng ký', n: total, of: total },
      { label: 'Có ít nhất một bạn', n: friend.length, of: total,
        note: fmt(friend.filter((a) => withinDay(a, a.first_friend_at)).length) + ' người trong ngày đầu' },
      { label: 'Có bạn và đã đăng ảnh', n: both.length, of: total,
        note: fmt(both.filter((a) => withinDay(a, a.first_post_at)).length) + ' người đăng ảnh đầu tiên trong ngày đầu'
          + (photoAlone ? '; ' + fmt(photoAlone) + ' người khác đăng ảnh mà chưa có bạn' : '') },
      widgets
        ? { label: 'Đặt widget', n: widgets.widget, of: widgets.opened, anon: true,
            note: 'theo máy mở app ngày ' + dayLabel(widgets.day).slice(0, 5) + ', không theo tài khoản' }
        : { label: 'Đặt widget', n: null, of: 0, anon: true, note: 'chưa có số (máy bản 1.1.4 trở lên gửi từ ngày hôm sau)' },
    ];
    steps.forEach((s) => {
      const row = div('step');
      const name = div('');
      name.append(s.label);
      if (s.note) name.append(Object.assign(document.createElement('small'), { textContent: s.note }));
      const bar = div('bar' + (s.anon ? ' anon' : ''));
      const fill = document.createElement('i');
      fill.style.width = s.of ? Math.round((s.n / s.of) * 100) + '%' : '0';
      bar.append(fill);
      const n = div('n');
      if (s.n === null) n.append(span('—', 'muted'));
      else {
        const b = document.createElement('b');
        b.textContent = s.anon ? fmt(s.n) + ' trên ' + fmt(s.of) + ' máy' : fmt(s.n);
        n.append(b);
        if (!s.anon && s.of && s !== steps[0]) n.append(' · ' + Math.round((s.n / s.of) * 100) + '%');
        if (s.anon && s.of) n.append(' · ' + Math.round((s.n / s.of) * 100) + '%');
      }
      row.append(name, bar, n);
      box.append(row);
    });
  }

  // Phones with a Nook widget on the newest finished day that has numbers:
  // anonymous counts from 1.1.4 on, test phones included.
  function renderWidgets() {
    const box = $('widgets');
    const days = data.widgets;
    box.hidden = !Array.isArray(days);
    if (box.hidden) return;
    const last = days.find((d) => d.opened > 0);
    box.replaceChildren('Widget: ');
    if (!last) { box.append(span('chưa có số (máy bản 1.1.4 trở lên gửi từ ngày hôm sau)', 'muted')); return; }
    const b = document.createElement('b');
    b.textContent = fmt(last.widget) + ' trên ' + fmt(last.opened);
    box.append(b, ' máy mở app ngày ' + dayLabel(last.day).slice(0, 5) + ' có widget');
    const kinds = [['home', 'màn hình chính'], ['couple', 'màn hình khoá'], ['note', 'lời nhắn']]
      .filter(([k]) => last[k] > 0)
      .map(([k, label]) => label + ' ' + fmt(last[k]));
    if (kinds.length) box.append(span(' (' + kinds.join(' · ') + ')', 'muted'));
  }

  // A total, and under it how much of it came in the last 7 days.
  const withWeek = (total, week) => {
    const box = document.createElement('span');
    box.append(fmt(total));
    const small = document.createElement('small');
    small.textContent = Number(week || 0) ? '+' + fmt(week) + ' trong 7 ngày' : 'không có trong 7 ngày';
    box.append(small);
    return box;
  };

  // Green on the newest version; nothing known reads as a dash.
  const versionClass = (v) => (v === LATEST ? 'fresh' : v ? '' : 'muted');

  // A version as one number to compare: "1.1.5+41", "≤ 1.0.8" and
  // "1.1 – 1.1.1" by their first number; nothing known is -1.
  const versionRank = (v) => {
    const m = /\d+(?:\.\d+)*/.exec(v || '');
    if (!m) return -1;
    const p = m[0].split('.').map(Number);
    return ((p[0] || 0) * 1000 + (p[1] || 0)) * 1000 + (p[2] || 0);
  };
  // Search ignores case and Vietnamese marks, as the app's own search does.
  const fold = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  // Each column's value, and which way it sorts first: numbers and times
  // biggest first, words A to Z. Nothing known goes last either way.
  const SORTS = {
    name: [(a) => a.username, 1],
    group: [(a) => a.group, 1],
    version: [(a) => (a.version ? versionRank(a.version) : null), -1],
    last: [(a) => a.last_active_at || null, -1],
    joined: [(a) => a.joined_at || null, -1],
    posts: [(a) => Number(a.posts), -1],
    messages: [(a) => Number(a.messages), -1],
    friends: [(a) => Number(a.friends), -1],
    platform: [(a) => deviceNames(a.platform) || null, 1],
    country: [(a) => (a.country ? countryLabel(a.country) : null), 1],
    plus: [(a) => ({ 'Trả tiền': 0, 'Tặng': 1 })[a.plus] ?? null, 1],
  };
  let sortKey = 'last', sortDir = -1;
  const byColumn = (a, b) => {
    const value = SORTS[sortKey][0], x = value(a), y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const d = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'vi');
    return d * sortDir || (b.last_active_at || '').localeCompare(a.last_active_at || '');
  };
  const sortBy = (key) => {
    if (key === sortKey) sortDir = -sortDir; else { sortKey = key; sortDir = SORTS[key][1]; }
    if ([...$('sort').options].some((o) => o.value === key)) $('sort').value = key;
    if (data) renderAccounts();
  };
  document.querySelectorAll('#accounts-head th[data-sort]').forEach((th) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sort';
    b.textContent = th.textContent;
    b.addEventListener('click', () => sortBy(th.dataset.sort));
    th.replaceChildren(b);
  });
  $('sort').addEventListener('change', () => { sortKey = ''; sortBy($('sort').value); });
  $('q').addEventListener('input', () => data && renderAccounts());

  function renderAccounts() {
    const g = $('group').value, q = fold($('q').value.trim());
    const rows = data.view
      .filter((a) => (!g || a.group === g) && (!q || fold(a.username + ' ' + (a.display_name || '')).includes(q)))
      .sort(byColumn);
    document.querySelectorAll('#accounts-head th[data-sort]').forEach((th) => {
      if (th.dataset.sort === sortKey) th.setAttribute('aria-sort', sortDir > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    const none = q ? 'Không có tài khoản nào khớp "' + $('q').value.trim() + '"' + (g ? ' trong nhóm này.' : '.') : 'Không có tài khoản nào trong nhóm này.';
    const body = $('accounts');
    body.replaceChildren();
    rows.forEach((a) => {
      const tr = document.createElement('tr');
      const who = div('user');
      const names = div('');
      names.append(a.username);
      if (a.display_name && a.display_name !== a.username) { const n = document.createElement('small'); n.textContent = a.display_name; names.append(n); }
      if (a.suspended_until) {
        const off = div('offrow');
        off.append(chip('Đã khoá', 'off'), unsuspendButton(a));
        names.append(off);
      }
      who.append(avatar(a), names);
      cell(tr, who);
      cell(tr, chip(a.group, REAL.includes(a.group) ? 'real' : ''));
      cell(tr, a.version || '—', versionClass(a.version));
      cell(tr, away(a.days_away), a.active24 ? 'fresh' : a.active7 ? '' : 'away');
      cell(tr, dayLabel(a.joined));
      cell(tr, withWeek(a.posts, a.posts_7d), 'num');
      cell(tr, withWeek(a.messages, a.messages_7d), 'num');
      cell(tr, fmt(a.friends), 'num');
      if (a.platform) cell(tr, deviceNames(a.platform)); else cell(tr, 'Không nhận thông báo', 'warn');
      cell(tr, a.country ? countryLabel(a.country) : '—', a.country ? 'country' : 'muted');
      cell(tr, a.plus === 'Trả tiền' ? chip('Trả tiền', 'paid')
        : a.plus === 'Tặng' ? chip(a.plus_until ? 'Tặng, đến ' + dayLabel(vnDay(a.plus_until)) : 'Tặng, không hạn', 'gift')
        : '—');
      body.append(tr);
    });
    if (!rows.length) {
      const tr = document.createElement('tr');
      cell(tr, none, 'muted').colSpan = 11;
      body.append(tr);
    }

    // The same rows as cards, for a phone.
    const list = $('accounts-m');
    list.replaceChildren(...rows.map((a) => {
      const person = div('mcard mperson');
      const card = div('mbody');
      person.append(avatar(a), card);
      const head = div('mrow');
      const who = div('');
      who.append(span(a.username, 'mname'));
      if (a.display_name && a.display_name !== a.username) who.append(span(' · ' + a.display_name, 'mmeta'));
      head.append(who, chip(a.group, REAL.includes(a.group) ? 'real' : ''));
      const when = div('mmeta');
      when.append(span(away(a.days_away), a.active24 ? 'fresh' : ''), ' · tham gia ' + dayLabel(a.joined));
      if (a.version) when.append(' · ', span('bản ' + a.version, versionClass(a.version)));
      if (a.country) when.append(' · ', span(countryLabel(a.country)));
      const stats = div('mrow');
      const device = deviceNames(a.platform);
      stats.append(
        span([fmt(a.posts) + ' bài', fmt(a.messages) + ' tin đã gửi', fmt(a.friends) + ' bạn', device].filter(Boolean).join(' · '), 'mmeta'),
        a.plus === 'Trả tiền' ? chip('Trả tiền', 'paid')
          : a.plus === 'Tặng' ? chip(a.plus_until ? 'Plus đến ' + dayLabel(vnDay(a.plus_until)) : 'Plus tặng', 'gift')
          : span('', ''),
      );
      // What a total from the start cannot say: whether they still do it.
      const week = div('mmeta');
      week.textContent = '7 ngày qua: ' + fmt(a.posts_7d) + ' bài, ' + fmt(a.messages_7d) + ' tin';
      card.append(head, when, stats, week);
      if (a.suspended_until) {
        const off = div('offrow');
        off.append(chip('Đã khoá', 'off'), unsuspendButton(a));
        card.append(off);
      }
      if (!a.platform) {
        const noPush = div('mmeta');
        noPush.append(span('Không nhận thông báo', 'warn'));
        card.append(noPush);
      }
      return person;
    }));
    if (!rows.length) list.append(Object.assign(div('mcard mmeta'), { textContent: none }));
    const column = document.querySelector('#accounts-head th[data-sort="' + sortKey + '"]');
    $('accounts-count').textContent = rows.length + ' tài khoản' + (g ? ' trong nhóm ' + g : '')
      + (sortKey === 'last' && sortDir < 0 ? ', mới hoạt động nhất ở trên.'
        : ', xếp theo cột "' + column.textContent + '"' + (sortDir === SORTS[sortKey][1] ? '.' : ', ngược lại.'));
  }

  function unsuspendButton(a) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini';
    b.textContent = 'Mở khoá';
    b.addEventListener('click', async () => {
      const error = (text) => { $('accounts-error').textContent = text; $('accounts-error').hidden = !text; };
      error('');
      b.disabled = true;
      try {
        if (await setSuspended({ id: a.id, username: a.username }, false, null, error, 'accounts-done')) await load();
      } finally { b.disabled = false; }
    });
    return b;
  }

  // Whether an account's version, as the overview words it ("1.1.5",
  // "1.0.9", "1.1 – 1.1.1", "≤ 1.0.8", "1.1 trở lên"), covers a crash's
  // "1.1.5+41".
  function covers(label, v) {
    const r = versionRank(v), nums = (label.match(/\d+(?:\.\d+)*/g) || []).map(versionRank);
    if (!nums.length || r < 0) return false;
    if (label.startsWith('≤')) return r <= nums[0];
    if (label.includes('trở lên')) return r >= nums[0];
    if (nums.length === 2) return r >= nums[0] && r <= nums[1];
    return r === nums[0];
  }
  // A version is still in use when an account opened it in the last week,
  // or it is the App Store's or newer (TestFlight). Most of the reports came
  // from 1.0.4 and 1.0.5 phones signed out long ago, getting 403s.
  const IN_USE_DAYS = 7;
  let allCrashes = false;
  $('crashes-all').addEventListener('click', () => { allCrashes = !allCrashes; if (data) renderCrashes(); });

  function renderCrashes() {
    const body = $('crashes'), list = $('crashes-m');
    body.replaceChildren();
    list.replaceChildren();
    const now = new Date(data.generatedAt || Date.now());
    const latest = versionRank(LATEST);
    const opened = data.view
      .filter((a) => a.version && a.version_at && now - new Date(a.version_at) <= IN_USE_DAYS * 864e5)
      .map((a) => a.version);
    const inUse = (v) => v !== 'unknown' && (versionRank(v) >= latest || opened.some((label) => covers(label, v)));
    const shown = allCrashes ? data.crashes : data.crashes.filter((c) => inUse(c.app_version));
    const hiddenTimes = data.crashes.filter((c) => !shown.includes(c)).reduce((n, c) => n + Number(c.count), 0);
    const toggle = $('crashes-all');
    toggle.hidden = !allCrashes && !hiddenTimes;
    toggle.textContent = allCrashes ? 'Chỉ hiện bản còn người dùng' : 'Hiện cả bản cũ (' + fmt(hiddenTimes) + ' lần)';
    $('crashes-note').textContent = '30 ngày qua, gộp theo phiên bản và loại lỗi. Phần lớn là lỗi mạng hoặc link ảnh hết hạn mà app đã tự xử lý, không phải app bị văng. '
      + 'Lỗi của bản đang bán trên App Store (' + LATEST + ') có viền đỏ; bản số cao hơn là bản thử (TestFlight, Google Play nội bộ).'
      + (allCrashes ? '' : ' Đang ẩn các bản không còn tài khoản nào mở trong ' + IN_USE_DAYS + ' ngày qua.');
    if (!shown.length) {
      return emptyRow(body, list, data.crashes.length ? 'Các bản còn người dùng không gửi lỗi nào trong 30 ngày qua.' : 'Không có lỗi nào trong 30 ngày qua.', 4);
    }
    const label = (v, card) => {
      if (v === 'unknown') return card ? chip('Không rõ bản', '') : 'Không rõ';
      const r = versionRank(v);
      if (r === latest) return chip(v, 'new');
      if (r > latest) return chip(v + ' · bản thử', 'test');
      return card ? chip(v, '') : v;
    };
    shown.forEach((c) => {
      const card = div('mcard');
      const head = div('mrow');
      head.append(label(c.app_version, true), span(fmt(c.count) + ' lần · ' + dayLabel(vnDay(c.last_at)), 'mmeta'));
      card.append(head, Object.assign(div('mkind'), { textContent: c.kind }));
      list.append(card);
      const tr = document.createElement('tr');
      cell(tr, label(c.app_version, false));
      cell(tr, c.kind, 'msg');
      cell(tr, fmt(c.count), 'num');
      cell(tr, dayLabel(vnDay(c.last_at)));
      body.append(tr);
    });
  }

  load();
})();
