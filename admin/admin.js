(() => {
  // Our own address (api-proxy/ in the app repo), so the server can move
  // without this page changing.
  const API = 'https://nook-api.mozi.io.vn/admin';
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
      if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    // A new tab starts at its top, under the bar, not wherever the last
    // one had been scrolled to.
    const top = document.querySelector('#main > header').getBoundingClientRect().bottom + window.scrollY;
    if (window.scrollY > top) window.scrollTo(0, top);
    // The charts are drawn at their box's size, which a hidden tab has not.
    if (data && name === 'tong-quan') renderCharts();
    tabInView();
  }
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));
  // On a phone the five do not fit: the bar fades on the right while some
  // are still out of sight, since its scrollbar is hidden, and the tab shown
  // is scrolled clear of the fade (scrollIntoView ignores scroll-padding).
  const tabsBar = $('tabs');
  const FADE = 40;
  // By the last tab's edge: scrollWidth counts the bar's end padding.
  const tabsMore = () => {
    const last = tabsBar.lastElementChild;
    tabsBar.classList.toggle('more', !!last && last.offsetLeft + last.offsetWidth > tabsBar.scrollLeft + tabsBar.clientWidth + 1);
  };
  function tabInView() {
    const a = tabsBar.querySelector('a[aria-current="page"]');
    if (!a || !tabsBar.clientWidth) return;
    const left = a.offsetLeft, right = left + a.offsetWidth;
    if (right > tabsBar.scrollLeft + tabsBar.clientWidth - FADE) tabsBar.scrollLeft = right - tabsBar.clientWidth + FADE;
    else if (left < tabsBar.scrollLeft + FADE) tabsBar.scrollLeft = Math.max(0, left - FADE);
    tabsMore();
  }
  tabsBar.addEventListener('scroll', tabsMore, { passive: true });
  // Also when the bar first gets a size: it has none behind the sign-in.
  new ResizeObserver(tabInView).observe(tabsBar);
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
    renderFeedback();
    renderCampaigns(now);
    renderPhotoDays(now, today);
    renderMomentLinks();
    renderRetention(accounts, today);
    renderAccounts();
    renderPushes();
    renderCrashes();
    renderFeatures(accounts, now);
    renderAppEvents();
    renderRecovery(real);
    renderPlusEnding(accounts, now);
    renderDrives(now);
    renderAttention();
    // An account open in its sheet is drawn from the list too.
    if (accountOpen && $('account-sheet').open) {
      const row = accounts.find((a) => a.id === accountOpen.id);
      if (row) accountOpen.row = row;
    }
  }

  // What wants looking at, on the overview and on the tabs' names: reports
  // waiting, a server in trouble, a campaign whose announcement did not go.
  // What is running for growth, one line on the overview: the campaigns
  // and "Gửi ảnh, nhận Plus" were only to be found down Tăng trưởng.
  function renderDrives(now) {
    const items = [];
    (data.campaigns || []).forEach((c) => {
      const name = say(c.invite_title) || c.id;
      if (c.state === 'running') {
        items.push([name, ' (đến hết ' + dayLabel(lastDayOf(c.ends_at)) + ') — ' + fmt(c.joined) + ' người vào qua link, '
          + fmt(c.paid_people) + ' người đã nhận Plus']);
      } else if (c.state === 'paying') {
        items.push([name, ' — hết hạn mời, chờ ảnh đến hết ' + dayLabel(lastDayOf(c.photo_by)) + ', '
          + fmt(c.paid_people) + ' người đã nhận Plus']);
      } else if (c.state === 'upcoming' && new Date(c.starts_at) - now < 7 * 864e5) {
        items.push([name, ' — bắt đầu ' + dayLabel(vnDay(c.starts_at))]);
      }
    });
    const d = data.photoDays;
    if (d) {
      const state = pdState(d, now), last = pdLastDay(d);
      if (state === 'running') {
        items.push(['Gửi ảnh, nhận Plus', (last ? ' (đến hết ' + dayLabel(last) + ')' : '') + ' — ' + fmt(d.month_people)
          + ' người được tặng tháng ' + Number(d.month.slice(5))]);
      } else if (state === 'before' && new Date(d.starts_at) - now < 7 * 864e5) {
        items.push(['Gửi ảnh, nhận Plus', ' — bắt đầu ' + dayLabel(vnDay(d.starts_at))]);
      } else if (state === 'paused' && now >= new Date(d.starts_at)) {
        items.push(['Gửi ảnh, nhận Plus', ' — đang tạm dừng']);
      }
    }
    const box = $('drives');
    box.replaceChildren();
    box.hidden = !items.length;
    if (!items.length) return;
    box.append('Đang chạy: ');
    items.forEach(([name, rest], i) => {
      if (i) box.append('; ');
      const a = document.createElement('a');
      a.href = '#tang-truong';
      a.textContent = name;
      box.append(a, rest);
    });
    box.append('.');
  }

  function renderAttention() {
    const waiting = Number(data.reportsWaiting || 0);
    const unread = Number((data.feedback && data.feedback.waiting) || 0);
    const broken = $('health').classList.contains('broken');
    $('tab-reports').hidden = !(waiting + unread);
    $('tab-reports').textContent = waiting + unread ? fmt(waiting + unread) : '';
    $('tab-system').hidden = !broken;
    const items = [];
    if (waiting) items.push([fmt(waiting) + ' báo cáo chờ xem', 'bao-cao']);
    if (unread) items.push([fmt(unread) + ' góp ý chưa đọc', 'bao-cao']);
    if (broken) items.push(['máy chủ có vấn đề', 'he-thong']);
    if (crashTodo.back) items.push([fmt(crashTodo.back) + ' lỗi app quay lại', 'he-thong']);
    if (crashTodo.fresh) items.push([fmt(crashTodo.fresh) + ' loại lỗi app chưa xem', 'he-thong']);
    if (!$('campaigns').hidden && $('campaigns').dataset.bad) items.push(['chiến dịch mời bạn', 'tang-truong']);
    if (!$('photo-days').hidden && $('pd-line').classList.contains('bad')) items.push(['chương trình Gửi ảnh, nhận Plus', 'tang-truong']);
    const ending = Number($('plus-ending').dataset.soon || 0);
    if (ending) items.push([fmt(ending) + ' người hết Plus tặng trong 7 ngày tới', 'nguoi-dung']);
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

  const REASONS = { spam: 'Spam hoặc quảng cáo', nudity: 'Ảnh nhạy cảm', violence: 'Bạo lực', harassment: 'Quấy rối', other: 'Lý do khác', block: 'Vừa chặn' };

  function emptyRow(body, list, text, span) {
    const tr = document.createElement('tr');
    cell(tr, text, 'muted').colSpan = span;
    body.append(tr);
    list.append(Object.assign(div('mcard mmeta'), { textContent: text }));
  }

  const ACTIONS = { remove_post: 'Đã gỡ bài', remove_message: 'Đã gỡ tin nhắn', suspend: 'Đã khoá tài khoản', unsuspend: 'Đã mở khoá', grant_plus: 'Đã tặng Plus', stop_plus: 'Đã dừng Plus' };
  // Blurred until asked: what these are about is not for a glance.
  const VEILED = new Set(['nudity', 'violence']);

  // A group's report names the group; a photo's, its author; a message's,
  // who wrote it and, in a group, which.
  const MESSAGES = { text: 'một tin nhắn', sticker: 'một nhãn dán', image: 'một ảnh trong tin nhắn' };
  const aboutOf = (r) => {
    const who = r.reported || 'Không rõ';
    const group = 'Nhóm “' + (r.group_name || 'không rõ tên') + '”';
    if (r.message_kind) return who + ' (' + (MESSAGES[r.message_kind] || 'một tin nhắn') + (r.is_group ? ', ' + group.replace('N', 'n') : '') + ')';
    return r.is_group ? group : who + (r.post_gone ? '' : ' (một bài đăng)');
  };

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

  // ---- Góp ý ------------------------------------------------------------
  const MOODS = { love: '😍 Thích', ok: '😐 Bình thường', meh: '😕 Chưa ưng' };
  const SOURCES = { settings: 'Cài đặt', ask: 'Hỏi trong bảng tin', error: 'Báo lỗi' };

  // The app's version, the phone and its system, and what the error said.
  const sentWith = (f) => [
    [f.platform === 'ios' ? 'iPhone' : f.platform === 'android' ? 'Android' : '', f.app_version || ''].filter(Boolean).join(' '),
    f.device || '',
  ].filter(Boolean).join(' · ') || '—';

  function feedbackState(f) {
    const box = div('');
    box.append(f.reviewed_at ? chip('Đã đọc', '') : chip('Chưa đọc', 'new'));
    if (f.contact) box.append(' ', chip(f.email ? 'Muốn được trả lời' : 'Muốn trả lời, chưa có email', f.email ? 'new' : 'off'));
    return box;
  }

  // The words, then what the error said; the address to answer at, if asked.
  function feedbackWords(f) {
    const box = div('');
    box.append(Object.assign(div('mkind'), { textContent: f.body || '(chỉ chọn cảm nhận)' }));
    if (f.about) box.append(Object.assign(div('muted small'), { textContent: 'Lỗi: ' + f.about }));
    if (f.email) {
      const a = document.createElement('a');
      a.href = 'mailto:' + encodeURIComponent(f.email) + '?subject=' + encodeURIComponent('Về góp ý của bạn cho Nook');
      a.textContent = 'Trả lời ' + f.email;
      a.className = 'small';
      box.append(a);
    }
    return box;
  }

  function feedbackButton(f) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini';
    b.textContent = f.reviewed_at ? 'Bỏ đánh dấu' : 'Đánh dấu đã đọc';
    b.addEventListener('click', async () => {
      const error = (text) => { $('feedback-error').textContent = text; $('feedback-error').hidden = !text; };
      error('');
      b.disabled = true;
      try {
        const res = await signedCall('/feedback/review', { method: 'POST', body: JSON.stringify({ id: f.id, reviewed: !f.reviewed_at }) });
        if (!res) return;
        if (!res.ok) { error(message(res.body)); return; }
        const was = !!f.reviewed_at;
        f.reviewed_at = res.body.reviewedAt;
        if (data.feedback && was !== !!f.reviewed_at) data.feedback.waiting = Math.max(0, (data.feedback.waiting || 0) + (was ? 1 : -1));
        render();
      } catch {
        error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
      } finally {
        b.disabled = false;
      }
    });
    return b;
  }

  function renderFeedback() {
    const body = $('feedback'), list = $('feedback-m');
    body.replaceChildren();
    list.replaceChildren();
    const said = data.feedback;
    if (!said) {
      $('feedback-line').textContent = 'Chưa đọc được góp ý. Tải lại trang sau ít phút.';
      return;
    }
    const rows = said.rows || [];
    const moods = { love: 0, ok: 0, meh: 0 };
    rows.forEach((f) => { if (f.mood in moods) moods[f.mood] += 1; });
    $('feedback-line').textContent = rows.length
      ? fmt(rows.length) + ' góp ý · ' + fmt(said.waiting) + ' chưa đọc · ' +
        Object.keys(moods).map((m) => MOODS[m] + ' ' + fmt(moods[m])).join(' · ')
      : 'Góp ý gửi từ app (Cài đặt › Gửi góp ý, nút "Báo lỗi", câu hỏi trong bảng tin) hiện ở đây.';
    if (!rows.length) return emptyRow(body, list, 'Chưa có góp ý nào.', 8);
    rows.forEach((f) => {
      const mood = MOODS[f.mood] || '—';
      const who = (f.username || 'Không rõ') + (f.group && !REAL.includes(f.group) ? ' (' + f.group + ')' : '');
      const from = SOURCES[f.source] || f.source;
      const day = dayLabel(vnDay(f.created_at));
      const tr = document.createElement('tr');
      if (f.reviewed_at) tr.className = 'dim';
      cell(tr, feedbackState(f));
      cell(tr, mood);
      cell(tr, feedbackWords(f), 'msg');
      cell(tr, who);
      cell(tr, from);
      cell(tr, sentWith(f));
      cell(tr, day);
      cell(tr, feedbackButton(f), 'num');
      body.append(tr);
      const card = div('mcard' + (f.reviewed_at ? ' dim' : ''));
      const head = div('mrow');
      head.append(span(mood + ' · ' + who, 'mname'), feedbackState(f));
      const meta = div('mmeta');
      meta.textContent = from + ' · ' + sentWith(f) + ' · ' + day;
      const acts = div('acts');
      acts.append(feedbackButton(f));
      card.append(head, meta, feedbackWords(f), acts);
      list.append(card);
    });
  }

  // The report open in the sheet, so a late answer for another is dropped.
  let opened = null;
  const sheetError = (text) => { $('sheet-error').textContent = text; $('sheet-error').hidden = !text; };
  // What was just done, said for a few seconds.
  let doneTimer = 0;
  const done = (id, text) => {
    ['reports-done', 'accounts-done', 'acc-done', 'pd-done', 'cp-done'].forEach((x) => { $(x).hidden = true; });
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
    box.classList.toggle('veiled', VEILED.has(r.reason) && !!(c.post || c.message || (c.person && c.person.recent.length)));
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

    // The message itself, as it was when reported: taking it back since
    // changes nothing here.
    if (c.message) {
      const m = c.message;
      if (m.url) {
        const media = div('media');
        const img = document.createElement('img');
        img.alt = 'Ảnh bị báo cáo trong tin nhắn';
        img.src = m.url;
        media.append(img);
        box.append(media);
      } else if (m.kind === 'image') {
        box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Ảnh trong tin nhắn này không còn nữa.' }));
      }
      if (m.words) box.append(Object.assign(document.createElement('p'), { className: 'mkind', textContent: '“' + m.words + '”' }));
      box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Gửi ' + vnStamp(m.sentAt) + '. Đây là bản sao lúc báo cáo.' }));
    }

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
      if (r.reported_id) {
        const look = document.createElement('button');
        look.type = 'button';
        look.className = 'mini push';
        look.textContent = 'Xem tài khoản';
        look.addEventListener('click', () => {
          const row = (data.view || []).find((a) => a.id === r.reported_id)
            || { id: r.reported_id, username: p.username, display_name: p.displayName, avatar: p.avatar };
          $('report-sheet').close();
          openAccount(row);
        });
        who.append(look);
      }
      box.append(who);
      // Someone reported, not a photo: what they post is what can be seen.
      if (!c.post && !c.message && p.recent.length) {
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
          (c.message ? '' : ' Tin nhắn trong nhóm là riêng tư nên không xem được ở đây.'),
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
    if (c.post) button('Gỡ bài này', 'danger', () => removeReported(r, POST_REMOVAL));
    if (c.message && c.message.standing) button('Gỡ tin nhắn', 'danger', () => removeReported(r, MESSAGE_REMOVAL));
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

  const POST_REMOVAL = {
    send: (id) => signedCall('/reports/remove-post', { method: 'POST', body: JSON.stringify({ id }) }),
    ask: 'Gỡ bài này?\n\nBài bị xoá với mọi người, cả người đăng, và không lấy lại được. Không ai được báo.',
    said: 'Đã gỡ bài. Các báo cáo về bài này được đánh dấu đã xem.',
  };
  const MESSAGE_REMOVAL = {
    send: (id) => signedCall('/reports/remove-message', { method: 'POST', body: JSON.stringify({ id }) }),
    ask: 'Gỡ tin nhắn này?\n\nTin biến mất với mọi người trong cuộc trò chuyện, như khi người gửi tự thu hồi, và không lấy lại được. Bản sao trong báo cáo vẫn còn.',
    said: 'Đã gỡ tin nhắn. Các báo cáo về tin này được đánh dấu đã xem.',
  };

  async function removeReported(r, what) {
    if (!confirm(what.ask)) return;
    try {
      const res = await what.send(r.id);
      if (!res) { $('report-sheet').close(); return; }
      if (!res.ok) {
        sheetError(message(res.body));
        if (res.status === 409) await load();
        return;
      }
      $('report-sheet').close();
      done('reports-done', what.said);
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
      if (!res) { closeSheets(); return false; }
      if (!res.ok) { onError(message(res.body)); return false; }
      done(doneId, on ? 'Đã khoá tài khoản ' + name + '.' : 'Đã mở khoá tài khoản ' + name + '.');
      return true;
    } catch {
      onError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
      return false;
    }
  }

  const closeSheets = () => ['report-sheet', 'account-sheet', 'crash-sheet', 'campaign-sheet'].forEach((id) => { if ($(id).open) $(id).close(); });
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
    'campaigns-announce': 'Báo chiến dịch mời bạn',
    'campaigns-pay': 'Trả thưởng chiến dịch mời bạn',
    'photo-days-announce': 'Báo "Gửi ảnh, nhận Plus"',
    'locket-forget-old-notifications': 'Dọn thông báo cũ',
    'status-notes-expire': 'Dọn ghi chú 24 giờ',
    'feedback-expire': 'Dọn góp ý cũ',
    'reports-expire': 'Dọn báo cáo cũ',
    'moment-links-expire': 'Dọn link gửi khoảnh khắc',
  };
  // What a schedule's own words leave out: both Christmas jobs unschedule
  // themselves when they are done (20261205000300).
  const JOB_NOTES = {
    'christmas-2026-announce': 'một lần',
    'christmas-2026-pay': 'đến 03/01',
    'photo-days-announce': 'một lần',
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
    else if (s === '*/5 * * * *') plan = 'Mỗi 5 phút';
    else {
      const f = s.split(' ').map(Number);
      if (/^\d+ \d+ \* \* \*$/.test(s)) plan = 'Mỗi ngày ' + pad2((f[1] + 7) % 24) + ':' + pad2(f[0]);
      else if (isDated(s)) {
        const t = new Date(Date.UTC(2026, f[3] - 1, f[2], f[1] + 7, f[0]));
        plan = 'Ngày ' + pad2(t.getUTCDate()) + '/' + pad2(t.getUTCMonth() + 1) + ' lúc ' + pad2(t.getUTCHours()) + ':' + pad2(t.getUTCMinutes());
      } else if (/^\d+ \* \* \* \*$/.test(s)) plan = 'Mỗi giờ, phút ' + pad2(f[0]);
      else plan = s + ' (giờ GMT)';
    }
    return note ? plan + ', ' + note : plan;
  }
  // As the server's health.ts and admin_alerts_due() have it.
  const WATCH_QUIET = 2 * 3600e3;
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
      $('watch-line').hidden = true;
      $('backup-line').hidden = true;
      set('Chưa đọc được tình trạng máy chủ.', 'care');
      $('server-line').textContent = '—';
      return emptyRow(body, list, 'Chưa đọc được.', 5);
    }
    const q = h.queue || {}, c = h.calls, jobs = h.jobs || [];
    const wrong = jobs.filter((j) => jobState(j)[1] === 'bad');
    const problems = [];
    // The watch from outside: undefined from an older server, null before it
    // first looked; quiet two hours is stopped (the server's alert says so).
    const w = h.watch, now = new Date(data.generatedAt || Date.now());
    const quiet = !!w && now - new Date(w.seen_at) > WATCH_QUIET;
    if (quiet) problems.push('việc canh từ bên ngoài đã ngừng từ ' + vnStamp(w.seen_at));
    const watchLine = $('watch-line');
    watchLine.hidden = w === undefined;
    watchLine.className = 'small flush' + (quiet ? ' bad' : '');
    watchLine.textContent = w === undefined ? ''
      : !w ? 'Canh từ bên ngoài (10 phút một lần): chưa chạy lần nào.'
      : quiet ? 'Canh từ bên ngoài đã ngừng: lần cuối ' + vnStamp(w.seen_at) + '. Xem nook-watch-clock trên Cloudflare (hay gặp: token GitHub hết hạn), rồi nook-legal → Actions.'
      : 'Canh từ bên ngoài (10 phút một lần): lần cuối ' + vnStamp(w.seen_at) + ', ' + (w.ok ? 'thấy máy chủ ổn.' : 'thấy có vấn đề.');
    // The nightly backup (db-backup/ on duc-vps, 03:15): undefined from an
    // older server, last_at null before its first run; late after 26 hours,
    // as admin_alerts_due() says it.
    const b = h.backup, backupLine = $('backup-line');
    const size = (n) => (Number(n || 0) / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' MB';
    if (b && b.late) problems.push('chưa sao lưu được từ ' + vnStamp(b.last_at));
    else if (b && b.offsite_late) problems.push('bản sao lưu chưa lên R2 từ ' + vnStamp(b.last_offsite_at));
    backupLine.hidden = b === undefined;
    backupLine.className = 'small flush' + (b && (b.late || b.offsite_late) ? ' bad' : '');
    backupLine.textContent = b === undefined ? ''
      : !b || !b.last_at ? 'Sao lưu dữ liệu (03:15 mỗi đêm): chưa chạy lần nào.'
      : b.late ? 'Sao lưu dữ liệu đã ngừng: lần cuối ' + vnStamp(b.last_at) + '. Xem /opt/nook-backup/backup.log trên duc-vps.'
      : 'Sao lưu dữ liệu (03:15 mỗi đêm): lần cuối ' + vnStamp(b.last_at) + ', ' + size(b.bytes) + ', '
        + (b.offsite ? 'có bản trên R2.'
          : b.last_offsite_at ? 'không lên được R2 (lần cuối lên R2: ' + vnStamp(b.last_offsite_at) + ').'
          : 'mới cất ở duc-vps, chưa lên R2.');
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

  // ---- invite campaigns -------------------------------------------------
  // Each as the server has it (admin_campaigns, 20261216000500): its days,
  // reward and words, the announcement, and who joined, posted and was paid
  // by its own rules; and the form that makes or changes one
  // (admin_save_campaign, which checks every rule) and the stop.
  const cpError = (text) => { $('cp-error').textContent = text; $('cp-error').hidden = !text; };
  const cpFormError = (text) => { $('cp-form-error').textContent = text; $('cp-form-error').hidden = !text; };
  // A last day from the moment after it (ends_at, photo_by).
  const lastDayOf = (iso) => (iso ? vnDay(new Date(new Date(iso).getTime() - 1).toISOString()) : null);
  const vnLocal = (iso) => new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 16);
  const pushJob = () => ((data.server && data.server.jobs) || []).find((j) => j.name === 'campaigns-announce');
  const CP_STATES = { upcoming: ['Sắp chạy', 'soon'], running: ['Đang chạy', 'paid'], paying: ['Đang trả thưởng', 'gift'], over: ['Đã kết thúc', ''] };
  const say = (w) => (w && w.vi) || '';

  // Owed: posted in time, paid by no campaign yet.
  const owedOf = (c) => (c.pairs || []).filter((p) => Number(p.photos) > 0 && !p.paid && !p.paid_by).length;

  function cpLine(c, now) {
    const at = now.getTime(), t = (iso) => new Date(iso).getTime();
    const ends = dayLabel(lastDayOf(c.ends_at)), photos = dayLabel(lastDayOf(c.photo_by));
    let text = '', cls = '';
    if (c.state === 'upcoming') text = 'Chạy từ ' + dayLabel(vnDay(c.starts_at)) + ' đến hết ' + ends + '.';
    else if (c.state === 'running') text = 'Đang chạy đến hết ' + ends + '.';
    else if (c.state === 'paying') text = 'Đã hết hạn mời; ai đã vào vẫn được tính khi đăng ảnh đến hết ' + photos + '.';
    else text = 'Đã kết thúc.';
    if (c.announced_at) {
      // Counted from the rows still queued: a deleted account takes its row
      // along, so announced less sent is not who missed it.
      const waiting = Number(c.announce_waiting || 0), failed = Number(c.announce_failed || 0);
      const notes = [waiting ? fmt(waiting) + ' người đang chờ gửi' : '', failed ? fmt(failed) + ' người không nhận được' : ''].filter(Boolean);
      text += ' Đã báo tới ' + fmt(c.announced) + ' người lúc ' + vnStamp(c.announced_at)
        + (notes.length ? ' (' + notes.join(', ') + ')' : '') + '.';
    } else if (c.announce_at && c.state !== 'over' && c.state !== 'paying') {
      const hour = new Date(at + 7 * 3600e3).getUTCHours();
      if (at < t(c.announce_at)) text += ' Thông báo gửi cho mọi người lúc ' + vnStamp(c.announce_at) + '.';
      else if (hour >= 8 && hour <= 21 && at > t(c.announce_at) + 20 * 60e3) {
        text += ' Đã quá giờ báo mà chưa gửi. Xem việc "Báo chiến dịch mời bạn" ở phần Tình trạng máy chủ.';
        cls = 'bad';
      } else text += ' Thông báo sẽ gửi trong ít phút (chỉ gửi từ 08:00 đến 21:59).';
    } else if (!c.announce_at && c.state !== 'over') text += ' Không gửi thông báo.';
    const owed = owedOf(c);
    if (owed > 0) {
      if (c.state === 'over') { text += ' ' + fmt(owed) + ' lời mời đủ điều kiện mà chưa được trả.'; cls = 'bad'; }
      else text += ' ' + fmt(owed) + ' lời mời đủ điều kiện, sẽ được trả lúc 20:30.';
    }
    return [text, cls];
  }

  function cpPairs(c, now) {
    const box = div('cp-pairs'), n = Number(c.joined || 0);
    const details = document.createElement('details');
    details.open = c.state === 'running' || c.state === 'paying';
    const summary = document.createElement('summary');
    summary.textContent = 'Lời mời trong chiến dịch (' + fmt(n) + (n > (c.pairs || []).length ? ', hiện ' + fmt(c.pairs.length) + ' mới nhất' : '') + ')';
    details.append(summary);
    const wrap = div('card scroll tall tablewrap'), list = div('card mlist');
    const table = document.createElement('table'), head = document.createElement('thead'), body = document.createElement('tbody');
    const hr = document.createElement('tr');
    [['Người mời'], ['Người được mời'], ['Vào lúc'], ['Ảnh đã đăng', 'num'], ['Plus']].forEach(([w, cls]) => {
      const th = document.createElement('th');
      th.textContent = w;
      if (cls) th.className = cls;
      hr.append(th);
    });
    head.append(hr);
    table.append(head, body);
    wrap.append(table);
    details.append(wrap, list);
    box.append(details);
    if (!(c.pairs || []).length) {
      emptyRow(body, list, c.state === 'upcoming' ? 'Chưa có ai: chiến dịch chưa bắt đầu.' : 'Chưa có ai vào qua link mời.', 5);
      return box;
    }
    const open = c.state === 'running' || c.state === 'paying';
    const state = (p) => (p.paid ? chip('Đã nhận', 'paid')
      : p.paid_by ? span('Đã nhận ở chiến dịch khác', 'muted')
      : Number(p.photos) > 0 ? chip(open ? 'Chờ trả 20:30' : 'Chưa được trả', 'gift')
      : span('Chưa đăng ảnh', 'muted'));
    c.pairs.forEach((p) => {
      const tr = document.createElement('tr');
      cell(tr, p.inviter);
      cell(tr, p.invitee);
      cell(tr, vnStamp(p.joined_at));
      cell(tr, fmt(p.photos), 'num');
      cell(tr, state(p));
      body.append(tr);
      const card = div('mcard');
      const row = div('mrow');
      row.append(span(p.inviter + ' → ' + p.invitee, 'mname'), state(p));
      card.append(row, Object.assign(div('mmeta'), { textContent: 'Vào lúc ' + vnStamp(p.joined_at) + ' · ' + fmt(p.photos) + ' ảnh' }));
      list.append(card);
    });
    return box;
  }

  function renderCampaigns(now) {
    const list = data.campaigns, box = $('cp-list');
    // An older server sends none; null is one that could not read them.
    $('campaigns').hidden = list === undefined;
    box.replaceChildren();
    $('cp-new').disabled = !list;
    if (!list) {
      $('cp-line').textContent = 'Chưa đọc được các chiến dịch. Tải lại sau ít phút.';
      $('cp-line').className = 'small flush warn';
      return;
    }
    const live = list.filter((c) => c.state === 'running');
    $('cp-line').className = 'small flush';
    $('cp-line').textContent = !list.length ? 'Chưa có chiến dịch nào. Bấm "Chiến dịch mới" để đặt một chiến dịch.'
      : live.length ? 'Thẻ mời trong app và trang mời đang nói chiến dịch "' + live[0].id + '".'
      : 'Không có chiến dịch nào đang chạy: thẻ mời nói như thường lệ.';
    let bad = false;
    list.forEach((c) => {
      const one = div('cp-one');
      const head = div('cp-head'), who = div('');
      const h = document.createElement('h3');
      h.textContent = say(c.invite_title) || c.id;
      const sub = Object.assign(document.createElement('p'), { className: 'muted small' });
      sub.textContent = c.id + ' · ' + dayLabel(vnDay(c.starts_at)) + ' – ' + dayLabel(lastDayOf(c.ends_at))
        + (c.reward_days ? ' · mỗi bên ' + fmt(c.reward_days) + ' ngày Plus · ảnh đến hết ' + dayLabel(lastDayOf(c.photo_by)) : '');
      who.append(h, sub);
      const [label, cls] = CP_STATES[c.state] || [c.state, ''];
      head.append(who, chip(label, cls));
      const [text, lineCls] = cpLine(c, now);
      if (lineCls === 'bad') bad = true;
      const line = Object.assign(document.createElement('p'), { className: 'small flush' + (lineCls ? ' ' + lineCls : ''), textContent: text });
      const said = Object.assign(document.createElement('p'), { className: 'said', textContent: say(c.invite_line) });
      const tiles = div('tiles tiles3');
      const tile = (labelText, big, subNode) => {
        const t = div('card tile');
        t.append(span(labelText, 'label'), span(fmt(big), 'big'), subNode);
        return t;
      };
      const paidSub = span('người, từ ', 'sub');
      const b = document.createElement('b');
      b.textContent = fmt(c.paid_pairs);
      paidSub.append(b, ' lời mời');
      tiles.append(
        tile('Vào qua link mời', c.joined, span('trong những ngày chạy', 'sub')),
        tile('Đủ điều kiện', c.qualified, span('đã đăng ảnh trước hạn', 'sub')),
        tile('Đã nhận Plus', c.paid_people, paidSub),
      );
      const acts = div('acts start');
      if (c.state !== 'over') {
        const edit = Object.assign(document.createElement('button'), { type: 'button', className: 'mini', textContent: 'Sửa' });
        edit.addEventListener('click', () => openCampaign(c));
        acts.append(edit);
      }
      if (c.state === 'upcoming' || c.state === 'running') {
        const stop = Object.assign(document.createElement('button'), { type: 'button', className: 'mini danger', textContent: c.state === 'upcoming' ? 'Xoá' : 'Dừng ngay' });
        stop.addEventListener('click', () => stopCampaign(c));
        acts.append(stop);
      }
      one.append(head, line, said, tiles, cpPairs(c, now));
      if (acts.childElementCount) one.append(acts);
      box.append(one);
    });
    $('campaigns').dataset.bad = bad ? '1' : '';
  }

  // ---- the campaign form -------------------------------------------------
  let cpOpen = null; // the campaign being changed, or {} for a new one
  const cpFields = (prefix) => ({ vi: $(prefix + '-vi').value.trim(), en: $(prefix + '-en').value.trim() });
  const cpWords = (prefix) => { const w = cpFields(prefix); return w.vi || w.en ? w : null; };
  const cpSet = (prefix, w) => { $(prefix + '-vi').value = (w && w.vi) || ''; $(prefix + '-en').value = (w && w.en) || ''; };
  function cpCounts() {
    document.querySelectorAll('.cp-count').forEach((el) => {
      const input = $(el.dataset.for);
      // As the browser counts for maxlength (an emoji is two).
      el.textContent = input.value.length + '/' + input.maxLength;
    });
  }

  // ---- the phone beside the form -----------------------------------------
  // What the form says as a phone shows it: the invite card on the friends
  // page (invite_card.dart), the invite link opened (invite-site i.html), the
  // push on the lock screen, and the sheet its tap opens (campaign_push.dart).
  // Change them together. Each place picks English where the row has it and
  // Vietnamese otherwise, field by field.
  const PV_NAME = 'Linh';
  const PV = {
    vi: {
      heading: 'Bạn bè', share: 'Chia sẻ link mời', have: 'Có mã mời? Nhập mã', yours: 'Mã mời của bạn. Chạm để sao chép.',
      get: 'Tải Nook trên App Store', now: 'bây giờ', someone: 'người mời bạn', anonTitle: 'Bạn được mời vào Nook',
      from: (n) => n + ' mời bạn vào Nook',
      fromLead: (n) => 'Ảnh của ' + n + ' hiện ngay trên màn hình chính của bạn. Vào bằng lời mời này là thành bạn bè ngay, và có 7 ngày Nook Plus.',
      lead: 'Ảnh của bạn thân hiện ngay trên màn hình chính. Vào bằng lời mời này là thành bạn bè ngay, và có 7 ngày Nook Plus.',
    },
    en: {
      heading: 'Friends', share: 'Share invite link', have: 'Got an invite code? Enter it', yours: 'Your invite code. Tap to copy.',
      get: 'Get Nook on the App Store', now: 'now', someone: 'whoever invited you', anonTitle: 'You were invited to Nook',
      from: (n) => n + ' invited you to Nook',
      fromLead: (n) => 'See ' + n + '’s photos right on your Home Screen. Join with this invite to be friends right away, with 7 days of Nook Plus.',
      lead: 'Your close friends’ photos, right on your Home Screen. Join with this invite to be friends right away, with 7 days of Nook Plus.',
    },
  };
  // Which field shows on which screen, for following the one being typed in.
  const PV_FIELDS = { 'cp-title': 'card', 'cp-line': 'card', 'cp-page': 'page', 'cp-announce': 'push', 'cp-ptitle': 'push', 'cp-pbody': 'push' };
  let pvLang = 'vi', pvView = 'card';
  // As the database keeps words (campaign_words): one space for any run of
  // spaces and lines, trimmed.
  const pvClean = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
  const pvWords = (prefix) => ({ vi: pvClean($(prefix + '-vi').value), en: pvClean($(prefix + '-en').value) });
  const pvSay = (prefix, lang) => { const w = pvWords(prefix); return lang === 'en' && w.en ? w.en : w.vi; };
  const pvText = (id, text, hint) => { const el = $(id); el.textContent = text || hint; el.classList.toggle('pv-empty', !text); };
  // How many lines [text] takes at [width] in [kind]'s font, uncut.
  function pvLines(kind, width, text) {
    const m = $('pv-measure');
    m.className = 'pv-measure ' + kind;
    m.style.width = width + 'px';
    m.textContent = 'A';
    const one = m.getBoundingClientRect().height;
    m.textContent = text;
    const lines = one ? Math.round(m.getBoundingClientRect().height / one) : 0;
    m.textContent = '';
    return lines;
  }
  // Where words are cut with "…": the card's title past two lines and its
  // line past three, on an iPhone SE (375) and a small Android (360), whose
  // text is as wide as the screen less 92 and 64 points; the push's title
  // past one line and its words past four on an iPhone's lock screen.
  function pvCuts() {
    const cuts = [];
    const langs = (prefix) => { const w = pvWords(prefix); return ['vi', 'en'].filter((l) => w[l]).map((l) => [l, w[l]]); };
    const tag = (l) => (l === 'en' ? ' (tiếng Anh)' : '');
    const where = (cut375, cut360) => (cut375 ? 'trên iPhone SE và Android' : cut360 ? 'trên Android máy nhỏ (360 điểm)' : '');
    langs('cp-title').forEach(([l, t]) => {
      const w = where(pvLines('m-ctitle', 283, t) > 2, pvLines('m-ctitle', 268, t) > 2);
      if (w) cuts.push('Thẻ mời' + tag(l) + ': tiêu đề quá 2 dòng ' + w + ', app cắt bằng "…".');
    });
    langs('cp-line').forEach(([l, t]) => {
      const w = where(pvLines('m-cline', 311, t) > 3, pvLines('m-cline', 296, t) > 3);
      if (w) cuts.push('Thẻ mời' + tag(l) + ': dòng dưới quá 3 dòng ' + w + ', app cắt bằng "…".');
    });
    // A phone in English reads the Vietnamese line, its {name} in English.
    const page = pvWords('cp-page');
    if (page.vi.includes('{name}') && !page.en) cuts.push('Trang mời: chưa có tiếng Anh, máy dùng tiếng Anh đọc dòng tiếng Việt với "whoever invited you" ở chỗ {name}.');
    if ($('cp-announce').value) {
      langs('cp-ptitle').forEach(([l, t]) => {
        if (pvLines('m-ltitle', 230, t) > 1) cuts.push('Thông báo' + tag(l) + ': tiêu đề dài hơn một dòng, iPhone cắt bằng "…".');
      });
      langs('cp-pbody').forEach(([l, t]) => {
        if (pvLines('m-lbody', 283, t) > 4) cuts.push('Thông báo' + tag(l) + ': nội dung quá 4 dòng, màn khoá iPhone cắt bớt (bấm giữ mới thấy hết).');
      });
    }
    return cuts;
  }
  function pvRender() {
    if (!$('campaign-sheet').open) return;
    const w = PV[pvLang], start = $('cp-start').value, end = $('cp-end').value, at = $('cp-announce').value;
    const days = start && end ? ' từ ' + dayLabel(start) + ' đến hết ' + dayLabel(end) : '';
    $('pv-screen').dataset.view = pvView;
    document.querySelectorAll('.cp-pv [data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === pvLang)));
    document.querySelectorAll('.cp-pv [data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === pvView)));
    // The card.
    $('pv-c-heading').textContent = w.heading;
    pvText('pv-c-title', pvSay('cp-title', pvLang), 'Tiêu đề thẻ mời');
    pvText('pv-c-line', pvSay('cp-line', pvLang), 'Dòng dưới tiêu đề');
    $('pv-c-share').textContent = $('pv-s-share').textContent = w.share;
    $('pv-c-have').textContent = w.have;
    // The invite page: the inviter's name, or none when the page could not
    // read it, and the line with {name} as the page fills it in.
    const name = $('pv-noname').checked ? '' : PV_NAME;
    const page = pvSay('cp-page', pvLang);
    document.querySelector('.ip').classList.toggle('ip-anon', !name);
    $('pv-p-face').textContent = PV_NAME.charAt(0);
    $('pv-p-title').textContent = name ? w.from(name) : w.anonTitle;
    $('pv-p-lead').textContent = name ? w.fromLead(name) : w.lead;
    $('pv-p-gift').textContent = page.split('{name}').join(name || w.someone);
    $('pv-p-gift').hidden = !page;
    $('pv-p-yours').textContent = w.yours;
    $('pv-p-get').textContent = w.get;
    // The push, at the hour it goes.
    $('pv-l-note').hidden = !at;
    $('pv-l-none').hidden = !!at;
    const when = at ? new Date(at + ':00Z') : new Date();
    $('pv-l-date').textContent = when.toLocaleDateString(pvLang === 'en' ? 'en-US' : 'vi-VN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    const hh = when.getUTCHours(), mm = String(when.getUTCMinutes()).padStart(2, '0');
    $('pv-l-time').textContent = (pvLang === 'en' ? (hh % 12 || 12) : String(hh).padStart(2, '0')) + ':' + mm;
    $('pv-l-now').textContent = w.now;
    const ptitle = pvSay('cp-ptitle', pvLang), pbody = pvSay('cp-pbody', pvLang);
    pvText('pv-l-title', ptitle, 'Tiêu đề thông báo');
    pvText('pv-l-body', pbody, 'Nội dung thông báo');
    // Its tap: the words again, either left out when empty.
    pvText('pv-s-title', ptitle, 'Tiêu đề thông báo');
    pvText('pv-s-body', pbody, 'Nội dung thông báo');
    $('pv-noname-row').hidden = pvView !== 'page';
    $('pv-note').textContent = {
      card: 'Trang Bạn bè, dưới danh sách bạn, thay cho "Mời 3 người bạn"' + days + '. Chỉ ở bản 1.2.1 trở lên; khung rộng như iPhone SE, cỡ chữ mặc định.',
      page: page ? 'Mở link mời trên iPhone' + days + '. Android không hiện dòng quà. Tên mẫu: ' + PV_NAME + '.'
        : 'Trang mời để trống: link mời trông như thường lệ.',
      push: cpOpen && cpOpen.announced_at ? 'Đã gửi lúc ' + vnStamp(cpOpen.announced_at) + ' cho ' + fmt(cpOpen.announced) + ' người. Màn khoá vẽ gần đúng như iPhone.'
        : at ? 'Gửi một lần lúc ' + at.slice(11, 16) + ' ngày ' + dayLabel(at.slice(0, 10)) + ' cho mọi người có máy nhận thông báo; ai dùng app bằng tiếng Anh đọc bản tiếng Anh nếu có. Màn khoá vẽ gần đúng như iPhone.'
        : 'Giờ gửi để trống: không ai nhận thông báo.',
      sheet: at ? 'Bấm vào thông báo: app 1.2.1 trở lên nói lại chữ của nó ở tờ này, với nút chia sẻ link mời. Bản cũ hơn chỉ mở camera.'
        : 'Không có thông báo thì không có tờ này.',
    }[pvView];
    const cuts = pvCuts();
    $('pv-cut').replaceChildren(...cuts.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    $('pv-cut').hidden = !cuts.length;
  }
  document.querySelectorAll('.cp-pv [data-lang]').forEach((b) => b.addEventListener('click', () => { pvLang = b.dataset.lang; pvRender(); }));
  document.querySelectorAll('.cp-pv [data-view]').forEach((b) => b.addEventListener('click', () => { pvView = b.dataset.view; pvRender(); }));
  // The phone follows the field being typed in: its screen, and its language.
  $('cp-form').addEventListener('focusin', (e) => {
    const id = e.target.id || '';
    const view = PV_FIELDS[id.replace(/-(vi|en)$/, '')];
    if (!view) return;
    // Its push's words are the tapped sheet's too: that screen stays.
    if (!(view === 'push' && pvView === 'sheet')) pvView = view;
    if (/-(vi|en)$/.test(id)) pvLang = id.slice(-2);
    pvRender();
  });
  $('cp-form').addEventListener('change', pvRender);
  // Measured in the app's font: again once it has come.
  const pvFonts = () => Promise.all(['700 14.5px', '500 11.5px', '400 13.5px', '600 13px']
    .map((f) => document.fonts.load(f + ' "Be Vietnam Pro"'))).then(pvRender, () => {});

  function openCampaign(c) {
    const fresh = !c, now = new Date(), today = vnDay(now.toISOString());
    cpOpen = c || {};
    const started = !fresh && new Date(c.starts_at) <= now;
    const announced = !fresh && !!c.announced_at;
    $('cp-title').textContent = fresh ? 'Chiến dịch mới' : 'Sửa chiến dịch';
    $('cp-sub').textContent = fresh ? 'Chưa ai thấy gì cho đến ngày bắt đầu.' : c.id + (started ? ' · đã bắt đầu' : ' · chưa bắt đầu');
    const start = fresh ? shift(today, 1) : vnDay(c.starts_at);
    const end = fresh ? shift(start, 13) : lastDayOf(c.ends_at);
    $('cp-id').value = fresh ? '' : c.id;
    $('cp-reward').value = fresh ? 30 : c.reward_days || '';
    $('cp-start').value = start;
    $('cp-end').value = end;
    $('cp-photo').value = fresh ? shift(end, 3) : lastDayOf(c.photo_by) || shift(end, 3);
    $('cp-id').disabled = !fresh;
    $('cp-start').disabled = $('cp-reward').disabled = started;
    $('cp-start').min = today;
    $('cp-end').min = today;
    $('cp-photo').min = today;
    cpSet('cp-title', fresh ? null : c.invite_title);
    cpSet('cp-line', fresh ? null : c.invite_line);
    cpSet('cp-page', fresh ? null : c.page_line);
    cpSet('cp-ptitle', fresh ? null : c.push_title);
    cpSet('cp-pbody', fresh ? null : c.push_body);
    $('cp-announce').value = fresh ? start + 'T20:00' : c.announce_at ? vnLocal(c.announce_at) : '';
    $('cp-announced').hidden = !announced;
    if (announced) $('cp-announced').textContent = 'Đã gửi cho ' + fmt(c.announced) + ' người lúc ' + vnStamp(c.announced_at) + ': không sửa được nữa.';
    ['cp-announce', 'cp-ptitle-vi', 'cp-ptitle-en', 'cp-pbody-vi', 'cp-pbody-en'].forEach((id) => { $(id).disabled = announced; });
    cpCounts();
    cpFormError('');
    $('cp-save').disabled = false;
    $('campaign-sheet').showModal();
    pvLang = 'vi';
    pvView = 'card';
    $('pv-noname').checked = false;
    (fresh ? $('cp-id') : $('cp-title-vi')).focus();
    pvRender();
    pvFonts();
  }

  $('cp-new').addEventListener('click', () => openCampaign(null));
  $('cp-close').addEventListener('click', () => $('campaign-sheet').close());
  $('campaign-sheet').addEventListener('click', (e) => { if (e.target === $('campaign-sheet')) $('campaign-sheet').close(); });
  $('campaign-sheet').addEventListener('close', () => { cpOpen = null; });
  $('cp-form').addEventListener('input', () => { cpFormError(''); cpCounts(); pvRender(); });
  // A day moved: what comes after it is never left before it (the end, the
  // photo deadline, and an announcement not yet sent).
  function cpKeepOrder() {
    const start = $('cp-start').value, end = $('cp-end').value, at = $('cp-announce');
    if (start && end && end < start) $('cp-end').value = shift(start, 13);
    const last = $('cp-end').value;
    if (last && $('cp-photo').value && $('cp-photo').value < last) $('cp-photo').value = shift(last, 3);
    if (start && at.value && !at.disabled && at.value.slice(0, 10) < start) at.value = start + 'T20:00';
    pvRender();
  }
  $('cp-start').addEventListener('change', cpKeepOrder);
  $('cp-end').addEventListener('change', cpKeepOrder);

  $('cp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = cpOpen;
    if (!c) return;
    const fresh = !c.id, announced = !!c.announced_at;
    const id = $('cp-id').value.trim();
    const payload = {
      new: fresh,
      id: fresh ? id : c.id,
      startsOn: $('cp-start').value,
      lastDay: $('cp-end').value,
      photoLastDay: $('cp-photo').value,
      rewardDays: Number($('cp-reward').value),
      inviteTitle: cpFields('cp-title'),
      inviteLine: cpFields('cp-line'),
      pageLine: cpWords('cp-page'),
    };
    if (!/^[a-z0-9-]{1,40}$/.test(payload.id)) { cpFormError('Mã chỉ gồm chữ thường không dấu, số và dấu gạch ngang, như tet-2027.'); $('cp-id').focus(); return; }
    if (!payload.startsOn || !payload.lastDay || !payload.photoLastDay) { cpFormError('Chọn đủ ba ngày.'); return; }
    if (!Number.isInteger(payload.rewardDays) || payload.rewardDays < 1 || payload.rewardDays > 90) { cpFormError('Số ngày Plus từ 1 đến 90.'); $('cp-reward').focus(); return; }
    if (!payload.inviteTitle.vi || !payload.inviteLine.vi) { cpFormError('Thẻ mời cần tiêu đề và dòng tiếng Việt.'); $('cp-title-vi').focus(); return; }
    const page = payload.pageLine;
    if (page && !page.vi) { cpFormError('Trang mời cần dòng tiếng Việt nếu có tiếng Anh.'); $('cp-page-vi').focus(); return; }
    let when = '';
    if (!announced) {
      payload.pushTitle = cpWords('cp-ptitle');
      payload.pushBody = cpWords('cp-pbody');
      const at = $('cp-announce').value;
      payload.announceAt = at ? at + ':00+07:00' : null;
      if (at && (!payload.pushTitle || !payload.pushTitle.vi || !payload.pushBody || !payload.pushBody.vi)) {
        cpFormError('Thông báo cần tiêu đề và nội dung tiếng Việt, hoặc để trống giờ gửi.');
        $('cp-ptitle-vi').focus();
        return;
      }
      if (at) when = ' Thông báo gửi cho mọi người có máy nhận thông báo lúc ' + at.slice(11, 16) + ' ngày ' + dayLabel(at.slice(0, 10)) + '.';
      else when = ' Không gửi thông báo.';
    }
    const days = 'Từ ' + dayLabel(payload.startsOn) + ' đến hết ' + dayLabel(payload.lastDay)
      + ', mỗi bên ' + payload.rewardDays + ' ngày Plus khi người được mời đăng ảnh đến hết ' + dayLabel(payload.photoLastDay) + '.';
    if (!confirm((fresh ? 'Tạo' : 'Lưu') + ' chiến dịch "' + payload.id + '"?\n\n' + days + when
      + '\n\nThẻ mời trong app và trang mời nói chiến dịch này trong những ngày chạy. Mô tả khi dán link mời và chữ quảng bá trên App Store không tự đổi.')) return;
    cpFormError('');
    $('cp-save').disabled = true;
    try {
      const r = await signedCall('/campaigns', { method: 'POST', body: JSON.stringify(payload) });
      if (!r) { closeSheets(); return; }
      if (!r.ok) {
        cpFormError(message(r.body));
        if (r.status === 404 || (r.body && r.body.error && ['over', 'announced', 'started'].includes(r.body.error.code))) await load();
        return;
      }
      $('campaign-sheet').close();
      done('cp-done', fresh ? 'Đã tạo chiến dịch "' + payload.id + '".' : 'Đã lưu chiến dịch "' + payload.id + '".');
      await load();
    } catch {
      cpFormError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    } finally {
      $('cp-save').disabled = false;
    }
  });

  async function stopCampaign(c) {
    const soon = c.state === 'upcoming';
    if (!confirm(soon
      ? 'Xoá chiến dịch "' + c.id + '"? Chiến dịch chưa bắt đầu nên chưa ai thấy gì; thông báo của nó sẽ không gửi.'
      : 'Dừng chiến dịch "' + c.id + '" ngay?\n\nTừ lúc này người vào qua link mời không được tính nữa, thẻ mời và trang mời thôi nói chiến dịch.'
        + ' Ai đã vào vẫn được tính khi đăng ảnh trước hạn (tối đa 30 ngày nữa).' + (c.announced_at ? '' : ' Thông báo chưa gửi sẽ không gửi.')
        + ' Không ai được báo.')) return;
    cpError('');
    try {
      const r = await signedCall('/campaigns/stop', { method: 'POST', body: JSON.stringify({ id: c.id }) });
      if (!r) return;
      if (!r.ok) cpError(message(r.body));
      else done('cp-done', soon ? 'Đã xoá chiến dịch "' + c.id + '".' : 'Đã dừng chiến dịch "' + c.id + '".');
      await load();
    } catch {
      cpError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
  }

  // ---- "Gửi ảnh, nhận Plus" ----------------------------------------------
  // What it gives, and the two things that steer it: a pause, and its last
  // day (the server's admin_photo_days and admin_set_photo_days).
  let pdTyped = false; // a last day picked and not saved: a reload keeps it
  const pdError = (text) => { $('pd-error').textContent = text; $('pd-error').hidden = !text; };
  const pdLastDay = (d) => (d.ends_at ? vnDay(new Date(new Date(d.ends_at).getTime() - 1).toISOString()) : null);
  // The opening push while it is still to go, as pg_cron has it.
  const pdAnnounceJob = () => ((data.server && data.server.jobs) || []).find((j) => j.name === 'photo-days-announce');

  function pdState(d, now) {
    const t = (iso) => new Date(iso).getTime(), at = now.getTime();
    if (d.ends_at && at >= t(d.ends_at)) return 'ended';
    if (d.paused_at) return 'paused';
    return at < t(d.starts_at) ? 'before' : 'running';
  }

  function renderPhotoDays(now, today) {
    const d = data.photoDays;
    // An older server sends none; null is one that could not read it.
    $('photo-days').hidden = d === undefined;
    $('pd-body').hidden = !d;
    $('pd-changed').hidden = true;
    if (!d) {
      $('pd-line').textContent = 'Chưa đọc được số liệu của chương trình. Tải lại sau ít phút.';
      $('pd-line').className = 'small flush warn';
      return;
    }
    const state = pdState(d, now), last = pdLastDay(d), starts = vnDay(d.starts_at);
    const notYet = now < new Date(d.starts_at);
    const until = last ? ' đến hết ' + dayLabel(last) : ', chưa đặt ngày dừng';
    let text, cls = '';
    if (state === 'ended') {
      text = 'Đã kết thúc sau ngày ' + dayLabel(last) + '. App không còn hiện phần này; Plus đã tặng vẫn là của người nhận.';
    } else if (state === 'paused') {
      text = 'Đang tạm dừng từ ' + vnStamp(d.paused_at) + '. '
        + (notYet ? 'Nếu không bấm "Chạy lại" thì ngày ' + dayLabel(starts) + ' chương trình sẽ không bắt đầu.'
          : 'Không ai được tặng thêm và app không hiện phần này.');
      cls = 'warn';
    } else {
      text = state === 'before'
        ? 'Chưa bắt đầu. Chạy từ ' + dayLabel(starts) + until + '.'
        : 'Đang chạy' + until + '.';
      const job = pdAnnounceJob();
      if (d.announced_at) text += ' Đã báo cho ' + fmt(d.announced_to) + ' người lúc ' + vnStamp(d.announced_at) + '.';
      else if (job) text += ' Thông báo mở đầu gửi cho mọi người: ' + planOf(job).toLowerCase() + '.';
      else if (data.server && data.server.jobs) { text += ' Thông báo mở đầu chưa gửi và không có lịch gửi: bấm "Tạm dừng" rồi "Chạy lại" để xếp lại.'; cls = 'bad'; }
    }
    $('pd-line').textContent = text;
    $('pd-line').className = 'small flush' + (cls ? ' ' + cls : '');

    document.querySelectorAll('.pd-month').forEach((el) => { el.textContent = 'tháng ' + Number(d.month.slice(5)); });
    $('pd-senders').textContent = fmt(d.senders);
    $('pd-people').textContent = fmt(d.month_people);
    $('pd-plus').textContent = fmt(d.total_plus_days);
    $('pd-total').textContent = fmt(d.total_people);

    const box = $('pd-rungs');
    box.replaceChildren();
    if (notYet) box.append(span('Chưa ai được tặng. Đây là số người đã gửi đủ ngày trong tháng ' + Number(d.month.slice(5)) + ', để ước lượng trước.', 'muted small'));
    (d.rungs || []).forEach((r) => {
      const row = div('step'), name = div(''), bar = div('bar'), n = div('n');
      const small = (words) => Object.assign(document.createElement('small'), { textContent: words });
      name.append('Đủ ' + fmt(r.days) + ' ngày', small('tặng ' + fmt(r.plus_days) + ' ngày Plus'));
      const fill = document.createElement('i');
      fill.style.width = d.senders ? Math.round((r.reached / d.senders) * 100) + '%' : '0';
      bar.append(fill);
      const b = document.createElement('b');
      b.textContent = fmt(r.reached);
      n.append(b, ' người');
      const owed = r.reached - r.given;
      if (!notYet && state !== 'ended' && owed > 0) n.append(small(fmt(owed) + ' chưa được cộng'));
      row.append(name, bar, n);
      box.append(row);
    });

    const toggle = $('pd-toggle'), paused = !!d.paused_at;
    toggle.hidden = state === 'ended';
    toggle.disabled = false;
    toggle.textContent = paused ? 'Chạy lại' : 'Tạm dừng';
    toggle.className = paused ? 'primary' : 'danger';
    const input = $('pd-last');
    input.min = starts > today ? starts : today;
    input.max = shift(today, 366);
    input.disabled = false;
    if (!pdTyped) input.value = last || '';
    pdSaveState();

    const c = d.last_change;
    $('pd-changed').hidden = !c;
    if (c) {
      const to = c.detail && c.detail.to;
      const what = c.action === 'photo_days_pause' ? 'tạm dừng'
        : c.action === 'photo_days_resume' ? 'chạy lại'
        : 'đổi ngày dừng' + (to ? ' thành hết ' + dayLabel(pdLastDay({ ends_at: to })) : '');
      $('pd-changed').textContent = 'Lần đổi gần nhất trên trang này: ' + what + ', lúc ' + vnStamp(c.at) + '.';
    }
  }

  function pdSaveState() {
    const input = $('pd-last'), d = data && data.photoDays;
    $('pd-save').disabled = !d || !input.value || !input.checkValidity() || input.value === pdLastDay(d);
  }
  $('pd-last').addEventListener('input', () => { pdTyped = true; pdError(''); pdSaveState(); });

  $('pd-toggle').addEventListener('click', () => {
    const d = data && data.photoDays;
    if (!d) return;
    const now = new Date(), notYet = now < new Date(d.starts_at), starts = dayLabel(vnDay(d.starts_at));
    if (!d.paused_at) {
      if (!confirm('Tạm dừng "Gửi ảnh, nhận Plus"?\n\n'
        + (notYet ? 'Nếu vẫn dừng đến ngày ' + starts + ' thì chương trình sẽ không bắt đầu.'
          : 'Từ lúc này không ai được tặng thêm và phần này biến mất trong app. Plus đã tặng vẫn giữ nguyên.')
        + ' Không ai được báo; bấm "Chạy lại" lúc nào cũng được.')) return;
      pdCall({ action: 'pause' }, 'Đã tạm dừng chương trình.');
      return;
    }
    const late = !notYet && !d.announced_at && !pdAnnounceJob();
    if (!confirm('Chạy lại "Gửi ảnh, nhận Plus"?\n\n'
      + (notYet ? 'Chương trình sẽ bắt đầu ngày ' + starts + ' như đã đặt.'
        : 'App hiện lại phần này. Những ngày đã gửi ảnh trong lúc dừng vẫn được tính, nếu còn trong tháng này.')
      + (late ? ' Thông báo mở đầu chưa gửi lần nào: sẽ gửi cho mọi người lúc 20:00 gần nhất.' : ''))) return;
    pdCall({ action: 'resume' }, 'Chương trình đã chạy lại.');
  });

  $('pd-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = data && data.photoDays, day = $('pd-last').value;
    if (!d || $('pd-save').disabled) return;
    const was = pdLastDay(d), over = pdState(d, new Date()) === 'ended';
    if (!confirm('Chạy đến hết ngày ' + dayLabel(day) + '?\n\n'
      + (over ? (d.paused_at ? '' : 'Chương trình đã kết thúc sẽ chạy lại ngay. ')
        : day === vnDay(new Date().toISOString()) ? 'Chương trình dừng lúc 0 giờ đêm nay. '
        : was ? 'Đang đặt là hết ' + dayLabel(was) + '. ' : '')
      + 'Trang trợ giúp của Nook có ghi ngày dừng, nên cần sửa cả trang đó.')) return;
    pdCall({ action: 'end', lastDay: day }, 'Đã đổi: chạy đến hết ' + dayLabel(day) + '.');
  });

  async function pdCall(payload, words) {
    pdError('');
    $('pd-done').hidden = true;
    ['pd-toggle', 'pd-last', 'pd-save'].forEach((id) => { $(id).disabled = true; });
    try {
      const res = await signedCall('/photo-days', { method: 'POST', body: JSON.stringify(payload) });
      if (!res) return;
      if (res.ok) {
        pdTyped = false;
        done('pd-done', words);
      } else {
        pdError(message(res.body));
        // Changed from somewhere else: what is there now, not what was typed.
        if (res.status === 409) pdTyped = false;
      }
      if (res.ok || res.status === 409) await load();
    } catch {
      pdError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    } finally {
      if (data) render();
    }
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

  // Gửi khoảnh khắc over the last 30 days, test accounts left out; hidden
  // while the server has no numbers for it.
  function renderMomentLinks() {
    const m = data.momentLinks;
    $('moment-links').hidden = !m;
    if (!m) return;
    $('ml-made').textContent = fmt(m.made);
    $('ml-senders').textContent = fmt(m.senders);
    $('ml-opened').textContent = fmt(m.opened);
    $('ml-opens').textContent = fmt(m.opens);
    $('ml-joined').textContent = fmt(m.joined);
    const reported = Number(m.reported || 0);
    $('ml-reported').hidden = !reported;
    $('ml-reported').textContent = fmt(reported) + ' link bị người xem báo cáo, đã tắt.';
  }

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
    // Short, so the two columns leave the table inside a laptop's width.
    small.textContent = Number(week || 0) ? '+' + fmt(week) + ' / 7 ngày' : '0 / 7 ngày';
    small.title = Number(week || 0) ? fmt(week) + ' trong 7 ngày qua' : 'Không có trong 7 ngày qua';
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

  // Plus as a small chip, where it is: paid, given until a day, or given.
  const plusChip = (a) => (a.plus === 'Trả tiền' ? chip('Plus trả tiền', 'paid')
    : a.plus === 'Tặng' ? chip(a.plus_until ? 'Plus đến ' + dayLabel(vnDay(a.plus_until)).slice(0, 5) : 'Plus tặng', 'gift')
    : null);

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
      names.append(nameButton(a));
      if (a.display_name && a.display_name !== a.username) { const n = document.createElement('small'); n.textContent = a.display_name; names.append(n); }
      if (a.suspended_until) {
        const off = div('offrow');
        off.append(chip('Đã khoá', 'off'), unsuspendButton(a));
        names.append(off);
      }
      // Plus beside the name: a column of its own pushed the table past a
      // laptop's width (eleven columns, 1425 points in 1086).
      const plus = plusChip(a);
      if (plus) names.querySelector('button, span')?.after(' ', plus);
      who.append(avatar(a), names);
      cell(tr, who);
      cell(tr, chip(a.group, REAL.includes(a.group) ? 'real' : ''));
      cell(tr, away(a.days_away), a.active24 ? 'fresh' : a.active7 ? '' : 'away');
      cell(tr, dayLabel(a.joined));
      cell(tr, withWeek(a.posts, a.posts_7d), 'num');
      cell(tr, withWeek(a.messages, a.messages_7d), 'num');
      cell(tr, fmt(a.friends), 'num');
      // The phone and the build in one column; the country is the line
      // above the table (everyone has been in Vietnam).
      const kit = div('kit');
      kit.append(a.platform ? span(deviceNames(a.platform)) : Object.assign(span('Không có máy', 'warn'), { title: 'Không nhận được thông báo: chưa có máy nào đăng ký' }));
      const build = document.createElement('small');
      build.textContent = a.version ? 'bản ' + a.version : 'chưa rõ bản';
      build.className = versionClass(a.version);
      kit.append(build);
      cell(tr, kit);
      body.append(tr);
    });
    if (!rows.length) {
      const tr = document.createElement('tr');
      cell(tr, none, 'muted').colSpan = 8;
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
      const name = span('', 'mname');
      name.append(nameButton(a));
      who.append(name);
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

  // Where in the app an error came from, worded: Flutter's own handler and
  // the zone's name no place, and an error they catch was not handled.
  const PLACES = {
    "Instance of 'DiagnosticsProperty<void>'": 'Lỗi chưa được bắt (Flutter)',
    'Uncaught zone error': 'Lỗi chưa được bắt',
  };
  const placeOf = (c) => PLACES[c.context] || c.context || 'Không rõ chỗ';
  const PLATFORMS = { ios: 'iPhone', android: 'Android', api: 'Máy chủ' };
  const platformOf = (c) => PLATFORMS[c.platform] || c.platform || 'Không rõ máy';
  // A build as numbers to compare: version, build, Shorebird patch ("1.1.8+56
  // vá 6"). What a fix's build leaves out counts as 0, so 1.1.9+66 is 1.1.9
  // or later, and 1.1.8+56 with no patch is before 1.1.8+56 vá 6.
  const buildParts = (v) => {
    const m = /(\d+)\.(\d+)(?:\.(\d+))?(?:\+(\d+))?(?:\s*vá\s*(\d+))?/.exec((v || '').normalize('NFC'));
    return m ? m.slice(1).map((x) => Number(x || 0)) : null;
  };
  const atOrAfter = (v, fix) => {
    const a = buildParts(v), b = buildParts(fix);
    if (!a || !b) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return true;
  };
  // The same as the admin function and the table.
  const FIXED_IN = /^\d{1,3}(\.\d{1,3}){1,2}(\+\d{1,5})?( vá \d{1,3})?$/;
  // 'back': marked fixed, yet sent by that build or a later one; 'new': not
  // marked; 'fixed' and 'known' (not the app's): marked, drawn faded, last.
  const crashState = (c) => {
    const m = c.mark;
    if (!m) return 'new';
    if (m.status === 'fixed') return atOrAfter(c.app_version, m.fixed_in) ? 'back' : 'fixed';
    return 'known';
  };
  const STATE_ORDER = { back: 0, new: 1, fixed: 2, known: 2 };
  const sameKind = (a, b) => a.platform === b.platform && a.context === b.context && a.kind === b.kind;
  // Kinds of error in versions still in use that want looking at, for "Cần xem".
  let crashTodo = { back: 0, fresh: 0 };

  function crashChip(c, state) {
    const box = div('');
    if (state === 'new') box.append(chip('Chưa xem', 'soon'));
    else if (state === 'back') box.append(chip('Lỗi quay lại', 'off'), Object.assign(div('done'), { textContent: 'Đã đánh dấu sửa ở ' + c.mark.fixed_in }));
    else if (state === 'fixed') box.append(chip('Đã sửa ở ' + c.mark.fixed_in, 'paid'));
    else box.append(chip('Không phải lỗi app', ''));
    return box;
  }

  function crashButton(c, state) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini';
    b.textContent = state === 'new' ? 'Đánh dấu' : 'Sửa';
    b.addEventListener('click', () => openCrash(c));
    return b;
  }

  // What the error is: where in the app, on which phones, the message, and
  // the mark's note with what came after it.
  function crashWhat(c, state) {
    const box = div('cwhat');
    if (data.crashMarks) box.append(Object.assign(div('cplace'), { textContent: placeOf(c) + ' · ' + platformOf(c) }));
    box.append(Object.assign(div('mkind'), { textContent: c.kind }));
    if (c.mark && c.mark.note) box.append(Object.assign(div('cnote'), { textContent: c.mark.note }));
    const after = Number(c.since_mark || 0);
    if (c.mark && after) {
      box.append(Object.assign(div('cnote' + (state === 'back' ? ' bad' : '')), {
        textContent: '+' + fmt(after) + ' lần từ khi đánh dấu ngày ' + dayLabel(vnDay(c.mark.marked_at)),
      }));
    }
    return box;
  }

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
    const live = data.crashes.filter((c) => inUse(c.app_version));
    // Counted by kind, not by version: one kind in two builds is one to look at.
    const kinds = (state) => new Set(live.filter((c) => crashState(c) === state).map((c) => [c.platform, c.context, c.kind].join('\u0000'))).size;
    crashTodo = data.crashMarks ? { back: kinds('back'), fresh: kinds('new') } : { back: 0, fresh: 0 };
    const shown = (allCrashes ? data.crashes.slice() : live)
      .sort((a, b) => (data.crashMarks ? STATE_ORDER[crashState(a)] - STATE_ORDER[crashState(b)] : 0)
        || String(b.last_at).localeCompare(String(a.last_at)));
    const hiddenTimes = data.crashes.filter((c) => !inUse(c.app_version)).reduce((n, c) => n + Number(c.count), 0);
    const toggle = $('crashes-all');
    toggle.hidden = !allCrashes && !hiddenTimes;
    toggle.textContent = allCrashes ? 'Chỉ hiện bản còn người dùng' : 'Hiện cả bản cũ (' + fmt(hiddenTimes) + ' lần)';
    $('crashes-note').textContent = '30 ngày qua, gộp theo phiên bản, máy và loại lỗi. Phần lớn là lỗi mạng hoặc link ảnh hết hạn mà app đã tự xử lý, không phải app bị văng. '
      + 'Lỗi của bản đang bán trên App Store (' + LATEST + ') có viền đỏ; bản số cao hơn là bản thử (TestFlight, Google Play nội bộ).'
      + (data.crashMarks ? ' Lỗi đã đánh dấu nằm cuối và mờ đi; lỗi đã sửa mà vẫn đến từ bản sửa hoặc mới hơn hiện "Lỗi quay lại".' : '')
      + (allCrashes ? '' : ' Đang ẩn các bản không còn tài khoản nào mở trong ' + IN_USE_DAYS + ' ngày qua.');
    if (!shown.length) {
      return emptyRow(body, list, data.crashes.length ? 'Các bản còn người dùng không gửi lỗi nào trong 30 ngày qua.' : 'Không có lỗi nào trong 30 ngày qua.', 5);
    }
    const label = (v, card) => {
      if (v === 'unknown') return card ? chip('Không rõ bản', '') : 'Không rõ';
      const r = versionRank(v);
      if (r === latest) return chip(v, 'new');
      if (r > latest) return chip(v + ' · bản thử', 'test');
      return card ? chip(v, '') : v;
    };
    shown.forEach((c) => {
      const state = crashState(c);
      const faded = data.crashMarks && (state === 'fixed' || state === 'known');
      const card = div('mcard' + (faded ? ' dim' : '') + (data.crashMarks && state === 'back' ? ' back' : ''));
      const head = div('mrow');
      head.append(label(c.app_version, true), span(fmt(c.count) + ' lần · ' + dayLabel(vnDay(c.last_at)), 'mmeta'));
      card.append(head, crashWhat(c, state));
      if (data.crashMarks) {
        const acts = div('acts');
        acts.append(crashChip(c, state), crashButton(c, state));
        card.append(acts);
      }
      list.append(card);
      const tr = document.createElement('tr');
      if (faded) tr.className = 'dim';
      else if (data.crashMarks && state === 'back') tr.className = 'back';
      cell(tr, label(c.app_version, false));
      cell(tr, crashWhat(c, state), 'msg');
      cell(tr, fmt(c.count), 'num');
      cell(tr, dayLabel(vnDay(c.last_at)), 'nowrap');
      if (data.crashMarks) {
        const acts = div('cstate');
        acts.append(crashChip(c, state), crashButton(c, state));
        cell(tr, acts);
      } else {
        cell(tr, '—', 'muted');
      }
      body.append(tr);
    });
  }

  // ---- marking one kind of error -------------------------------------------
  let crashOpen = null;
  const crashError = (text) => { $('crash-error').textContent = text; $('crash-error').hidden = !text; };

  function openCrash(c) {
    crashOpen = c;
    const m = c.mark;
    $('crash-sub').textContent = placeOf(c) + ' · ' + platformOf(c) + ' · ' + c.app_version;
    $('crash-kind').textContent = c.kind;
    document.querySelectorAll('input[name="crash-status"]').forEach((r) => {
      r.checked = m ? r.value === m.status : false;
    });
    $('crash-fixed-in').value = (m && m.fixed_in) || '';
    $('crash-fixed-in').placeholder = LATEST;
    $('crash-note').value = (m && m.note) || '';
    crashError('');
    $('crash-save').disabled = false;
    $('crash-sheet').showModal();
  }

  $('crash-close').addEventListener('click', () => $('crash-sheet').close());
  $('crash-sheet').addEventListener('click', (e) => { if (e.target === $('crash-sheet')) $('crash-sheet').close(); });
  $('crash-sheet').addEventListener('close', () => { crashOpen = null; });
  // Typing the build means it was fixed there.
  $('crash-fixed-in').addEventListener('input', () => {
    document.querySelector('input[name="crash-status"][value="fixed"]').checked = true;
    crashError('');
  });
  $('crash-form').addEventListener('change', () => crashError(''));

  $('crash-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = crashOpen;
    if (!c) return;
    const picked = document.querySelector('input[name="crash-status"]:checked');
    if (!picked) { crashError('Chọn một trong ba.'); return; }
    const status = picked.value || null;
    // "va" for "vá", as a keyboard without marks gives it.
    const fixedIn = $('crash-fixed-in').value.normalize('NFC').trim().replace(/\s+v[aá]\s*(\d)/i, ' vá $1');
    if (status === 'fixed' && !FIXED_IN.test(fixedIn)) {
      crashError('Ghi bản đã sửa như 1.1.9, 1.1.9+66 hoặc 1.1.8+56 vá 6.');
      $('crash-fixed-in').focus();
      return;
    }
    crashError('');
    $('crash-save').disabled = true;
    try {
      const r = await signedCall('/crashes/mark', {
        method: 'POST',
        body: JSON.stringify({ platform: c.platform, context: c.context, kind: c.kind, status, fixedIn, note: $('crash-note').value }),
      });
      if (!r) { closeSheets(); return; }
      if (!r.ok) { crashError(message(r.body)); return; }
      // Every build's row of this kind carries the one mark.
      data.crashes.forEach((x) => { if (sameKind(x, c)) { x.mark = r.body.mark; x.since_mark = 0; } });
      $('crash-sheet').close();
      renderCrashes();
      renderAttention();
    } catch {
      crashError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    } finally {
      $('crash-save').disabled = false;
    }
  });

  // ---- which features are used -------------------------------------------
  // The server's keys (admin_features), worded, and the release each came
  // in where that matters: a feature not in the App Store yet reads 0
  // because nobody can have it.
  const FEATURES = {
    post: 'Đăng ảnh, video',
    video: 'Quay video',
    reaction: 'Thả cảm xúc vào ảnh',
    message: 'Nhắn tin riêng',
    group_message: 'Nhắn trong nhóm',
    group_create: 'Tạo nhóm',
    invite: 'Mời được bạn mới',
    poke: 'Chọc',
    miss: 'Nhớ bạn',
    couple_note: 'Lời nhắn cho người ấy',
    couple_date: 'Thêm ngày kỷ niệm',
    together_start: 'Bắt đầu Chụp cùng lúc',
    together_photo: 'Chụp trong Chụp cùng lúc',
    cutout: 'Gửi nhãn dán từ ảnh',
    gift: 'Tặng Lì xì Plus',
    poll_ask: 'Tạo bình chọn trên ảnh',
    poll_vote: 'Trả lời bình chọn',
    music: 'Gắn nhạc vào ảnh',
    voice: 'Ghi giọng nói vào ảnh',
    note_reply: 'Trả lời ghi chú 24 giờ',
    countdown: 'Thêm đếm ngày',
  };
  const FEATURE_SINCE = { poll_ask: '1.1.7', poll_vote: '1.1.7', music: '1.1.7', voice: '1.1.7', note_reply: '1.1.7', countdown: '1.1.7' };
  const sinceChip = (key) => {
    const v = FEATURE_SINCE[key];
    if (!v) return null;
    return versionRank(v) > versionRank(LATEST) ? chip(v + ' · chưa phát hành', 'soon') : chip('mới ' + v, 'real');
  };
  const pct = (n, of) => (of ? Math.round((n / of) * 100) + '%' : '');

  function renderFeatures(accounts, now) {
    const body = $('features'), list = $('features-m'), states = $('states');
    body.replaceChildren();
    list.replaceChildren();
    const f = data.features;
    if (!f) {
      states.textContent = 'Chưa đọc được số liệu tính năng (máy chủ cần bản cập nhật, hoặc đang lỗi).';
      states.className = 'small flush muted';
      return emptyRow(body, list, 'Chưa có số.', 5);
    }
    states.className = 'small flush';
    // Of the people in the "Người dùng" group who did anything in 30 days.
    const active30 = accounts.filter((a) => a.group === 'Người dùng' && a.last_active_at && now - new Date(a.last_active_at) <= 30 * 864e5).length;
    const st = f.states || {};
    const parts = [
      fmt(st.couples) + ' cặp người ấy đã chọn nhau' + (Number(st.couple_waiting) ? ' (' + fmt(st.couple_waiting) + ' người đang chờ người kia chọn lại)' : ''),
      fmt(st.group_people) + ' người trong ' + fmt(st.groups) + ' nhóm',
      fmt(st.circle_people) + ' người có góc',
      fmt(st.countdown_people) + ' người có đếm ngày',
      fmt(st.notes_live) + ' ghi chú 24 giờ đang hiện',
    ];
    states.replaceChildren('Đang có: ' + parts.join(' · ') + '. ');
    states.append(span(fmt(active30) + ' người dùng có hoạt động trong 30 ngày qua.', 'muted'));
    const got = new Map((f.list || []).map((x) => [x.key, x]));
    // Every feature the page knows, used or not, most used first; a key the
    // page does not know yet still shows, by its own name.
    const keys = [...new Set([...Object.keys(FEATURES), ...got.keys()])];
    const rows = keys.map((key) => got.get(key) || { key, people_7d: 0, people_30d: 0, uses_30d: 0, last_at: null })
      .sort((x, y) => y.people_30d - x.people_30d || y.uses_30d - x.uses_30d || keys.indexOf(x.key) - keys.indexOf(y.key));
    const idle = rows.filter((r) => !Number(r.people_30d));
    rows.filter((r) => Number(r.people_30d)).forEach((r) => {
      const name = FEATURES[r.key] || r.key;
      const label = () => {
        const box = span('');
        box.append(name);
        const c = sinceChip(r.key);
        if (c) box.append(' ', c);
        return box;
      };
      const last = r.last_at ? away(Math.round((new Date(vnDay(now.toISOString())) - new Date(vnDay(r.last_at))) / 864e5)) : '—';
      const tr = document.createElement('tr');
      cell(tr, label());
      cell(tr, fmt(r.people_7d), 'num');
      const thirty = span('');
      thirty.append(fmt(r.people_30d));
      if (active30) thirty.append(Object.assign(document.createElement('small'), { textContent: pct(r.people_30d, active30) }));
      cell(tr, thirty, 'num');
      cell(tr, fmt(r.uses_30d), 'num');
      cell(tr, last);
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(label(), span(fmt(r.people_30d) + ' người', 'mname'));
      card.append(head, Object.assign(div('mmeta'), {
        textContent: fmt(r.people_7d) + ' người trong 7 ngày · ' + fmt(r.uses_30d) + ' lượt trong 30 ngày'
          + (active30 ? ' · ' + pct(r.people_30d, active30) + ' người dùng' : '') + ' · gần nhất ' + last.toLowerCase(),
      }));
      list.append(card);
    });
    // The rest in one line each: not yet in the store, and nobody in 30 days.
    const named = (r) => FEATURES[r.key] || r.key;
    const soon = idle.filter((r) => FEATURE_SINCE[r.key] && versionRank(FEATURE_SINCE[r.key]) > versionRank(LATEST));
    const none = idle.filter((r) => !soon.includes(r));
    const restLine = (title, items, cls) => {
      if (!items.length) return;
      const text = items.map(named).join(', ');
      const tr = document.createElement('tr');
      tr.className = 'away';
      const td = cell(tr, '');
      td.colSpan = 5;
      td.append(span(title + ' ', cls), text);
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(title, 'mname'));
      card.append(head, Object.assign(div('mmeta'), { textContent: text }));
      list.append(card);
    };
    restLine('Chưa ai dùng trong 30 ngày:', none, 'rest-title');
    const ver = soon.length ? FEATURE_SINCE[soon[0].key] : '';
    restLine('Chờ bản ' + ver + ' (chưa phát hành):', soon, 'rest-title');
    if (!body.children.length) emptyRow(body, list, 'Chưa có số.', 5);
    featuresFold();
  }

  // The ten most used, and the rest behind a button: all of them, 75 rows,
  // put the campaigns under a screen and a half of table.
  const FEATURES_SHOWN = 10;
  let featuresOpen = false;
  function featuresFold() {
    const rows = [...$('features').children], cards = [...$('features-m').children];
    const extra = Math.max(rows.length - FEATURES_SHOWN, 0);
    rows.forEach((tr, i) => { tr.hidden = !featuresOpen && i >= FEATURES_SHOWN; });
    cards.forEach((card, i) => { card.hidden = !featuresOpen && i >= FEATURES_SHOWN; });
    const more = $('features-more');
    more.hidden = extra === 0;
    more.textContent = featuresOpen ? 'Thu gọn' : 'Xem thêm ' + fmt(extra) + ' dòng';
    more.setAttribute('aria-expanded', String(featuresOpen));
  }
  $('features-more').addEventListener('click', () => { featuresOpen = !featuresOpen; featuresFold(); });

  // The app's anonymous counts, worded. A name the page does not know yet
  // shows as the app sent it.
  const EVENTS = {
    app_opened: 'Mở app',
    auth_login_success: 'Đăng nhập', auth_login_failure: 'Đăng nhập sai',
    auth_register_success: 'Đăng ký', auth_register_failure: 'Đăng ký không được',
    welcome_named: 'Đặt tên ở màn chào', welcome_photo: 'Đặt ảnh đại diện ở màn chào', welcome_skipped: 'Bỏ qua màn chào',
    first_steps_opened: 'Mở "Bắt đầu 0/3"', first_steps_finished: 'Xong "Bắt đầu"',
    recovery_nudge_shown: 'Được nhắc thêm email khôi phục', recovery_nudge_taken: 'Bấm thêm email khôi phục', recovery_email_verified: 'Xác minh email khôi phục',
    password_reset: 'Đặt lại mật khẩu',
    capture_taken: 'Chụp ảnh', capture_uploaded: 'Gửi ảnh xong', capture_failed: 'Gửi ảnh lỗi',
    capture_themes_opened: 'Mở bảng chủ đề camera', capture_timer_used: 'Dùng hẹn giờ chụp',
    review_prompt_shown: 'Được mời đánh giá app', feedback_ask_shown: 'Được hỏi góp ý trong bảng tin', feed_refreshed: 'Tải lại bảng tin',
    gold_paywall_opened: 'Mở trang Plus', gold_purchase_success: 'Mua Plus', gold_purchase_failed: 'Mua Plus không được', gold_restored: 'Khôi phục Plus',
    gold_camera_theme_changed: 'Đổi chủ đề camera', gold_app_icon_changed: 'Đổi icon app', gold_library_upload: 'Gửi ảnh từ thư viện',
    gold_video_recorded: 'Quay video dài', gold_streak_restored: 'Mua lại chuỗi ngày',
    reaction_sent: 'Thả cảm xúc', poll_voted: 'Trả lời bình chọn', poll_asked: 'Tạo bình chọn',
    status_note_posted: 'Viết ghi chú 24 giờ', status_note_replied: 'Trả lời ghi chú 24 giờ', status_note_music: 'Gắn nhạc vào ghi chú',
    countdown_added: 'Thêm đếm ngày', collage_made: 'Làm ảnh ghép', voice_recorded: 'Ghi giọng nói vào ảnh', music_added: 'Gắn nhạc vào ảnh',
    message_sent: 'Nhắn tin', invite_shared: 'Chia sẻ link mời', invite_nudge_shown: 'Được gợi ý mời bạn', invite_nudge_taken: 'Bấm mời từ gợi ý',
    invite_redeemed: 'Vào bằng mã mời', invite_qr_shown: 'Mở mã QR mời',
    couple_paired: 'Chọn người ấy', couple_link_shared: 'Gửi link người ấy', couple_link_taken: 'Nhận link người ấy',
    couple_miss_sent: 'Nhớ bạn', couple_note_text: 'Lời nhắn bằng chữ', couple_note_drawing: 'Lời nhắn bằng hình vẽ',
    couple_date_saved: 'Lưu ngày kỷ niệm', couple_album_opened: 'Mở album đôi',
    contacts_matched: 'Quét danh bạ', friend_added: 'Thêm bạn', friend_limit_hit: 'Chạm giới hạn bạn bè', friend_hidden: 'Ẩn ảnh một người bạn',
    widget_guide_shown: 'Được hướng dẫn đặt widget', widget_guide_accepted: 'Bấm làm theo hướng dẫn widget', widget_installed: 'Đặt widget',
    widget_on_screen: 'Có widget trên máy', widget_on_screen_home: 'Có widget màn hình chính', widget_on_screen_couple: 'Có widget màn hình khoá', widget_on_screen_note: 'Có widget lời nhắn',
    theme_promo_opened: 'Mở thẻ chủ đề trong bảng tin',
    group_created: 'Tạo nhóm', group_message_sent: 'Nhắn trong nhóm', group_photo_set: 'Đổi ảnh nhóm', group_nickname_set: 'Đặt biệt danh trong nhóm',
    group_theme_changed: 'Đổi chủ đề nhóm', group_replied: 'Trả lời tin trong nhóm', group_reacted: 'Thả cảm xúc tin trong nhóm',
    group_mentioned: 'Gắn @ trong nhóm', group_searched: 'Tìm trong nhóm',
    story_preview_opened: 'Mở xem trước Story', story_photo_shared: 'Chia sẻ ảnh lên Story', story_recap_shared: 'Chia sẻ tuần lên Story',
    story_year_recap_shared: 'Chia sẻ năm lên Story', story_couple_shared: 'Chia sẻ ngày yêu lên Story', story_share_failed: 'Chia sẻ Story lỗi',
    review_filter: 'Dùng bộ lọc ảnh', review_filter_plus: 'Dùng bộ lọc Plus', review_zoom: 'Phóng to ảnh trước khi gửi', review_sticker: 'Gắn nhãn dán lên ảnh',
    chat_message_edited: 'Sửa tin nhắn trong chat', group_message_edited: 'Sửa tin nhắn trong nhóm', chat_photo_filter: 'Bộ lọc cho ảnh trong chat', chat_photo_zoom: 'Phóng to ảnh trong chat', chat_photo_sticker: 'Nhãn dán lên ảnh trong chat', chat_photo_draw: 'Vẽ lên ảnh trong chat', chat_photo_text: 'Viết chữ lên ảnh trong chat', chat_photo_crop: 'Cắt, xoay ảnh trong chat',
    caption_written: 'Viết chú thích', caption_font: 'Đổi phông chú thích', caption_font_plus: 'Dùng phông Plus', caption_ink: 'Đổi màu chữ chú thích',
    caption_size: 'Đổi cỡ chữ chú thích', caption_moved: 'Kéo chú thích lên xuống', sent_to_some: 'Gửi ảnh cho vài người',
    chat_sticker_sent: 'Gửi nhãn dán trong chat', chat_searched: 'Tìm trong chat', chat_theme_changed: 'Đổi chủ đề chat', chat_nickname_set: 'Đặt biệt danh trong chat',
    year_recap_opened: 'Mở "Năm của bạn"', gift_bought: 'Mua Lì xì Plus', gift_sent: 'Gửi Lì xì Plus', gift_sheet_opened: 'Mở bảng Lì xì Plus',
    circle_created: 'Tạo góc', circle_used: 'Gửi ảnh cho một góc', poke_sent: 'Chọc',
    together_started: 'Bắt đầu Chụp cùng lúc', together_started_some: 'Chụp cùng lúc với vài người', together_joined: 'Chụp trong Chụp cùng lúc',
    together_opened: 'Mở trang Chụp cùng lúc', together_share_allowed: 'Cho phép lưu dải ảnh', sticker_made: 'Tạo nhãn dán từ ảnh',
  };

  function renderAppEvents() {
    const body = $('app-events'), list = $('app-events-m'), note = $('app-events-note');
    body.replaceChildren();
    list.replaceChildren();
    const rows = data.appEvents;
    $('app-events-box').hidden = !Array.isArray(rows);
    if (!Array.isArray(rows)) return;
    note.textContent = 'Từ những máy bật "Gửi số liệu sử dụng ẩn danh" (từ 1.1.7 mặc định tắt), gồm cả máy thử, không có tên ai. Mỗi máy gửi mỗi ngày đã qua một lần, nên cột cuối là ngày đông máy nhất, không phải tổng số máy.';
    note.className = 'mt6 muted small';
    if (!rows.length) return emptyRow(body, list, 'Chưa có máy nào gửi số liệu trong 14 ngày qua.', 3);
    rows.forEach((r) => {
      const name = EVENTS[r.event] || r.event;
      const tr = document.createElement('tr');
      cell(tr, name);
      cell(tr, fmt(r.times), 'num');
      cell(tr, fmt(r.mostPhones), 'num');
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(name, ''), span(fmt(r.times) + ' lần', 'mname'));
      card.append(head, Object.assign(div('mmeta'), { textContent: 'nhiều nhất ' + fmt(r.mostPhones) + ' máy một ngày' }));
      list.append(card);
    });
  }

  // ---- recovery addresses, Plus running out ------------------------------
  function renderRecovery(real) {
    const box = $('recovery');
    const known = real.filter((a) => a.recovery !== null && a.recovery !== undefined);
    box.replaceChildren('Email khôi phục: ');
    if (!known.length) { box.append(span('chưa đọc được', 'muted')); return; }
    const n = known.filter((a) => a.recovery).length;
    const b = document.createElement('b');
    b.textContent = fmt(n) + ' trên ' + fmt(real.length);
    box.append(b, ' người dùng thật đã xác minh. ');
    box.append(span(n === real.length ? 'Ai quên mật khẩu cũng đặt lại được.'
      : 'Ai chưa có mà quên mật khẩu thì không tự lấy lại tài khoản được.', n ? 'muted' : 'warn'));
  }

  const daysUntil = (iso, now) => Math.ceil((new Date(iso) - now) / 864e5);
  const giftSource = (s) => (s === 'gift' ? 'Lì xì' : 'Tặng');

  // Given Plus (by hand, an invite's reward, a gift) that ends in the next
  // 14 days or ended in the last 14: the moment to give more, or not.
  function renderPlusEnding(accounts, now) {
    const box = $('plus-ending'), body = $('plus-ending-rows'), list = $('plus-ending-m');
    body.replaceChildren();
    list.replaceChildren();
    const rows = accounts
      .filter((a) => (a.plus_source === 'promo' || a.plus_source === 'gift') && a.plus_until && a.group !== 'Thử nghiệm')
      .map((a) => ({ a, left: daysUntil(a.plus_until, now) }))
      .filter(({ a, left }) => (a.plus_running ? left <= 14 : left >= -14))
      .sort((x, y) => new Date(x.a.plus_until) - new Date(y.a.plus_until));
    const soon = rows.filter(({ a, left }) => a.plus_running && left <= 7 && REAL.includes(a.group)).length;
    box.dataset.soon = String(soon);
    const ending = rows.filter(({ a }) => a.plus_running).length;
    $('plus-ending-line').textContent = rows.length
      ? fmt(ending) + ' người hết Plus tặng trong 14 ngày tới, ' + fmt(rows.length - ending) + ' người vừa hết trong 14 ngày qua. Bấm "Xem" để tặng thêm.'
      : 'Không ai hết Plus tặng trong 14 ngày tới hay 14 ngày qua.';
    $('plus-ending-table').hidden = !rows.length;
    list.hidden = !rows.length;
    rows.forEach(({ a, left }) => {
      const state = a.plus_running ? (left <= 1 ? 'Còn dưới 1 ngày' : 'Còn ' + left + ' ngày') : 'Đã hết ' + away(Math.max(0, -left)).toLowerCase();
      const cls = a.plus_running ? (left <= 7 ? 'warn' : '') : 'muted';
      const look = () => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mini';
        b.textContent = 'Xem';
        b.setAttribute('aria-label', 'Xem tài khoản ' + a.username);
        b.addEventListener('click', () => openAccount(a));
        return b;
      };
      const tr = document.createElement('tr');
      const who = div('user');
      who.append(avatar(a), span(a.username));
      cell(tr, who);
      cell(tr, chip(giftSource(a.plus_source), 'gift'));
      cell(tr, dayLabel(vnDay(a.plus_until)));
      cell(tr, state, cls);
      cell(tr, look(), 'num');
      body.append(tr);
      const card = div('mcard');
      const head = div('mrow');
      head.append(span(a.username, 'mname'), span(state, 'small ' + cls));
      const meta = div('mrow');
      meta.append(span(giftSource(a.plus_source) + ' · hết ' + dayLabel(vnDay(a.plus_until)), 'mmeta'), look());
      card.append(head, meta);
      list.append(card);
    });
  }

  // ---- one account -------------------------------------------------------
  // Opened from its name. What the page may know about someone, read only
  // then: no photo, message or address.
  let accountOpen = null;

  function nameButton(a) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'namebtn';
    b.textContent = a.username;
    b.setAttribute('aria-label', 'Mở tài khoản ' + a.username);
    b.addEventListener('click', () => openAccount(a));
    return b;
  }

  const accError = (text) => { $('acc-error').textContent = text; $('acc-error').hidden = !text; };

  async function openAccount(a) {
    const mine = { id: a.id, row: a };
    accountOpen = mine;
    $('acc-who').replaceChildren(avatar(a), $('acc-who').lastElementChild || div(''));
    $('acc-title').textContent = a.username;
    $('acc-sub').textContent = [a.display_name && a.display_name !== a.username ? a.display_name : '', a.group].filter(Boolean).join(' · ');
    $('acc-content').replaceChildren(Object.assign(div('muted small'), { textContent: 'Đang tải…' }));
    $('acc-actions').replaceChildren();
    accError('');
    if (!$('account-sheet').open) { $('acc-done').hidden = true; $('account-sheet').showModal(); }
    try {
      const res = await signedCall('/accounts/detail', { method: 'POST', body: JSON.stringify({ userId: a.id }) });
      if (accountOpen !== mine) return;
      if (!res) { closeSheets(); return; }
      if (!res.ok) { $('acc-content').replaceChildren(); accError(message(res.body)); return; }
      drawAccount(mine, res.body);
    } catch {
      if (accountOpen !== mine) return;
      $('acc-content').replaceChildren();
      accError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
  }

  const STORES = { app_store: 'App Store', play_store: 'Google Play' };
  const PURPOSES = { account: 'Tài khoản', sharing: 'Chia sẻ với bạn bè', usage_stats: 'Số liệu ẩn danh' };
  const isStore = (p) => !!p && !!STORES[p.source];

  // Plus in words: what it is, and a smaller line under it.
  function plusWords(p, now) {
    if (!p || !p.source) return ['Không có', ''];
    const from = STORES[p.source] || (p.source === 'gift' ? 'Lì xì Plus' : 'tặng tay hoặc thưởng mời bạn');
    if (!p.running) return ['Không có', p.until ? 'Gói ' + from + ' đã hết ' + dayLabel(vnDay(p.until)) : ''];
    const after = p.gift_until && isStore(p) ? ', sau đó còn quà đến ' + dayLabel(vnDay(p.gift_until)) : '';
    if (isStore(p)) {
      return ['Trả tiền' + (p.until ? (p.will_renew === false ? ', hết ' : ', gia hạn ') + dayLabel(vnDay(p.until)) : ''),
        from + (p.is_trial ? ', đang dùng thử' : '') + after];
    }
    if (!p.until) return ['Tặng, không thời hạn', from];
    return ['Tặng, đến ' + dayLabel(vnDay(p.until)), from + ' · còn ' + daysUntil(p.until, now) + ' ngày'];
  }

  function actionLine(x) {
    let text = ACTIONS[x.action] || x.action;
    const d = x.detail || {};
    if (x.action === 'grant_plus') text += d.days ? ' ' + d.days + ' ngày' + (d.until ? ', đến ' + dayLabel(vnDay(d.until)) : '') : ' không thời hạn';
    return text;
  }

  function drawAccount(mine, d) {
    const now = new Date();
    const a = mine.row;
    const box = $('acc-content');
    box.replaceChildren();
    if (d.suspended_until) $('acc-sub').append(' · ', chip('Đã khoá', 'off'));
    const facts = document.createElement('dl');
    facts.className = 'facts';
    const fact = (label, value, small, cls) => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      if (cls) dd.className = cls;
      if (value instanceof Node) dd.append(value); else dd.append(value);
      if (small) dd.append(Object.assign(document.createElement('small'), { textContent: small }));
      facts.append(dt, dd);
    };
    fact('Tham gia', dayLabel(vnDay(d.joined_at)), a.last_active_at ? 'hoạt động gần nhất ' + away(a.days_away).toLowerCase() : 'chưa hoạt động');
    if (d.devices.length) {
      const lines = div('');
      d.devices.forEach((x, i) => {
        const line = div('');
        line.append([deviceNames(x.platform), x.app_version ? 'bản ' + x.app_version : 'bản cũ hơn 1.1.3'].filter(Boolean).join(', '));
        line.append(Object.assign(document.createElement('small'), { textContent: 'báo về ' + vnStamp(x.updated_at) }));
        if (i) line.className = 'mt4only';
        lines.append(line);
      });
      fact(d.devices.length > 1 ? 'Máy (' + d.devices.length + ')' : 'Máy', lines);
    } else fact('Máy', 'Không có máy nhận thông báo', '', 'warn');
    fact('Widget', d.widget_key_at ? 'Đã dùng widget' : 'Chưa dùng', d.widget_key_at ? 'khoá widget từ ' + dayLabel(vnDay(d.widget_key_at)) : '');
    if (d.country) fact('Nước', countryLabel(d.country), d.country_at ? 'lần cuối ' + dayLabel(vnDay(d.country_at)) : '');
    fact('Email khôi phục',
      d.recovery === 'verified' ? 'Đã xác minh' : d.recovery === 'unverified' ? 'Có nhưng chưa xác minh' : 'Chưa có',
      d.recovery === 'verified' ? '' : 'quên mật khẩu thì không tự lấy lại được',
      d.recovery === 'verified' ? 'fresh' : 'warn');
    const [plus, plusSmall] = plusWords(d.plus, now);
    fact('Plus', plus, plusSmall, d.plus && d.plus.running ? '' : 'muted');
    if (Number(d.gifts_sent) || Number(d.gifts_received)) fact('Lì xì Plus', 'Đã tặng ' + fmt(d.gifts_sent) + ' · được tặng ' + fmt(d.gifts_received));
    if (d.partner) fact('Người ấy', d.partner.username, d.partner.mutual ? 'đã chọn nhau' + (d.partner.since ? ', từ ' + dayLabel(d.partner.since) : '') : 'đã chọn, chờ người kia chọn lại');
    const invite = [d.invited_by ? 'Vào qua lời mời của ' + d.invited_by : '', Number(d.invited) ? 'đã mời được ' + fmt(d.invited) + ' người' : ''].filter(Boolean);
    if (invite.length) fact('Mời bạn', invite.join(', '));
    const c = d.counts || {};
    fact('Số liệu', fmt(c.friends) + ' bạn · ' + fmt(c.posts) + ' bài · ' + fmt(c.messages) + ' tin đã gửi',
      fmt(c.posts_30d) + ' bài trong 30 ngày · ' + fmt(c.groups) + ' nhóm · ' + fmt(c.circles) + ' góc · ' + fmt(c.countdowns) + ' đếm ngày');
    if (d.consents.length) {
      const latest = d.consents.reduce((x, y) => (y.at > x.at ? y : x));
      fact('Đồng ý', d.consents.map((x) => (PURPOSES[x.purpose] || x.purpose) + ': ' + (x.granted ? 'có' : 'không')).join(' · '),
        'trả lời lần cuối ' + dayLabel(vnDay(latest.at)) + ', chính sách ' + latest.policy_version);
    } else fact('Đồng ý', 'Chưa trả lời màn đồng ý', 'màn này có từ 1.1.7', 'muted');
    box.append(facts);

    box.append(Object.assign(document.createElement('h3'), { textContent: 'Báo cáo về người này' }));
    if (d.reports_about.length) {
      const ul = document.createElement('ul');
      ul.className = 'hist';
      d.reports_about.forEach((r) => {
        const li = document.createElement('li');
        const what = span((REASONS[r.reason] || r.reason) + ', do ' + (r.by || 'không rõ') + ' báo ');
        what.append(r.reviewed_at ? chip('Đã xem', '') : chip('Chờ xem', 'new'));
        li.append(what, span(dayLabel(vnDay(r.created_at)), 'when'));
        ul.append(li);
      });
      box.append(ul);
    } else box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Không có báo cáo nào.' }));
    if (Number(d.reports_made)) box.append(Object.assign(document.createElement('p'), { className: 'said', textContent: 'Người này đã báo cáo ' + fmt(d.reports_made) + ' lần.' }));

    if (d.actions.length) {
      box.append(Object.assign(document.createElement('h3'), { textContent: 'Đã làm trên trang này' }));
      const ul = document.createElement('ul');
      ul.className = 'hist';
      d.actions.forEach((x) => {
        const li = document.createElement('li');
        li.append(span(actionLine(x)), span(vnStamp(x.at), 'when'));
        ul.append(li);
      });
      box.append(ul);
    }
    drawAccountActions(mine, d);
  }

  function drawAccountActions(mine, d) {
    const box = $('acc-actions');
    box.replaceChildren();
    const p = d.plus;
    const running = !!(p && p.running);
    const button = (text, cls, run) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = text;
      b.addEventListener('click', async () => {
        accError('');
        box.querySelectorAll('button, select').forEach((x) => { x.disabled = true; });
        try { await run(); } finally { box.querySelectorAll('button, select').forEach((x) => { x.disabled = false; }); }
      });
      return b;
    };
    if (isStore(p) && running) {
      box.append(span('Đang trả tiền Plus qua ' + STORES[p.source] + ': không tặng hay dừng ở đây.', 'said'));
    } else if (!(running && !p.until)) {
      const pick = div('plus-pick');
      const select = document.createElement('select');
      select.setAttribute('aria-label', 'Tặng Plus trong bao lâu');
      [['7', '7 ngày'], ['30', '30 ngày'], ['90', '3 tháng'], ['365', '1 năm'], ['', 'Không thời hạn']].forEach(([v, t]) => {
        select.append(Object.assign(document.createElement('option'), { value: v, textContent: t }));
      });
      select.value = '30';
      pick.append(select, button(running ? 'Tặng thêm Plus' : 'Tặng Plus', 'primary', () => givePlus(mine, d, select.value ? Number(select.value) : null)));
      box.append(pick);
    }
    if (running && !isStore(p)) box.append(button('Dừng Plus', 'danger', () => stopPlus(mine, d)));
    const off = !!d.suspended_until;
    box.append(button(off ? 'Mở khoá tài khoản' : 'Khoá tài khoản', off ? '' : 'danger', async () => {
      if (await setSuspended({ id: d.id, username: d.username }, !off, null, accError, 'acc-done')) await afterAccountChange(mine);
    }));
  }

  async function givePlus(mine, d, days) {
    const name = d.username;
    const p = d.plus;
    const base = p && p.running && p.until ? new Date(p.until) : new Date();
    const until = days ? new Date(base.getTime() + days * 864e5) : null;
    const length = days ? (days === 365 ? '1 năm' : days === 90 ? '3 tháng' : days + ' ngày') : 'không thời hạn';
    const ask = 'Tặng Plus ' + length + ' cho ' + name + '?\n\n'
      + (until ? (p && p.running ? 'Cộng vào gói đang chạy: đến ' : 'Tính từ hôm nay: đến ') + dayLabel(vnDay(until.toISOString())) + '.' : 'Không có ngày hết hạn, đến khi bấm "Dừng Plus".')
      + ' Không ai được báo.';
    if (!confirm(ask)) return;
    await plusCall(mine, { userId: d.id, action: 'grant', days }, (body) => 'Đã tặng Plus cho ' + name + (body.until ? ', đến ' + dayLabel(vnDay(body.until)) : ', không thời hạn') + '.');
  }

  async function stopPlus(mine, d) {
    if (!confirm('Dừng Plus của ' + d.username + ' ngay?\n\nHọ mất các tính năng Plus từ lần mở app tới. Không ai được báo; tặng lại được bất cứ lúc nào.')) return;
    await plusCall(mine, { userId: d.id, action: 'stop' }, () => 'Đã dừng Plus của ' + d.username + '.');
  }

  async function plusCall(mine, payload, words) {
    try {
      const res = await signedCall('/accounts/plus', { method: 'POST', body: JSON.stringify(payload) });
      if (!res) { closeSheets(); return; }
      if (!res.ok) {
        accError(message(res.body));
        if (res.status === 409) await afterAccountChange(mine);
        return;
      }
      done('acc-done', words(res.body));
      await afterAccountChange(mine);
    } catch {
      accError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    }
  }

  // After a change: the numbers again, and this account as it is now.
  async function afterAccountChange(mine) {
    await load();
    if (accountOpen !== mine || !$('account-sheet').open || !data) return;
    const row = data.view.find((x) => x.id === mine.id) || mine.row;
    const error = $('acc-error').hidden ? '' : $('acc-error').textContent;
    await openAccount(row);
    if (error) accError(error);
  }

  $('acc-close').addEventListener('click', () => $('account-sheet').close());
  $('account-sheet').addEventListener('click', (e) => { if (e.target === $('account-sheet')) $('account-sheet').close(); });
  $('account-sheet').addEventListener('close', () => { accountOpen = null; $('acc-content').replaceChildren(); $('acc-actions').replaceChildren(); });


  load();
})();
