/**
 * Thì thầm — backend (Google Apps Script web app).
 *
 * Its own Apps Script project, like Lăng kính. It never sees the access code: every request carries
 * the email + token the pages already hold, and this script asks the Hai nửa backend ("whoami")
 * whether they are valid. Voice files stay private in Drive; only the two of you get them, through here.
 * Notifications are sent by the Nhớ backend (it holds the phones' addresses and the sleep times):
 * after a send, the page calls the Nhớ action "ttNotify" itself.
 *
 * Setup (once):
 *  1. script.google.com → New project → name it "Our Story – Thì thầm" → paste this file as Code.gs.
 *  2. Project Settings → Script properties → add
 *       AUTH_API_URL = the Hai nửa web app URL (…/exec), the same as AUTH_API_URL in shared/config.js
 *       FOLDER_ID    = the Drive folder to keep things in (e.g. the project's working folder)
 *  3. Choose the function "setup" in the toolbar → Run → allow access.
 *     It creates a folder "Thì thầm – giọng nói" and a spreadsheet "Thì thầm – data" inside FOLDER_ID.
 *  4. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone → Deploy.
 *  5. Copy the URL (…/exec) into API_URL in thi-tham/config.js.
 * Later code changes: Deploy → Manage deployments → edit (pencil) → Version: New version.
 * That keeps the same URL.
 */

const TT = {
  MAX_MS: 185 * 1000,                // 3 minutes, plus a little slack for slow phones
  MIN_MS: 500,
  MAX_AUDIO: 8 * 1024 * 1024,        // base64 characters (~6 MB of audio; 3 min at 48 kbps is ~1 MB)
  LIST_MAX: 300,                     // newest voice notes sent to the page
  MIMES: {
    'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm',
    'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav',
  },
  SHEETS: {
    TT_Notes: ['id', 'author', 'createdAt', 'durationMs', 'mime', 'bytes', 'fileId', 'peaks',
      'listenedAt', 'deleted', 'deletedAt'],
  },
};

/* ───────────────────────── Setup ───────────────────────── */

function setup() {
  const props = PropertiesService.getScriptProperties();
  const root = DriveApp.getFolderById(must_('FOLDER_ID'));
  if (!props.getProperty('F_AUDIO')) {
    props.setProperty('F_AUDIO', root.createFolder('Thì thầm – giọng nói').getId());
  }
  if (!props.getProperty('SHEET_ID')) {
    const ss = SpreadsheetApp.create('Thì thầm – data');
    DriveApp.getFileById(ss.getId()).moveTo(root);
    props.setProperty('SHEET_ID', ss.getId());
  }
  const ss = SpreadsheetApp.openById(must_('SHEET_ID'));
  Object.keys(TT.SHEETS).forEach(name => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const head = TT.SHEETS[name];
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');   // keep everything as text
  });
  const first = ss.getSheetByName('Sheet1') || ss.getSheetByName('Trang tính1');
  if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  console.log('Xong. Thư mục giọng nói: ' + props.getProperty('F_AUDIO') + ' · Bảng: ' + ss.getUrl());
}

/* ───────────────────────── Web app ───────────────────────── */

function doGet() {
  return out_({ ok: true, app: 'thi-tham' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: 'bad_request' }); }
  try {
    const me = whoami_(req);
    if (!me) return out_({ ok: false, error: 'auth' });
    const fn = ACTIONS[req.action];
    if (!fn) return out_({ ok: false, error: 'bad_request', message: 'Yêu cầu không hợp lệ.' });
    return out_(fn(req, me));
  } catch (err) {
    console.error(err && err.stack || err);
    return out_({ ok: false, error: 'server', message: 'Máy chủ đang bận. Thử lại sau chút nữa nhé.' });
  }
}

const ACTIONS = {

  /** Every voice note still kept, oldest first (the page shows them like a chat). */
  ttList(req, me) {
    const notes = rows_('TT_Notes').filter(r => r.deleted !== 'TRUE');
    notes.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { ok: true, notes: notes.slice(-TT.LIST_MAX).map(noteOut_) };
  },

  /** A new voice note. */
  ttSend(req, me) {
    const mime = String(req.mime || '').split(';')[0].trim().toLowerCase();
    const ext = TT.MIMES[mime];
    if (!ext) return bad_('Định dạng âm thanh này chưa được hỗ trợ.');
    const audio = b64_(req.audio, TT.MAX_AUDIO);
    if (!audio) return bad_('Lời thì thầm dài quá hoặc chưa tải lên được. Thử lại nhé.');
    const durationMs = Math.round(Number(req.durationMs) || 0);
    if (durationMs < TT.MIN_MS || durationMs > TT.MAX_MS) return bad_('Mỗi lời thì thầm dài tối đa 3 phút.');
    const peaks = String(req.peaks || '');
    if (!/^[0-9a-z]{8,128}$/.test(peaks)) return bad_('Thiếu dạng sóng của lời thì thầm.');

    const id = 'tt_' + Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    const bytes = Utilities.base64Decode(audio);
    const blob = Utilities.newBlob(bytes, mime, id + '.' + ext);
    const fileId = DriveApp.getFolderById(must_('F_AUDIO')).createFile(blob).getId();
    const row = {
      id, author: me.side, createdAt: new Date().toISOString(), durationMs, mime,
      bytes: bytes.length, fileId, peaks, listenedAt: '', deleted: 'FALSE', deletedAt: '',
    };
    withLock_(() => append_('TT_Notes', row));
    return { ok: true, note: noteOut_(row) };
  },

  /** The audio of one voice note, as a data URL. */
  ttAudio(req, me) {
    const r = find_('TT_Notes', req.id);
    if (!r || r.deleted === 'TRUE') return notFound_();
    let file;
    try { file = DriveApp.getFileById(r.fileId); } catch (x) { return notFound_(); }
    const blob = file.getBlob();
    return { ok: true, data: 'data:' + (r.mime || blob.getContentType()) + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
  },

  /** The other person played it ("Đã nghe"). The sender's own plays never count. */
  ttListened(req, me) {
    const r = find_('TT_Notes', req.id);
    if (!r || r.deleted === 'TRUE') return notFound_();
    if (r.author === me.side) return { ok: true, listenedAt: r.listenedAt };
    if (r.listenedAt) return { ok: true, listenedAt: r.listenedAt };
    const at = new Date().toISOString();
    withLock_(() => update_('TT_Notes', r._row, { listenedAt: at }));
    return { ok: true, listenedAt: at };
  },

  /** Take back one of your own voice notes. The file goes to the Drive trash (30 days to undo there). */
  ttDelete(req, me) {
    const r = find_('TT_Notes', req.id);
    if (!r || r.deleted === 'TRUE' || r.author !== me.side) return notFound_();
    withLock_(() => update_('TT_Notes', r._row, { deleted: 'TRUE', deletedAt: new Date().toISOString() }));
    try { DriveApp.getFileById(r.fileId).setTrashed(true); } catch (x) { /* already gone */ }
    return { ok: true };
  },
};

function noteOut_(r) {
  return {
    id: r.id, author: r.author, createdAt: r.createdAt, durationMs: Number(r.durationMs) || 0,
    mime: r.mime, peaks: r.peaks, listenedAt: r.listenedAt || '',
  };
}

/* ───────────────────────── Sign-in (via Hai nửa) ───────────────────────── */

function whoami_(req) {
  const email = String(req.email || '').trim().toLowerCase();
  const token = String(req.token || '');
  if (!email || !token) return null;
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email + '|' + token, Utilities.Charset.UTF_8);
  const key = 'me_' + Utilities.base64EncodeWebSafe(digest);
  const cache = CacheService.getScriptCache();
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const res = UrlFetchApp.fetch(must_('AUTH_API_URL'), {
    method: 'post',
    contentType: 'text/plain;charset=utf-8',
    payload: JSON.stringify({ action: 'whoami', email, token, tz: String(req.tz || '') }),
    followRedirects: true,
    muteHttpExceptions: true,
  });
  let r;
  try { r = JSON.parse(res.getContentText()); } catch (x) { return null; }
  if (!r || !r.ok || !r.me || (r.me.side !== 'left' && r.me.side !== 'right')) return null;
  const me = { side: r.me.side, name: String(r.me.name || '') };
  cache.put(key, JSON.stringify(me), 600);   // 10 minutes
  return me;
}

/* ───────────────────────── Helpers ───────────────────────── */

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function bad_(message) { return { ok: false, error: 'bad_request', message }; }
function notFound_() { return { ok: false, error: 'not_found', message: 'Lời thì thầm này không còn nữa.' }; }

function must_(name) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  if (!v) throw new Error('Thiếu Script property: ' + name + ' (chạy setup() trước).');
  return v;
}

/** Strips an optional data: prefix; returns null when missing or too big. */
function b64_(s, max) {
  s = String(s || '').replace(/^data:[^,]*,/, '');
  if (!s || s.length > max || !/^[A-Za-z0-9+/=]+$/.test(s)) return null;
  return s;
}

let SS_ = null;
function sheet_(name) {
  if (!SS_) SS_ = SpreadsheetApp.openById(must_('SHEET_ID'));
  return SS_.getSheetByName(name);
}

function rows_(name) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  const head = values.shift() || [];
  return values.map((v, i) => {
    const o = { _row: i + 2 };
    head.forEach((h, j) => { o[h] = v[j] instanceof Date ? v[j].toISOString() : String(v[j]); });
    return o;
  }).filter(o => o.id);
}

function find_(name, id) {
  id = String(id || '');
  return id ? rows_(name).find(r => r.id === id) || null : null;
}

function append_(name, obj) {
  const head = TT.SHEETS[name];
  sheet_(name).appendRow(head.map(h => obj[h] == null ? '' : String(obj[h])));
}

function update_(name, rowNum, patch) {
  const head = TT.SHEETS[name];
  const sh = sheet_(name);
  Object.keys(patch).forEach(k => {
    const col = head.indexOf(k);
    if (col >= 0) sh.getRange(rowNum, col + 1).setValue(String(patch[k]));
  });
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
