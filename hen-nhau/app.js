/*
 * Hẹn nhau — plans for the two of us. Used to be a sheet inside Hai nửa.
 * Data: the Hai nửa backend (AUTH_API_URL), actions state / createPlan / respondPlan / cancelPlan.
 */
(function () {
  'use strict';
  const A = window.Auth;
  const Hen = window.Hen;
  const CALL = ((window.SHARED_CONFIG || {}).NHO || {}).CALL_NAMES || {};
  const POLL_SECONDS = 45;

  const $ = s => document.querySelector(s);
  const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const errText = r => (r.error === 'network' ? 'Không kết nối được. Kiểm tra mạng rồi thử lại.' : r.message || 'Có lỗi xảy ra. Thử lại sau chút nữa.');

  function fmt(d, tz, opts) {
    try { return new Intl.DateTimeFormat('vi-VN', Object.assign({ timeZone: tz }, opts)).format(d); }
    catch (e) { return new Intl.DateTimeFormat('vi-VN', opts).format(d); }
  }
  const timeIn = (d, tz) => fmt(d, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dateIn = (d, tz) => fmt(d, tz, { weekday: 'long', day: 'numeric', month: 'long' });

  let state = null;
  let busy = 0;
  let version = 0;   // goes up with every change, so a slow refresh can't bring old data back

  const me = () => state.people.find(p => p.isMe) || state.people[0];
  const other = () => state.people.find(p => !p.isMe) || { name: 'người ấy', side: '', timezone: 'UTC' };
  const you = () => me().pronoun || (me().side === 'left' ? 'anh' : 'em');
  const them = () => CALL[other().side] || other().name;

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  /* ───────── Drawing ───────── */
  function statusText(p) {
    if (p.status === 'accepted') return p.mine ? `${cap(them())} đồng ý rồi` : `${cap(you())} đã đồng ý`;
    if (p.status === 'declined') return p.mine ? `${cap(them())} bận mất rồi` : `${cap(you())} đã từ chối`;
    if (Hen.isPast(p)) return 'Chưa kịp trả lời';
    return p.mine ? `Đang chờ ${them()} trả lời` : `${cap(them())} rủ ${you()}`;
  }

  function planHTML(p) {
    const start = new Date(p.startISO);
    const mine = me().timezone, theirs = other().timezone;
    const past = Hen.isPast(p);
    const sameClock = timeIn(start, mine) === timeIn(start, theirs) && dateIn(start, mine) === dateIn(start, theirs);
    const actions = Hen.needsMe(p)
      ? `<button type="button" class="btn btn-ghost" data-plan="${esc(p.id)}" data-answer="declined">Từ chối</button>
         <button type="button" class="btn" data-plan="${esc(p.id)}" data-answer="accepted">Đồng ý</button>`
      : p.mine && !past ? `<button type="button" class="link" data-cancel="${esc(p.id)}">Huỷ hẹn</button>` : '';
    return `
      <li class="plan" data-status="${esc(p.status)}" data-by="${esc(p.createdBySide)}">
        <p class="plan-status">${esc(statusText(p))}</p>
        <h3 class="plan-title">${esc(p.title)}</h3>
        <p class="plan-when">${timeIn(start, mine)}, ${dateIn(start, mine)}${sameClock ? '' : ` (giờ của ${esc(you())})`}</p>
        ${sameClock ? '' : `<p class="plan-sub">${timeIn(start, theirs)}, ${dateIn(start, theirs)} ở chỗ ${esc(them())}</p>`}
        ${p.place ? `<p class="plan-sub">${esc(p.place)}</p>` : ''}
        ${p.note ? `<p class="plan-note">${esc(p.note)}</p>` : ''}
        ${actions ? `<div class="plan-actions">${actions}</div>` : ''}
      </li>`;
  }

  function render(s) {
    state = s;
    Hen.markSeen(s.plans);   // opening this page clears the red dot on the home page
    $('#btn-new').disabled = false;
    $('#plan-when-label').textContent = `Khi nào (giờ của ${you()})`;
    const plans = s.plans || [];
    const past = plans.filter(Hen.isPast).reverse();
    const ahead = plans.filter(p => !Hen.isPast(p));
    const group = (title, list, cls) => (list.length
      ? `<section class="group ${cls || ''}"><h2>${esc(title)}</h2><ul>${list.map(planHTML).join('')}</ul></section>` : '');
    $('#plans').innerHTML = plans.length
      ? group(`Chờ ${you()} trả lời`, ahead.filter(Hen.needsMe))
        + group('Sắp tới', ahead.filter(p => !Hen.needsMe(p)))
        + group('Đã qua', past, 'is-past')
      : '<p class="empty"><b>Chưa có hẹn nào</b>Rủ nhau một việc nhỏ nhé.</p>';
  }

  /* ───────── Talking to the backend ───────── */
  async function refresh() {
    if (busy || document.hidden || !state) return;
    const v = version;
    const r = await A.call('state');
    if (r.ok && v === version) render(r.state);
    else if (r.error === 'auth') A.expired();
  }

  async function change(action, payload) {
    busy++;
    version++;
    const r = await A.call(action, payload);
    busy--;
    if (r.ok) render(r.state);
    else if (r.error === 'auth') A.expired();
    return r;
  }

  async function load() {
    const r = await A.call('state');
    if (r.ok) { render(r.state); return; }
    if (r.error === 'auth') { A.expired(); return; }
    $('#plans').innerHTML = `<p class="empty">${esc(errText(r))}<br><button class="link" id="btn-retry" type="button">Thử lại</button></p>`;
    $('#btn-retry').addEventListener('click', () => { $('#plans').innerHTML = '<p class="empty">Đang mở những buổi hẹn…</p>'; load(); });
  }

  /* ───────── New plan ───────── */
  function updateHint() {
    const d = new Date($('#plan-when').value);
    const o = other();
    $('#plan-when-other').textContent = isNaN(d) || o.timezone === me().timezone ? ''
      : `Lúc đó là ${timeIn(d, o.timezone)}, ${dateIn(d, o.timezone)} ở chỗ ${them()}.`;
  }

  function openForm() {
    $('#plan-when').min = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    $('#plan-error').textContent = '';
    updateHint();
    $('#dlg-new').showModal();
  }

  async function submit(e) {
    e.preventDefault();
    const title = $('#plan-title').value.trim();
    const when = new Date($('#plan-when').value);
    const err = $('#plan-error');
    if (!title) { err.textContent = 'Đặt tên cho buổi hẹn nhé.'; return; }
    if (isNaN(when)) { err.textContent = 'Chọn ngày và giờ.'; return; }
    err.textContent = '';
    const btn = $('#form-plan button[type=submit]');
    btn.disabled = true;
    const r = await change('createPlan', {
      title, startISO: when.toISOString(), durationMin: Number($('#plan-duration').value),
      place: $('#plan-place').value.trim(), note: $('#plan-note').value.trim(),
    });
    btn.disabled = false;
    if (!r.ok) { err.textContent = errText(r); return; }
    $('#form-plan').reset();
    $('#dlg-new').close();
    toast(`Đã gửi lời rủ. ${cap(them())} sẽ thấy ở đây.`);
  }

  /* ───────── Events ───────── */
  $('#btn-new').addEventListener('click', openForm);
  $('#btn-close').addEventListener('click', () => $('#dlg-new').close());
  $('#dlg-new').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#form-plan').addEventListener('submit', submit);
  $('#plan-when').addEventListener('input', updateHint);

  $('#plans').addEventListener('click', async e => {
    const b = e.target.closest('[data-answer], [data-cancel]');
    if (!b) return;
    const cancel = b.dataset.cancel;
    if (cancel && !confirm('Huỷ buổi hẹn này cho cả hai?')) return;
    const buttons = b.closest('.plan').querySelectorAll('button');
    buttons.forEach(x => { x.disabled = true; });
    const r = cancel ? await change('cancelPlan', { id: cancel })
      : await change('respondPlan', { id: b.dataset.plan, response: b.dataset.answer });
    if (!r.ok) { buttons.forEach(x => { x.disabled = false; }); toast(errText(r)); return; }
    toast(cancel ? 'Đã huỷ hẹn.' : b.dataset.answer === 'accepted' ? 'Đã đồng ý. Hẹn rồi nhé!' : 'Đã từ chối.');
  });

  document.addEventListener('visibilitychange', refresh);

  (async () => {
    if (A.DEMO) { $('#preview-banner').hidden = false; document.body.classList.add('is-preview'); }
    await A.require();
    load();
    setInterval(refresh, POLL_SECONDS * 1000);
  })();
})();
