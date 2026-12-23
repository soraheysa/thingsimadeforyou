/*
 * "Hẹn nhau" helpers, shared by the home page (red dot) and hen-nhau/.
 * Load after shared/auth.js. The plans themselves come from the Hai nửa backend (action "state").
 */
(function () {
  'use strict';
  const A = window.Auth;
  const key = () => 'hen_waiting_' + (A.ls.get('side') || '');

  /** The plan is over: its start plus its length has gone by. */
  const isPast = p => Date.parse(p.startISO) + (Number(p.durationMin) || 60) * 60000 < A.now();
  /** The other person asked, and this side has not answered yet. */
  const needsMe = p => p.status === 'proposed' && !p.mine && !isPast(p);

  // The last known count stays on this device, so the dot shows at once while the fresh one loads.
  const count = () => Number(A.ls.get(key())) || 0;
  function remember(plans) {
    const n = (plans || []).filter(needsMe).length;
    A.ls.set(key(), String(n));
    return n;
  }

  window.Hen = { isPast, needsMe, count, remember };
})();
