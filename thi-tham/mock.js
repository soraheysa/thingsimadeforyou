/*
 * Thì thầm — preview mode (open the page with ?demo). Fake voice notes, kept in this browser only.
 * The voices are made up on the spot (hummed tones), so the player, waveform and speed chip can be tried.
 */
(function () {
  'use strict';
  const KEY = 'tt_mock_db_v1';
  const MEM = {};          // id → data URL, for voice notes recorded during this visit
  const RATE = 12000;
  const BARS = (window.TT_CONFIG && window.TT_CONFIG.BARS) || 48;

  /* ── A made-up voice: a hummed melody with syllables and short pauses ── */
  function envelope(t, seed) {
    const syll = Math.max(0, Math.sin(t * (4.2 + seed * 0.3) * Math.PI));          // ~4 syllables a second
    const phrase = Math.sin(t * 0.55 + seed) > -0.55 ? 1 : 0.04;                    // a pause now and then
    const fade = Math.min(1, t * 6, Math.max(0, (seedLen(seed) - t) * 6));
    return Math.pow(syll, 0.6) * phrase * fade * (0.55 + 0.45 * Math.sin(t * 1.3 + seed * 2) ** 2);
  }
  const LENS = {};
  const seedLen = s => LENS[s] || 1e9;

  function voiceSamples(sec, seed) {
    LENS[seed] = sec;
    const n = Math.round(sec * RATE);
    const out = new Float32Array(n);
    const base = seed % 2 ? 230 : 140;   // a higher voice and a lower one
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const f0 = base * (1 + 0.12 * Math.sin(t * 2.1 + seed) + 0.05 * Math.sin(t * 7.3));
      ph += 2 * Math.PI * f0 / RATE;
      const v = 0.6 * Math.sin(ph) + 0.25 * Math.sin(2 * ph) + 0.12 * Math.sin(3 * ph) + 0.05 * Math.sin(5 * ph);
      out[i] = v * envelope(t, seed) * 0.5;
    }
    return out;
  }

  function wavBytes(samples) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
    return new Uint8Array(buf);
  }
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function peaksOf(sec, seed) {
    LENS[seed] = sec;
    const lv = [];
    for (let t = 0; t < sec; t += 0.1) { let m = 0; for (let k = 0; k < 5; k++) m = Math.max(m, envelope(t + k * 0.02, seed)); lv.push(m); }
    const top = Math.max.apply(null, lv) || 1;
    let s = '';
    for (let i = 0; i < BARS; i++) {
      const a = Math.floor(i * lv.length / BARS), b = Math.max(a + 1, Math.floor((i + 1) * lv.length / BARS));
      let m = 0; for (let j = a; j < b && j < lv.length; j++) m = Math.max(m, lv[j]);
      s += Math.max(1, Math.min(35, Math.round(Math.pow(m / top, 0.7) * 35))).toString(36);
    }
    return s;
  }

  /* ── Starter thread ── */
  function seed() {
    const ago = min => new Date(Date.now() - min * 60000).toISOString();
    const mk = (id, author, minAgo, sec, s, heardMinAgo) => ({
      id, author, createdAt: ago(minAgo), durationMs: sec * 1000, mime: 'audio/wav',
      peaks: peaksOf(sec, s), listenedAt: heardMinAgo == null ? '' : ago(heardMinAgo), seed: s, deleted: false,
    });
    return {
      notes: [
        mk('tt_demo1', 'right', 26 * 60, 14, 1, 25 * 60 + 40),
        mk('tt_demo2', 'left', 25 * 60 + 30, 37, 2, 25 * 60),
        mk('tt_demo3', 'right', 180, 9, 3, null),
        mk('tt_demo4', 'right', 176, 21, 5, null),
      ],
    };
  }
  function load() {
    try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.notes) return d; } catch (e) { /* fresh */ }
    const d = seed(); save(d); return d;
  }
  function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* full or private */ } }
  const out = n => ({ id: n.id, author: n.author, createdAt: n.createdAt, durationMs: n.durationMs, mime: n.mime, peaks: n.peaks, listenedAt: n.listenedAt || '' });

  function handle(req, side) {
    const db = load();
    const find = id => db.notes.find(n => n.id === id && !n.deleted);
    switch (req.action) {
      case 'ttList':
        return { ok: true, notes: db.notes.filter(n => !n.deleted).map(out) };
      case 'ttAudio': {
        const n = find(req.id);
        if (!n) return { ok: false, error: 'not_found', message: 'Lời thì thầm này không còn nữa.' };
        const data = MEM[n.id] || 'data:audio/wav;base64,' + b64(wavBytes(voiceSamples(n.durationMs / 1000, n.seed || 4)));
        return { ok: true, data };
      }
      case 'ttSend': {
        if (!req.audio) return { ok: false, error: 'bad_request', message: 'Chưa có tiếng.' };
        const n = {
          id: 'tt_' + Date.now().toString(36), author: side, createdAt: new Date().toISOString(),
          durationMs: Math.round(req.durationMs), mime: req.mime, peaks: req.peaks, listenedAt: '', seed: 4, deleted: false,
        };
        MEM[n.id] = 'data:' + req.mime + ';base64,' + req.audio;
        db.notes.push(n); save(db);
        return { ok: true, note: out(n) };
      }
      case 'ttListened': {
        const n = find(req.id);
        if (n && n.author !== side && !n.listenedAt) { n.listenedAt = new Date().toISOString(); save(db); }
        return { ok: true, listenedAt: n ? n.listenedAt : '' };
      }
      case 'ttDelete': {
        const n = find(req.id);
        if (!n || n.author !== side) return { ok: false, error: 'not_found', message: 'Lời thì thầm này không còn nữa.' };
        n.deleted = true; save(db);
        return { ok: true };
      }
    }
    return { ok: false, error: 'bad_request' };
  }

  window.TTMock = {
    handle: (req, side) => new Promise(res => setTimeout(() => res(JSON.parse(JSON.stringify(handle(req, side)))), req.action === 'ttSend' ? 700 : 250)),
    /** Preview without a microphone: a made-up recording of this length, as a WAV file. */
    fakeVoice: sec => new Blob([wavBytes(voiceSamples(sec, 4))], { type: 'audio/wav' }),
    reset: () => { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } },
  };
})();
