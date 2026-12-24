/*
 * "Hẹn nhau" helpers, shared by the home page (red dot) and hen-nhau/.
 * Load after shared/auth.js. The plans themselves come from the Hai nửa backend (action "state").
 */
(function () {
  'use strict';
  const A = window.Auth;
  const key = k => 'hen_' + k + '_' + (A.ls.get('side') || '');

  /** The plan is over: its start plus its length has gone by. */
  const isPast = p => Date.parse(p.startISO) + (Number(p.durationMin) || 60) * 60000 < A.now();
  /** The other person asked, and this side has not answered yet. */
  const needsMe = p => p.status === 'proposed' && !p.mine && !isPast(p);

  // Kept on this device, by side: the invitations last known to be waiting, and the ones already seen.
  // The dot counts waiting ones not seen yet, so it shows at once while a fresh list loads.
  const read = k => { try { return JSON.parse(A.ls.get(key(k))) || []; } catch (e) { return []; } };
  const write = (k, ids) => A.ls.set(key(k), JSON.stringify(ids));

  const count = () => { const seen = read('seen'); return read('waiting').filter(id => !seen.includes(id)).length; };
  /** Every invitation still waiting for this side's answer, seen or not (the grey line). */
  const pending = () => read('waiting').length;
  function remember(plans) {
    write('waiting', (plans || []).filter(needsMe).map(p => String(p.id)));
    return count();
  }
  /** The Hẹn nhau page is showing these plans: clear the dot until a new invitation comes. */
  function markSeen(plans) {
    remember(plans);
    write('seen', read('waiting'));
  }

  window.Hen = { isPast, needsMe, count, pending, remember, markSeen };
})();
