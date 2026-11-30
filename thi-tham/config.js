/*
 * Thì thầm — settings. This file is public: no emails, no codes.
 */
window.TT_CONFIG = {
  // The Thì thầm backend: Apps Script web app URL (ends in /exec). See backend/Code.gs.
  // Sign-in still goes through the Hai nửa backend (AUTH_API_URL in ../shared/config.js).
  // While empty (and not in preview mode), the page says it is still being connected.
  API_URL: 'https://script.google.com/macros/s/AKfycbwO3TAhAG1tfofpXRI8-m1LsE66QWlHHZ_JnzQURAszw-C_aOV-kUJxdk5NOTnk7EQy/exec',

  MAX_SECONDS: 180,        // one voice note is at most 3 minutes; recording stops by itself
  WARN_SECONDS: 165,       // the timer turns orange from here
  MIN_SECONDS: 1,          // shorter taps are thrown away
  BITRATE: 48000,          // bits per second: 3 minutes ≈ 1 MB, quick to send through Apps Script
  BARS: 48,                // waveform bars per voice note
  SPEEDS: [1, 1.5, 2],     // the speed chip cycles through these
  POLL_SECONDS: 30,        // how often an open page checks for new voice notes

  // Names in sentences ("Thư vừa gửi…"), by side (left = Luân, right = Thư).
  NAMES: { left: 'Luân', right: 'Thư' },
  // How each person calls themself and the other ("anh", "em").
  SELF: { left: 'anh', right: 'em' },
};
