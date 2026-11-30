/*
 * Thì thầm — voice notes between the two of you.
 *
 * A chat-like thread (old at the top, new at the bottom) with a recorder docked at the bottom:
 * tap the mic → talk (up to 3 minutes, it stops by itself) → listen back → send.
 * Each voice note has a waveform you can tap or drag to jump, a 1x / 1.5x / 2x speed chip,
 * and an "Đã nghe" receipt for the sender once the other person has played it.
 * Audio files stay private in Drive and come through the backend only for the two of you.
 * After a send, the Nhớ backend pushes a notification to the other phone (never during their sleep).
 */
(function () {
  'use strict';

  const A = window.Auth;
  const C = window.TT_CONFIG;
  const S = window.SHARED_CONFIG || {};
  const $ = s => document.querySelector(s);
  const $$ = (s, root) => Array.from((root || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

  const MOCK = A.DEMO;
  const NO_BACKEND = !MOCK && !C.API_URL;
  const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; } })();

  const me = { side: A.ls.get('side') || 'right' };
  const other = () => (me.side === 'left' ? 'right' : 'left');
  const nameOf = side => C.NAMES[side] || '';
  const selfOf = side => C.SELF[side] || 'mình';

  const state = {
    notes: [],          // { id, author, createdAt, durationMs, mime, peaks, listenedAt }
    sig: '',            // what the thread was last drawn from, to skip needless redraws
    loaded: false,
    listening: {},      // ids whose "Đã nghe" is being saved
  };

  /* ───────── Small helpers ───────── */
  const fmt = sec => {
    sec = Math.max(0, Math.round(sec || 0));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  };
  const timeText = iso => new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  const dayKey = iso => { const d = new Date(iso); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
  function dayLabel(iso) {
    const d = new Date(iso);
    const today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (dayKey(d.toISOString()) === dayKey(today.toISOString())) return 'Hôm nay';
    if (dayKey(d.toISOString()) === dayKey(y.toISOString())) return 'Hôm qua';
    const opts = { weekday: 'long', day: 'numeric', month: 'long' };
    if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
    return cap(new Intl.DateTimeFormat('vi-VN', opts).format(d));
  }
  /** "14:02" today, "27/11" another day (the full moment is in the tooltip). */
  function whenText(iso) {
    const d = new Date(iso);
    if (dayKey(iso) === dayKey(new Date().toISOString())) return timeText(iso);
    return d.getDate() + '/' + (d.getMonth() + 1);
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3400);
  }

  /* ───────── Icons ───────── */
  const svg = (d, size, extra) => `<svg width="${size || 16}" height="${size || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra || ''}>${d}</svg>`;
  const I = {
    play: '<svg class="i-play" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
    pause: '<svg class="i-pause" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>',
    checks: svg('<path d="M2 13l4 4 8-9M10 16l1 1 8-9"/>', 15),
    more: svg('<circle cx="12" cy="5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="19" r="1.4" fill="currentColor"/>', 18),
  };

  /* ───────── Backends ───────── */
  async function api(action, payload) {
    if (MOCK) return window.TTMock.handle(Object.assign({ action }, payload || {}), me.side);
    try {
      const res = await fetch(C.API_URL, {
        method: 'POST',   // no Content-Type header, so Apps Script needs no CORS preflight
        body: JSON.stringify(Object.assign({ action, tz: TZ }, A.credentials(), payload || {})),
        redirect: 'follow',
      });
      if (!res.ok) return { ok: false, error: 'network' };
      const r = await res.json();
      if (r && r.error === 'auth') { A.expired(); return new Promise(() => {}); }
      return r;
    } catch (e) {
      return { ok: false, error: 'network' };
    }
  }
  const errText = r => r.message || (r.error === 'network' ? 'Không kết nối được. Kiểm tra mạng rồi thử lại nhé.' : 'Có lỗi xảy ra. Thử lại sau chút nữa nhé.');

  /** Ask the Nhớ backend (which holds the phones' notification addresses) to tell the other person. */
  async function notifyOther(note) {
    if (MOCK) { toast(`Đã gửi. ${cap(selfOf(other()))} sẽ nhận được thông báo.`); return; }
    const url = S.NHO && S.NHO.API_URL;
    if (!url) return;
    // Before launch (early access), test notes stay quiet: the other phone gets no notification.
    if (A.opensIn(A.thing('thi-tham/'))) { toast('Đã gửi. Thì thầm chưa ra mắt nên chưa báo cho ' + selfOf(other()) + '.'); return; }
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ action: 'ttNotify', tz: TZ, id: note.id, durationMs: note.durationMs }, A.credentials())),
        redirect: 'follow',
      });
      const r = await res.json();
      if (r && r.ok && r.silenced) toast(`${cap(selfOf(other()))} đang ngủ, dậy sẽ thấy lời thì thầm này nhé.`);
    } catch (e) { /* the voice note is saved; the notification is a bonus */ }
  }

  /* Audio never changes once sent, so each device keeps it after the first download. */
  const cache = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('thi-tham', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('audio');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = (mode, fn) => open().then(db => new Promise((res, rej) => {
      const t = db.transaction('audio', mode);
      const q = fn(t.objectStore('audio'));
      t.oncomplete = () => res(q && q.result);
      t.onerror = () => rej(t.error);
    }));
    return {
      get: k => MOCK ? Promise.resolve(null) : tx('readonly', s => s.get(k)).catch(() => null),
      put: (k, v) => MOCK ? Promise.resolve() : tx('readwrite', s => s.put(v, k)).catch(() => {}),
      del: k => MOCK ? Promise.resolve() : tx('readwrite', s => s.delete(k)).catch(() => {}),
    };
  })();

  /* ───────── Waveform ───────── */
  const LEVELS = 35;   // a bar is one base-36 character: 0…z
  function barsHtml(peaks) {
    const s = String(peaks || '');
    let out = '';
    for (let i = 0; i < C.BARS; i++) {
      const v = s.length ? parseInt(s.charAt(Math.floor(i * s.length / C.BARS)), 36) || 0 : 4;
      out += `<i style="height:${(14 + v / LEVELS * 86).toFixed(1)}%"></i>`;
    }
    return out;
  }
  /** Loudness samples (one per ~100 ms) → C.BARS characters. */
  function encodePeaks(levels) {
    if (!levels.length) return '1'.repeat(C.BARS);
    const top = Math.max.apply(null, levels) || 1;
    let s = '';
    for (let i = 0; i < C.BARS; i++) {
      const a = Math.floor(i * levels.length / C.BARS);
      const b = Math.max(a + 1, Math.floor((i + 1) * levels.length / C.BARS));
      let m = 0;
      for (let j = a; j < b && j < levels.length; j++) m = Math.max(m, levels[j]);
      s += Math.max(1, Math.min(LEVELS, Math.round(Math.pow(m / top, 0.7) * LEVELS))).toString(36);
    }
    return s;
  }

  /* ───────── Player ───────── */
  const audio = new Audio();
  audio.preload = 'auto';
  const player = {
    id: null,          // note (or 'draft') in the audio element
    urls: {},          // id → object URL
    pos: {},           // id → seconds, remembered while you jump between notes
    loading: null,
    primed: false,
    speed: Number(A.ls.get('tt_speed')) || 1,
    raf: 0,
  };
  if (C.SPEEDS.indexOf(player.speed) < 0) player.speed = 1;

  // iPhones only let a page play sound right after a tap. Playing silence inside the tap
  // "unlocks" this audio element, so the real file can start after its download.
  const SILENCE = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAAAA';
  function prime() {
    if (player.primed) return;
    player.primed = true;
    try { audio.src = SILENCE; const p = audio.play(); if (p) p.catch(() => {}); } catch (e) { /* ignore */ }
  }

  const noteById = id => id === 'draft' ? draftNote() : state.notes.find(n => n.id === id) || null;
  const lengthOf = id => { const n = noteById(id); return n ? n.durationMs / 1000 : 0; };
  const elsFor = id => $$(`.note[data-id="${CSS.escape(id)}"]`);

  async function urlFor(id) {
    if (player.urls[id]) return player.urls[id];
    let blob = await cache.get(id);
    if (!blob) {
      const r = await api('ttAudio', { id });
      if (!r.ok) throw r;
      blob = await (await fetch(r.data)).blob();
      cache.put(id, blob);
    }
    return (player.urls[id] = URL.createObjectURL(blob));
  }

  function setPlaying(id, on) {
    elsFor(id).forEach(el => {
      el.classList.toggle('is-playing', on);
      const b = el.querySelector('[data-play]');
      if (b) b.setAttribute('aria-label', on ? 'Tạm dừng' : 'Phát');
    });
  }
  function setLoading(id, on) { elsFor(id).forEach(el => el.classList.toggle('is-loading', on)); }

  /** Draw the position of one note: the coloured part of its waveform and the time under it. */
  function paint(id) {
    const len = lengthOf(id);
    const cur = id === player.id && audio.src && audio.src !== SILENCE ? audio.currentTime : (player.pos[id] || 0);
    const started = cur > 0.05 || (id === player.id && !audio.paused);
    const p = len ? Math.min(100, cur / len * 100) : 0;
    elsFor(id).forEach(el => {
      el.style.setProperty('--p', p.toFixed(2) + '%');
      el.classList.toggle('is-started', started);
      const d = el.querySelector('.dur');
      if (d) d.textContent = started ? fmt(cur) + ' / ' + fmt(len) : fmt(len);
      const w = el.querySelector('[data-wave]');
      if (w) { w.setAttribute('aria-valuenow', String(Math.round(cur))); w.setAttribute('aria-valuetext', fmt(cur) + ' trên ' + fmt(len)); }
    });
  }
  function loop() {
    cancelAnimationFrame(player.raf);
    if (!player.id || audio.paused) return;
    paint(player.id);
    checkListened(player.id);
    player.raf = requestAnimationFrame(loop);
  }

  async function toggle(id) {
    prime();
    if (player.id === id && audio.src && audio.src !== SILENCE) {
      if (audio.paused) { audio.playbackRate = player.speed; audio.play().catch(playFailed); }
      else audio.pause();
      return;
    }
    stop();
    player.id = id;
    setLoading(id, true);
    let url;
    try {
      url = await urlFor(id);
    } catch (r) {
      setLoading(id, false);
      if (player.id === id) player.id = null;
      toast(errText(r || {}));
      return;
    }
    setLoading(id, false);
    if (player.id !== id) return;   // another note was tapped meanwhile
    audio.src = url;
    audio.playbackRate = player.speed;
    try { audio.preservesPitch = true; } catch (e) { /* older browsers */ }
    const start = player.pos[id] || 0;
    const go = () => {
      if (start && start < lengthOf(id) - 0.3) { try { audio.currentTime = start; } catch (e) { /* ignore */ } }
      audio.playbackRate = player.speed;
      audio.play().catch(playFailed);
    };
    if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
  }
  function playFailed(e) {
    if (e && e.name === 'AbortError') return;
    if (player.id) setPlaying(player.id, false);
    toast('Máy này chưa phát được lời thì thầm này. Thử chạm lại nhé.');
  }

  /** Stop whatever plays (keeping its position). */
  function stop() {
    if (player.id) {
      if (audio.src && audio.src !== SILENCE) player.pos[player.id] = audio.currentTime;
      setPlaying(player.id, false);
      setLoading(player.id, false);
      paint(player.id);
    }
    audio.pause();
    player.id = null;
  }

  audio.addEventListener('play', () => { if (player.id) { setPlaying(player.id, true); loop(); } });
  audio.addEventListener('pause', () => { if (player.id) { setPlaying(player.id, false); player.pos[player.id] = audio.currentTime; paint(player.id); } });
  audio.addEventListener('ended', () => {
    const id = player.id;
    if (!id || audio.src === SILENCE) return;
    checkListened(id, true);
    player.pos[id] = 0;
    setPlaying(id, false);
    paint(id);
    player.id = null;
    // Several new ones from the other person in a row: play the next straight away.
    const i = state.notes.findIndex(n => n.id === id);
    const n = state.notes[i];
    if (n && n.author !== me.side) {
      const next = state.notes.slice(i + 1).find(x => x.author !== me.side && !x.listenedAt);
      if (next) setTimeout(() => toggle(next.id), 350);
    }
  });

  /** Jump to a fraction (0…1) of a note. Plays on if it was playing; otherwise just moves the mark. */
  function seek(id, frac) {
    const len = lengthOf(id);
    const t = Math.max(0, Math.min(len, frac * len));
    if (player.id === id && audio.src && audio.src !== SILENCE) {
      try { audio.currentTime = Math.min(t, (isFinite(audio.duration) ? audio.duration : len) - 0.05); } catch (e) { /* ignore */ }
    }
    player.pos[id] = t;
    paint(id);
  }

  function cycleSpeed() {
    const i = C.SPEEDS.indexOf(player.speed);
    player.speed = C.SPEEDS[(i + 1) % C.SPEEDS.length];
    A.ls.set('tt_speed', String(player.speed));
    audio.playbackRate = player.speed;
    $$('[data-speed]').forEach(b => { b.textContent = speedText(); });
  }
  const speedText = () => String(player.speed).replace('.', ',') + 'x';

  /* ───────── "Đã nghe" ───────── */
  function checkListened(id, ended) {
    const n = state.notes.find(x => x.id === id);
    if (!n || n.author === me.side || n.listenedAt || state.listening[id]) return;
    const len = n.durationMs / 1000;
    if (!ended && audio.currentTime < Math.min(2, len * 0.5)) return;
    state.listening[id] = true;
    n.listenedAt = new Date().toISOString();
    refreshRow(n);
    updateUnheard();
    api('ttListened', { id }).then(r => {
      delete state.listening[id];
      if (r.ok && r.listenedAt) n.listenedAt = r.listenedAt;
    });
  }

  /* ───────── Thread ───────── */
  function noteHtml(n, opts) {
    const mine = n.author === me.side;
    const isDraft = n.id === 'draft';
    const len = n.durationMs / 1000;
    const isNew = !isDraft && !mine && !n.listenedAt;
    let meta;
    if (isDraft) {
      meta = `<span class="dur">${fmt(len)}</span><span>· Nghe lại trước khi gửi</span>`;
    } else {
      const status = !mine ? (isNew ? '<span class="gap"></span><span>Mới</span>' : '<span class="gap"></span>')
        : `<span class="gap"></span>${n.listenedAt
          ? `<span class="heard" title="${esc(cap(selfOf(other())))} nghe lúc ${esc(timeText(n.listenedAt))}, ${esc(dayLabel(n.listenedAt).toLowerCase())}">${I.checks}Đã nghe ${esc(whenText(n.listenedAt))}</span>`
          : '<span>Đã gửi</span>'}<button class="more" type="button" data-more aria-label="Thu hồi lời thì thầm này">${I.more}</button>`;
      meta = `<span class="dur">${fmt(len)}</span><span>· ${esc(timeText(n.createdAt))}</span>${status}`;
    }
    return `
      <div class="note side-${esc(n.author)}${isNew ? ' is-new' : ''}${opts && opts.extra ? ' ' + opts.extra : ''}" data-id="${esc(n.id)}">
        <button class="play" type="button" data-play aria-label="Phát">${I.play}${I.pause}<span class="spin"></span></button>
        <div class="wave" data-wave role="slider" tabindex="0" aria-label="Vị trí trong lời thì thầm"
             aria-valuemin="0" aria-valuemax="${Math.round(len)}" aria-valuenow="0">
          <div class="bars bars-base">${barsHtml(n.peaks)}</div>
          <div class="bars bars-fill">${barsHtml(n.peaks)}</div>
          <span class="knob"></span>
        </div>
        <button class="speed" type="button" data-speed aria-label="Tốc độ phát">${speedText()}</button>
        <div class="meta">${meta}</div>
      </div>`;
  }

  function render(scroll) {
    const box = $('#thread');
    const nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 140;
    if (!state.notes.length) {
      box.innerHTML = `<p class="empty"><b>Chưa có lời thì thầm nào</b>Chạm micro bên dưới, nói gì đó cho ${esc(selfOf(other()))} nghe nhé.</p>`;
      updateUnheard();
      return;
    }
    let html = '', lastDay = '', lastAuthor = '';
    state.notes.forEach(n => {
      const d = dayKey(n.createdAt);
      if (d !== lastDay) { html += `<p class="day">${esc(dayLabel(n.createdAt))}</p>`; lastDay = d; lastAuthor = ''; }
      html += `<div class="row${n.author === me.side ? ' mine' : ''}${n.author === lastAuthor ? ' same' : ''}" data-row="${esc(n.id)}">${noteHtml(n)}</div>`;
      lastAuthor = n.author;
    });
    box.innerHTML = html;
    state.notes.forEach(n => paint(n.id));
    if (player.id && player.id !== 'draft') { setPlaying(player.id, !audio.paused); if (player.loading) setLoading(player.id, true); }
    updateUnheard();
    if (scroll === 'bottom' || (scroll === 'auto' && nearBottom)) window.scrollTo({ top: document.documentElement.scrollHeight, behavior: scroll === 'bottom' && state.loaded ? 'smooth' : 'auto' });
  }

  function refreshRow(n) {
    const row = $(`[data-row="${CSS.escape(n.id)}"]`);
    if (!row) return;
    row.innerHTML = noteHtml(n);
    paint(n.id);
    if (player.id === n.id) setPlaying(n.id, !audio.paused);
  }

  function updateUnheard() {
    const n = state.notes.filter(x => x.author !== me.side && !x.listenedAt).length;
    const el = $('#unheard');
    el.hidden = !n;
    el.textContent = n === 1 ? '1 lời mới' : n + ' lời mới';
  }

  const signature = list => list.map(n => n.id + ':' + (n.listenedAt || '')).join('|');

  async function load() {
    const r = await api('ttList');
    $('#loading') && $('#loading').remove();
    if (!r.ok) { $('#thread').innerHTML = `<p class="empty">${esc(errText(r))}</p>`; return; }
    state.notes = r.notes || [];
    state.sig = signature(state.notes);
    render('bottom');
    state.loaded = true;
  }

  async function poll() {
    if (document.hidden || !state.loaded) return;
    const r = await api('ttList');
    if (!r.ok) return;
    const list = r.notes || [];
    const sig = signature(list);
    if (sig === state.sig) return;
    const known = new Set(state.notes.map(n => n.id));
    const fresh = list.filter(n => !known.has(n.id) && n.author !== me.side);
    // Keep "Đã nghe" that was just saved here but may not be on the server yet.
    list.forEach(n => { const old = state.notes.find(x => x.id === n.id); if (old && old.listenedAt && !n.listenedAt) n.listenedAt = old.listenedAt; });
    if (player.id && player.id !== 'draft' && !list.some(n => n.id === player.id)) stop();
    state.notes = list;
    state.sig = sig;
    render('auto');
    if (fresh.length) toast(`${nameOf(other())} vừa gửi ${fresh.length > 1 ? fresh.length + ' lời' : 'một lời'} thì thầm 🎙️`);
  }

  /* ───────── Recorder ───────── */
  const rec = {
    mode: 'idle', stream: null, mr: null, chunks: [], mime: '',
    actx: null, an: null, buf: null,
    t0: 0, levels: [], bucket: 0, bucketStart: 0, raf: 0, guard: 0,
    blob: null, durationMs: 0, peaks: '', fake: false,
  };
  const draftNote = () => rec.blob ? { id: 'draft', author: me.side, durationMs: rec.durationMs, peaks: rec.peaks, createdAt: new Date().toISOString() } : null;

  function setMode(mode) {
    rec.mode = mode;
    $('#dock').dataset.mode = mode;
    $('#dock').classList.remove('is-warn');
    document.documentElement.style.setProperty('--dock-h', ($('#dock').offsetHeight || 132) + 'px');
  }

  /** The best format this browser can record that every phone can play back (MP4/AAC first). */
  function pickMime() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    return ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
      .find(t => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } }) || '';
  }

  async function startRec() {
    if (rec.mode !== 'idle') return;
    stop();
    prime();
    const canRecord = navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder;
    if (!canRecord) {
      if (MOCK) return startFake();
      toast('Trình duyệt này chưa ghi âm được. Mở Our Story bằng Safari hoặc Chrome bản mới nhé.');
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    try { rec.actx = AC ? new AC() : null; } catch (e) { rec.actx = null; }   // made inside the tap, for iPhones
    $('#btn-mic').disabled = true;
    try {
      rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      $('#btn-mic').disabled = false;
      closeAudioContext();
      if (MOCK) return startFake();
      toast(e && e.name === 'NotAllowedError'
        ? 'Our Story chưa được dùng micro. Vào cài đặt của trình duyệt, cho phép micro rồi thử lại nhé.'
        : 'Không mở được micro. Thử lại nhé.');
      return;
    }
    $('#btn-mic').disabled = false;

    rec.mime = pickMime();
    try {
      rec.mr = new MediaRecorder(rec.stream, Object.assign({ audioBitsPerSecond: C.BITRATE }, rec.mime ? { mimeType: rec.mime } : {}));
    } catch (e) {
      rec.mr = new MediaRecorder(rec.stream);
    }
    rec.chunks = [];
    rec.mr.ondataavailable = e => { if (e.data && e.data.size) rec.chunks.push(e.data); };

    if (rec.actx) {
      try {
        if (rec.actx.state === 'suspended') rec.actx.resume();
        const src = rec.actx.createMediaStreamSource(rec.stream);
        rec.an = rec.actx.createAnalyser();
        rec.an.fftSize = 1024;
        rec.buf = new Uint8Array(rec.an.fftSize);
        src.connect(rec.an);
      } catch (e) { rec.an = null; }
    }
    rec.fake = false;
    rec.mr.start(1000);
    beginTiming();
  }

  /* Preview mode on a computer without a microphone: pretend to record, with a made-up voice. */
  function startFake() {
    rec.fake = true;
    rec.mime = 'audio/wav';
    toast('Xem thử: không có micro, nên đây là giọng giả lập.');
    beginTiming();
  }

  function beginTiming() {
    rec.levels = [];
    rec.bucket = 0;
    rec.t0 = rec.bucketStart = performance.now();
    $('#rec-time').textContent = '0:00';
    $('#rec-max').textContent = '/ ' + fmt(C.MAX_SECONDS);
    $('#rec-level').innerHTML = '';
    setMode('rec');
    tick();
    clearInterval(rec.guard);
    rec.guard = setInterval(() => { if (elapsed() >= C.MAX_SECONDS * 1000) stopRec(true); }, 250);   // also when animation frames pause
  }
  const elapsed = () => performance.now() - rec.t0;

  function level() {
    if (rec.fake) { const t = elapsed() / 1000; return Math.max(0, 0.35 + 0.3 * Math.sin(t * 5.3) * Math.sin(t * 1.7) + 0.2 * Math.sin(t * 13)); }
    if (!rec.an) return 0.2 + Math.random() * 0.2;
    rec.an.getByteTimeDomainData(rec.buf);
    let sum = 0;
    for (let i = 0; i < rec.buf.length; i++) { const v = (rec.buf[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / rec.buf.length);
  }

  function tick() {
    if (rec.mode !== 'rec') return;
    const now = performance.now();
    rec.bucket = Math.max(rec.bucket, level());
    if (now - rec.bucketStart >= 100) {
      rec.levels.push(rec.bucket);
      rec.bucket = 0;
      rec.bucketStart = now;
      drawLevel();
    }
    const sec = elapsed() / 1000;
    $('#rec-time').textContent = fmt(Math.floor(sec));
    $('#dock').classList.toggle('is-warn', sec >= C.WARN_SECONDS);
    if (sec >= C.MAX_SECONDS) { stopRec(true); return; }
    rec.raf = requestAnimationFrame(tick);
  }

  function drawLevel() {
    const box = $('#rec-level');
    const n = Math.max(10, Math.floor(box.clientWidth / 6));
    const recent = rec.levels.slice(-n);
    const top = Math.max(0.08, Math.max.apply(null, rec.levels.slice(-300)));
    box.innerHTML = recent.map(v => `<i style="height:${(8 + Math.min(1, Math.pow(v / top, 0.7)) * 92).toFixed(0)}%"></i>`).join('');
  }

  function closeAudioContext() {
    try { if (rec.actx) rec.actx.close(); } catch (e) { /* ignore */ }
    rec.actx = null; rec.an = null;
  }

  function stopRec(keep) {
    if (rec.mode !== 'rec') return;
    cancelAnimationFrame(rec.raf);
    clearInterval(rec.guard);
    const durationMs = Math.min(C.MAX_SECONDS * 1000, Math.round(elapsed()));
    const levels = rec.levels.slice();
    const done = blob => {
      if (rec.stream) rec.stream.getTracks().forEach(t => t.stop());
      rec.stream = null;
      closeAudioContext();
      if (!keep) { setMode('idle'); return; }
      if (!blob || durationMs < C.MIN_SECONDS * 1000) { setMode('idle'); toast('Ngắn quá, giữ lâu hơn một chút nhé.'); return; }
      rec.blob = blob;
      rec.durationMs = durationMs;
      rec.peaks = encodePeaks(levels);
      showDraft();
    };
    if (rec.fake) { done(keep ? window.TTMock.fakeVoice(durationMs / 1000) : null); return; }
    rec.mr.onstop = () => {
      const type = (rec.mr.mimeType || rec.mime || 'audio/webm');
      done(rec.chunks.length ? new Blob(rec.chunks, { type }) : null);
    };
    try { rec.mr.stop(); } catch (e) { done(null); }
  }

  function showDraft() {
    if (player.urls.draft) URL.revokeObjectURL(player.urls.draft);
    player.urls.draft = URL.createObjectURL(rec.blob);
    player.pos.draft = 0;
    $('#draft').outerHTML = noteHtml(draftNote(), { extra: 'draft' }).replace('class="note ', 'id="draft" class="note ');
    paint('draft');
    $('#send-error').textContent = '';
    setMode('review');
  }

  function clearDraft() {
    if (player.id === 'draft') stop();
    if (player.urls.draft) URL.revokeObjectURL(player.urls.draft);
    delete player.urls.draft;
    delete player.pos.draft;
    rec.blob = null;
  }

  const blobToB64 = blob => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });

  async function send() {
    if (rec.mode !== 'review' || !rec.blob) return;
    if (player.id === 'draft') stop();
    setMode('sending');
    $('#btn-send').disabled = true;
    $('#btn-redo').disabled = true;
    $('#send-error').textContent = '';
    let r;
    try {
      const audioB64 = await blobToB64(rec.blob);
      r = await api('ttSend', {
        audio: audioB64,
        mime: (rec.blob.type || rec.mime || 'audio/webm').split(';')[0],
        durationMs: rec.durationMs,
        peaks: rec.peaks,
      });
    } catch (e) {
      r = { ok: false, error: 'network' };
    }
    $('#btn-send').disabled = false;
    $('#btn-redo').disabled = false;
    if (!r.ok) { setMode('review'); $('#send-error').textContent = errText(r); return; }
    // The file just sent plays from this device without downloading it again.
    cache.put(r.note.id, rec.blob);
    player.urls[r.note.id] = player.urls.draft;
    delete player.urls.draft;
    delete player.pos.draft;
    rec.blob = null;
    state.notes.push(r.note);
    state.sig = signature(state.notes);
    setMode('idle');
    render('bottom');
    notifyOther(r.note);
  }

  /* ───────── Delete (own notes) ───────── */
  function confirmDelete() {
    const dlg = $('#dlg-confirm');
    return new Promise(res => {
      const done = e => {
        const b = e.target.closest('[data-answer]');
        if (!b) { if (e.target === dlg) { dlg.removeEventListener('click', done); dlg.close(); res(false); } return; }
        dlg.removeEventListener('click', done);
        dlg.close();
        res(b.dataset.answer === 'yes');
      };
      dlg.addEventListener('click', done);
      dlg.addEventListener('cancel', () => { dlg.removeEventListener('click', done); res(false); }, { once: true });
      dlg.showModal();
    });
  }

  async function remove(id) {
    const n = state.notes.find(x => x.id === id);
    if (!n || n.author !== me.side) return;
    $('#confirm-text').textContent = n.listenedAt
      ? `${cap(selfOf(other()))} đã nghe rồi. Thu hồi thì cả hai sẽ không nghe lại được nữa.`
      : `${cap(selfOf(other()))} chưa nghe. Thu hồi thì cả hai sẽ không nghe lại được nữa.`;
    if (!(await confirmDelete())) return;
    const r = await api('ttDelete', { id });
    if (!r.ok) { toast(errText(r)); return; }
    if (player.id === id) stop();
    if (player.urls[id]) { URL.revokeObjectURL(player.urls[id]); delete player.urls[id]; }
    cache.del(id);
    state.notes = state.notes.filter(x => x.id !== id);
    state.sig = signature(state.notes);
    render();
    toast('Đã thu hồi.');
  }

  /* ───────── Wiring ───────── */
  function wire() {
    $('#sub').textContent = `Giọng nói gửi cho ${selfOf(other())}`;
    $('#btn-mic').addEventListener('click', startRec);
    $('#btn-rec-stop').addEventListener('click', () => stopRec(true));
    $('#btn-rec-cancel').addEventListener('click', () => stopRec(false));
    $('#btn-redo').addEventListener('click', () => { clearDraft(); setMode('idle'); startRec(); });
    $('#btn-send').addEventListener('click', send);

    document.addEventListener('click', e => {
      const note = e.target.closest('.note[data-id]');
      if (!note) return;
      const id = note.dataset.id;
      if (e.target.closest('[data-play]')) toggle(id);
      else if (e.target.closest('[data-speed]')) cycleSpeed();
      else if (e.target.closest('[data-more]')) remove(id);
    });

    // Tap or drag on a waveform to jump.
    let dragging = null;
    const fracAt = (wave, x) => { const r = wave.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)); };
    document.addEventListener('pointerdown', e => {
      const wave = e.target.closest('[data-wave]');
      if (!wave) return;
      const id = wave.closest('.note').dataset.id;
      dragging = { wave, id };
      try { wave.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      seek(id, fracAt(wave, e.clientX));
    });
    document.addEventListener('pointermove', e => { if (dragging) seek(dragging.id, fracAt(dragging.wave, e.clientX)); });
    const endDrag = () => { dragging = null; };
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);
    document.addEventListener('keydown', e => {
      const wave = e.target.closest && e.target.closest('[data-wave]');
      if (!wave) return;
      const id = wave.closest('.note').dataset.id;
      const len = lengthOf(id) || 1;
      const cur = id === player.id && audio.src !== SILENCE ? audio.currentTime : (player.pos[id] || 0);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        seek(id, (cur + (e.key === 'ArrowRight' ? 5 : -5)) / len);
      } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(id); }
    });

    window.addEventListener('beforeunload', e => {
      if (rec.mode === 'rec' || rec.mode === 'review' || rec.mode === 'sending') { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('resize', () => setMode(rec.mode));
    // A notification just arrived on this phone (sw.js tells open pages): check for new voice notes now.
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'nho') poll(); });
  }

  async function boot() {
    if (MOCK) { $('#preview-banner').hidden = false; document.body.classList.add('is-preview'); }
    await A.require();
    // Luân can look around in preview mode (?demo) before any launch date.
    if (!(MOCK && A.ls.get('side') === 'left')) await A.waitForRelease('thi-tham/');
    me.side = A.ls.get('side') || me.side;
    wire();
    setMode('idle');
    if (NO_BACKEND) {
      $('#thread').innerHTML = '<p class="empty"><b>Sắp xong rồi</b>Thì thầm đang được nối với máy chủ. Đợi anh chút nhé.</p>';
      $('#btn-mic').disabled = true;
      return;
    }
    await load();
    setInterval(poll, C.POLL_SECONDS * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  }

  boot();
})();
