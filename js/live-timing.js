/* BeTheGrid Live Timing — our UI on top of the Broadcast 24 live feed.
   Feed: wss://broadcast24-live-timing.carlcj-visnen275.workers.dev/ws/view
   Messages: {type:'timing', data:{connected, stage, track, lap, totalLaps, remaining, trackTemp, paused, finished, flag, rows:[...]}}
             {type:'map', jpeg:<base64 jpeg of the game's minimap>}
   Logic (gaps, intervals, sector colours, flags, sorting, tabs) mirrors the original Broadcast 24 screen. */
(function () {
  'use strict';
  var FEED = 'wss://broadcast24-live-timing.carlcj-visnen275.workers.dev/ws/view';
  var TRACKS = { 1: 'Australia', 2: 'Bahrain', 3: 'China', 4: 'Azerbaijan', 5: 'Spain', 6: 'Monaco', 7: 'Canada', 8: 'France', 9: 'Austria', 10: 'Great Britain', 11: 'Saudi Arabia',
    12: 'Hungary', 13: 'Belgium', 14: 'Monza', 15: 'Singapore', 16: 'Russia', 17: 'Japan', 18: 'Mexico', 19: 'Austin', 20: 'Brazil', 21: 'Abu Dhabi', 22: 'Miami', 23: 'Netherlands',
    24: 'Imola', 25: 'Las Vegas', 26: 'Qatar' };
  var FEED_COLOURS = { 1: '#e82b3a', 2: '#ff8800', 3: '#4077cc', 4: '#13c9b8', 5: '#1b9ddd', 6: '#4274d4', 7: '#b9b9be', 8: '#6e81b6', 9: '#55c95a', 10: '#239d7b', 32: '#a98aff' };
  var COMPOUNDS = ['H', 'M', 'S', 'I', 'W'], TYRE_COL = ['#f4f4f7', '#ffe142', '#fa3a43', '#31d069', '#4ea9ff'], TYRE_NAMES = ['Hard', 'Medium', 'Soft', 'Inter', 'Wet'];
  var TABS = { leader: ['Laps', 'Sectors', 'Segments', 'Tyres'], tracker: ['Laps', 'Sectors', 'Head to Head', 'Telemetry'] };

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (x) { return BTG.esc(x == null ? '' : x); };
  var num = function (x) { return typeof x === 'number' && isFinite(x) ? x : null; };
  var pos = function (x) { return num(x) != null && x > 0; };
  var fmt = function (x) { return pos(x) ? x.toFixed(3) : '—'; };
  var gapf = function (x) { return num(x) != null && x >= 0 ? '+' + x.toFixed(3) : '—'; };
  var lapf = function (x) { if (!pos(x)) return '—'; var ms = Math.round(x * 1000); return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0'); };
  var ls = function (x) { return num(x) || 0; };
  var rid = function (r) { return String(r.id); };

  var state = {}, lastGood = null, group = 'leader', tab = 'Laps', sort = 'position', asc = true, selected = [], mapJpeg = null, mapOpen = true;
  function race() { return ['Race', 'Sprint'].indexOf(state.stage) !== -1; }
  function grid() { return (state.rows || []).slice().sort(function (a, b) { return a.position - b.position; }); }

  /* ── league data: feed surname → driver, team colour, logo, photo ── */
  var league = { byLast: {}, teams: {} };
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, ''); }
  function loadLeague() {
    if (!BTG.DBCache) return;
    BTG.DBCache.init().then(function (D) {
      if (!D) return;
      (D.teams || []).forEach(function (t) { league.teams[t.team_id] = t; });
      (D.drivers || []).forEach(function (d) {
        var parts = String(d.full_name || '').trim().split(/\s+/), k = norm(parts[parts.length - 1]);
        (league.byLast[k] = league.byLast[k] || []).push(d);
      });
      render();
    });
  }
  function who(r) {
    var c = league.byLast[norm(r.name)] || [];
    var d = c.length === 1 ? c[0] : c.filter(function (x) { return x.driver_number === r.driverNumber; })[0] || c[0] || null;
    var t = d && league.teams[d.team_id] && league.teams[d.team_id].team_key !== 'None' ? league.teams[d.team_id] : null;
    var col = t && t.color_primary ? (String(t.color_primary).charAt(0) === '#' ? t.color_primary : '#' + t.color_primary) : (FEED_COLOURS[r.team] || '#8a8a94');
    return { d: d, t: t, colour: col, full: d ? d.full_name : (r.name || r.code || '—') };
  }

  /* ── cells (same rules as the original screen) ── */
  function pill(v, c) { return '<span class="lt-pill ' + (c || '') + '">' + v + '</span>'; }
  function colorState(n) { return n === 2 ? 'purple' : n === 3 ? 'green' : n === 1 || n === 8 ? 'yellow' : 'dim'; }
  function tyre(r) { var i = r.tyre; if (!Number.isInteger(i) || i < 0 || i > 4) return '—'; return '<span class="lt-tyre" style="--tc:' + TYRE_COL[i] + '"><i>' + COMPOUNDS[i] + '</i>' + (num(r.stint) != null ? '<small>' + r.stint + ' laps</small>' : '') + '</span>'; }
  function tyreName(r) { return Number.isInteger(r.tyre) && TYRE_NAMES[r.tyre] ? '<span class="lt-tyre" style="--tc:' + TYRE_COL[r.tyre] + '"><i>' + COMPOUNDS[r.tyre] + '</i>' + TYRE_NAMES[r.tyre] + '</span>' : '—'; }
  function relative(r, rows) {
    var i = rows.findIndex(function (x) { return rid(x) === rid(r); }), p = rows[i - 1];
    if (i === 0) return ''; if (!p) return '—';
    if (race() && ls(r.lapsBehind) > ls(p.lapsBehind)) return (r.lapsBehind - ls(p.lapsBehind)) + 'L';
    return pos(r.gap) || r.gap === 0 ? (num(p.gap) != null ? gapf(r.gap - p.gap) : '—') : '—';
  }
  function leaderGap(r) { return r.position === 1 ? '<span class="lt-dim">Leader</span>' : race() && ls(r.lapsBehind) > 0 ? r.lapsBehind + 'L' : gapf(r.gap); }
  function sectors(r, i) { return pill(fmt(r.sectors && r.sectors[i]), colorState(r.sectorStates && r.sectorStates[i])); }
  function lastLap(r) {
    if (r.retired) return '<span class="lt-flagtxt red">Retired</span>';
    if (r.inPits) return '<span class="lt-flagtxt yellow">In pit</span>';
    return pill(lapf(race() ? r.last : r.best), r.fastest ? 'purple' : pos(r.last) && pos(r.best) && Math.abs(r.last - r.best) < .001 ? 'green' : '');
  }
  function moved(r) { var n = num(r.gained); return n == null ? '—' : n === 0 ? '<span class="lt-dim">–</span>' : '<span class="lt-move ' + (n > 0 ? 'up' : 'down') + '">' + BTG.icon(n > 0 ? 'arrow-up' : 'arrow-down', 12) + Math.abs(n) + '</span>'; }
  function identity(r) {
    var w = who(r), parts = String(w.full).split(' '), last = parts.pop(), first = parts.join(' ');
    var logo = w.t && BTG.teamLogoImg ? '<span class="lt-logo">' + BTG.teamLogoImg(w.t.team_key, w.t.series || 'F1', 18) + '</span>' : '';
    var photo = w.d && BTG.driverPhotoImg ? '<span class="lt-ph">' + BTG.driverPhotoImg(w.d.full_name, 34, '', undefined) + '</span>' : '<span class="lt-ph lt-ph--none"></span>';
    return '<td class="lt-id" style="--team:' + w.colour + '"><span class="lt-pos">' + (r.retired ? '' : esc(r.position)) + '</span><i class="lt-bar"></i>' + photo
      + '<span class="lt-name"><small>' + esc(first) + '</small><b>' + esc(last) + '</b></span>' + logo + '</td>';
  }
  function cols() {
    if (group === 'tracker') {
      if (tab === 'Head to Head' || tab === 'Telemetry') return [['position', 'Driver']];
      if (tab === 'Sectors') return [['position', 'Driver'], ['last', 'Lap time'], ['s0', 'S1'], ['s1', 'S2'], ['s2', 'S3']];
      return [['position', 'Driver'], ['last', 'Lap time'], ['gap', 'Gap'], ['interval', 'Interval'], ['tyre', 'Tyre']];
    }
    if (tab === 'Sectors') { var c = [['position', 'Driver'], ['last', 'Lap time'], ['gap', 'Gap']]; [0, 1, 2].forEach(function (i) { c.push(['s' + i, 'S' + (i + 1)], ['b' + i, 'Best S' + (i + 1)]); }); c.push(['tyre', 'Tyre']); return c; }
    if (tab === 'Segments') return [['position', 'Driver'], ['last', 'Lap time'], ['gap', 'Gap'], ['interval', 'Interval'], ['m0', 'Sector 1'], ['m1', 'Sector 2'], ['m2', 'Sector 3'], ['tyre', 'Tyre']];
    if (tab === 'Tyres') return [['position', 'Driver'], ['tyre', 'Current tyre'], ['stint', 'Laps used'], ['wear', 'Condition'], ['pitCount', 'Pit stops'], ['lastPit', 'Last stop'], ['history', 'Stints']];
    return [['position', 'Driver'], ['last', 'Lap time'], ['gap', 'Gap'], ['interval', 'Interval'], ['s0', 'S1'], ['s1', 'S2'], ['s2', 'S3'], ['gained', 'Pos'], ['tyre', 'Tyre'], ['pitCount', 'Pit']];
  }
  function keyval(r, k, rows) {
    if (k === 'last') return race() ? r.last : r.best;
    if (k === 'interval') { var i = rows.findIndex(function (x) { return rid(x) === rid(r); }); return i > 0 && num(rows[i - 1].gap) != null && num(r.gap) != null && ls(r.lapsBehind) === ls(rows[i - 1].lapsBehind) ? r.gap - rows[i - 1].gap : null; }
    if (/^s\d$/.test(k)) return r.sectors && r.sectors[+k[1]];
    if (/^b\d$/.test(k)) return r.observedBestSectors && r.observedBestSectors[+k[1]];
    if (k === 'wear') return r.tyreWear;
    return r[k];
  }
  function cell(r, k, rows) {
    if (k === 'position') return identity(r);
    var v = '—';
    if (k === 'last') v = lastLap(r);
    else if (k === 'gap') v = leaderGap(r);
    else if (k === 'interval') v = relative(r, rows);
    else if (/^s\d$/.test(k)) v = sectors(r, +k[1]);
    else if (/^b\d$/.test(k)) { var i = +k[1], b = r.observedBestSectors && r.observedBestSectors[i], min = Math.min.apply(null, rows.map(function (x) { return x.observedBestSectors && x.observedBestSectors[i]; }).filter(pos)); v = pill(fmt(b), pos(b) ? (b === min ? 'purple' : 'green') : 'dim'); }
    else if (/^m\d$/.test(k)) { var j = +k[1], sv = r.sectors && r.sectors[j], c = pos(sv) ? colorState(r.sectorStates && r.sectorStates[j]) : 'dim'; v = '<span class="lt-seg ' + c + '"><i></i>' + fmt(sv) + '</span>'; }
    else if (k === 'gained') v = moved(r);
    else if (k === 'tyre') v = tab === 'Tyres' ? tyreName(r) : tyre(r);
    else if (k === 'stint') v = num(r.stint) != null ? r.stint : '—';
    else if (k === 'wear') { var w = num(r.tyreWear); v = w != null && w >= 0 && w <= 100 ? '<span class="lt-wear"><b>' + Math.round(w) + '%</b><span><i style="width:' + w + '%;background:' + (w > 50 ? '#22c55e' : w > 25 ? '#f5b400' : '#ef4444') + '"></i></span></span>' : '—'; }
    else if (k === 'pitCount') v = num(r.pitCount) != null ? r.pitCount : '—';
    else if (k === 'lastPit') v = pos(r.lastPit) ? r.lastPit.toFixed(1) + 's' : '—';
    else if (k === 'history') v = (r.observedStints || []).map(function (s) { return '<span class="lt-stint" style="--tc:' + (TYRE_COL[s.tyre] || '#aaa') + '">' + (COMPOUNDS[s.tyre] || '?') + ' · L' + esc(s.lap == null ? '?' : s.lap) + '</span>'; }).join('') || '—';
    return '<td>' + v + '</td>';
  }

  function showTable(rows) {
    var c = cols();
    var ordered = rows.slice().sort(function (a, b) {
      if (sort === 'position') return asc ? a.position - b.position : b.position - a.position;
      var x = keyval(a, sort, rows), y = keyval(b, sort, rows);
      if (x == null) return y == null ? a.position - b.position : 1; if (y == null) return -1;
      return (asc ? 1 : -1) * (x - y) || a.position - b.position;
    });
    var pick = group === 'tracker' && (tab === 'Head to Head' || tab === 'Telemetry');
    var wrap = $('lt-table');
    if (!rows.length) { wrap.innerHTML = '<div class="lt-empty">' + BTG.icon('timer', 34) + '<b>Waiting for a live session</b><span>The race host hasn’t started publishing live timing yet. This page updates by itself as soon as they do.</span></div>'; return; }
    wrap.innerHTML = '<table class="lt-tbl' + (pick ? ' is-pick' : '') + '"><thead><tr>' + c.map(function (p) {
      var noSort = /^m|history/.test(p[0]);
      return '<th' + (p[0] === 'position' ? ' class="lt-th-id"' : '') + '>' + (noSort ? p[1] : '<button data-sort="' + p[0] + '" class="' + (sort === p[0] ? 'on' : '') + '">' + p[1] + (sort === p[0] ? BTG.icon(asc ? 'arrow-down' : 'arrow-up', 11) : '') + '</button>') + '</th>';
    }).join('') + '</tr></thead><tbody>' + ordered.map(function (r) {
      return '<tr data-id="' + esc(rid(r)) + '" class="' + (r.retired ? 'is-ret ' : '') + (pick && selected.indexOf(rid(r)) !== -1 ? 'is-sel' : '') + '">' + c.map(function (p) { return cell(r, p[0], rows); }).join('') + '</tr>';
    }).join('') + '</tbody></table>';
    wrap.querySelectorAll('[data-sort]').forEach(function (b) { b.onclick = function () { var k = b.dataset.sort; if (sort === k) asc = !asc; else { sort = k; asc = true; } render(); }; });
    if (pick) wrap.querySelectorAll('tr[data-id]').forEach(function (t) { t.onclick = function () { toggle(t.dataset.id); }; });
  }
  function toggle(i) { if (selected.indexOf(i) !== -1) selected = selected.filter(function (x) { return x !== i; }); else { if (selected.length === 2) selected.shift(); selected.push(i); } render(); }

  function showCompare(rows) {
    var el = $('lt-compare'), on = group === 'tracker' && (tab === 'Head to Head' || tab === 'Telemetry');
    el.hidden = !on; $('lt-main').classList.toggle('is-compare', on);
    if (!on) { el.innerHTML = ''; return; }
    var pair = selected.map(function (i) { return rows.filter(function (r) { return rid(r) === i; })[0]; }).filter(Boolean);
    if (!pair.length) { el.innerHTML = '<div class="lt-empty lt-empty--sm">' + BTG.icon('users', 28) + '<b>Pick two drivers</b><span>Click drivers in the list to compare them.</span></div>'; return; }
    var gapTxt = '';
    if (pair.length === 2 && num(pair[0].gap) != null && num(pair[1].gap) != null) gapTxt = race() && ls(pair[0].lapsBehind) !== ls(pair[1].lapsBehind) ? Math.abs(ls(pair[0].lapsBehind) - ls(pair[1].lapsBehind)) + ' lap(s)' : Math.abs(pair[0].gap - pair[1].gap).toFixed(3) + 's';
    function metric(k, v) { return '<div class="lt-m"><span>' + k + '</span><b>' + v + '</b></div>'; }
    el.innerHTML = (gapTxt ? '<div class="lt-interval">Interval <b>' + gapTxt + '</b></div>' : '') + '<div class="lt-cmp">' + pair.map(function (r) {
      var w = who(r), t = r.telemetry || {}, speed = num(t.speed), rpm = num(t.rpm), gear = num(t.gear);
      return '<article class="lt-card" style="--team:' + w.colour + '"><header>' + (w.d && BTG.driverPhotoImg ? '<span class="lt-card__ph">' + BTG.driverPhotoImg(w.d.full_name, 80) + '</span>' : '')
        + '<div><b>' + esc(w.full) + '</b><small>P' + esc(r.position) + ' · #' + esc(r.driverNumber == null ? '—' : r.driverNumber) + (w.t ? ' · ' + esc(w.t.team_name) : '') + '</small></div></header>'
        + (tab === 'Telemetry' ? '<div class="lt-tele"><div class="lt-speed"><b>' + (speed == null ? '—' : speed) + '</b><span>km/h</span></div><div class="lt-gear"><b>' + (gear === 0 ? 'N' : gear == null ? '—' : gear) + '</b><span>Gear</span></div>'
          + '<div class="lt-rpm"><span>' + (rpm == null ? '—' : rpm) + ' RPM</span><i><em style="width:' + (rpm != null ? Math.min(100, rpm / 15000 * 100) : 0) + '%"></em></i></div></div>' + (speed == null ? '<p class="lt-dim lt-small">Live car telemetry is only available for cars the host manages.</p>' : '') : '')
        + '<div class="lt-ms">' + metric('Lap', lapf(race() ? r.last : r.best)) + [0, 1, 2].map(function (i) { return metric('S' + (i + 1), sectors(r, i)); }).join('') + metric('Tyre', tyre(r)) + '</div></article>';
    }).join('') + '</div>';
  }

  function flag() {
    var f = state.flag || {}, t = f.type || '';
    if (!state.connected) return [lastGood ? 'Feed interrupted · last known data' : 'Waiting for game', 'off'];
    if (state.finished) return ['Chequered flag · race finished', 'chq'];
    if (t === 'RedFlag') return ['Red flag', 'red'];
    if (t === 'YellowFlag') return ['Yellow flag · sector ' + (f.sector || '—'), 'yellow'];
    if (t.indexOf('VirtualSafetyCar') !== -1 && t.indexOf('Ended') === -1) return ['Virtual safety car', 'yellow'];
    if (t.indexOf('SafetyCar') !== -1 && t.indexOf('Ended') === -1) return ['Safety car', 'yellow'];
    return [state.paused ? 'Session paused' : race() ? 'Green flag' : (state.stage || 'Session') + ' · live', state.paused ? 'off' : 'green'];
  }

  function render() {
    var rows = grid(), trackName = TRACKS[state.track] || '';
    $('lt-event').textContent = trackName || 'Live timing';
    $('lt-stage').textContent = state.stage || 'Waiting for session';
    $('lt-lap').innerHTML = state.lap != null ? '<b>' + state.lap + '</b>' + (state.totalLaps ? '<span>/ ' + state.totalLaps + '</span>' : '') : (state.remaining != null ? '<b>' + Math.floor(state.remaining / 60) + ':' + String(Math.ceil(state.remaining) % 60).padStart(2, '0') + '</b>' : '<b>—</b>');
    $('lt-lap-k').textContent = state.lap != null ? 'Lap' : 'Remaining';
    $('lt-temp').innerHTML = '<b>' + (num(state.trackTemp) != null ? Math.round(state.trackTemp) + '°C' : '—') + '</b>';
    $('lt-cars').innerHTML = '<b>' + rows.filter(function (r) { return !r.retired; }).length + '</b><span>/ ' + rows.length + '</span>';
    var conn = $('lt-conn'); conn.className = 'lt-conn ' + (state.connected ? 'on' : 'off'); conn.innerHTML = '<i></i>' + (state.connected ? 'Live' : 'Offline');
    var fl = flag(), fe = $('lt-flag'); fe.className = 'lt-flag ' + fl[1]; fe.innerHTML = '<span>' + esc(fl[0]) + '</span>';
    document.querySelectorAll('[data-group]').forEach(function (b) { b.classList.toggle('on', b.dataset.group === group); });
    var sub = $('lt-sub'), sig = group + '|' + tab;
    if (sub.dataset.sig !== sig) { sub.dataset.sig = sig; sub.innerHTML = TABS[group].map(function (t) { return '<button class="' + (t === tab ? 'on' : '') + '" data-tab="' + t + '">' + t + '</button>'; }).join(''); sub.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { tab = b.dataset.tab; sort = 'position'; asc = true; render(); }; }); }
    showTable(rows); showCompare(rows); showMap();
    $('lt-note').textContent = tab === 'Segments' ? 'Native sector completion only — individual mini-sector times aren’t available.' : tab === 'Sectors' && group === 'leader' ? 'Best S = best completed sector seen since this page connected.' : tab === 'Tyres' ? 'Stints are counted from when this page connected; the last stop needs a confirmed time from the game.' : group === 'tracker' && tab === 'Telemetry' ? 'Speed, gear and RPM are only available for cars the host manages.' : '';
    $('lt-next').hidden = !!state.connected;
  }
  function showMap() {
    var panel = $('lt-map'), img = $('lt-map-img');
    panel.classList.toggle('has-map', !!mapJpeg);
    panel.classList.toggle('is-open', mapOpen);
    if (mapJpeg) img.src = 'data:image/jpeg;base64,' + mapJpeg; else img.removeAttribute('src');
    $('lt-map-note').textContent = mapJpeg ? 'Game minimap · live from the race host' : 'The minimap appears here when the race host shares it.';
  }

  /* ── feed connection (same reconnect rules as the original) ── */
  var sock = null, retry = 1000, retryTimer = 0, lastTiming = 0, lastMap = 0, stopped = false;
  function accept(next) {
    if (!next || !Array.isArray(next.rows)) return;
    lastTiming = Date.now();
    if (next.connected && next.rows.length) {
      if (lastGood && (lastGood.stage !== next.stage || lastGood.track !== next.track || (num(lastGood.raceTime) != null && num(next.raceTime) != null && next.raceTime < lastGood.raceTime - 2))) { selected = []; updateMap(null); }
      selected = selected.filter(function (i) { return next.rows.some(function (r) { return rid(r) === i; }); });
      lastGood = next; state = next;
    } else { if (next.rows.length) lastGood = next; state = Object.assign({}, lastGood || next, { connected: false }); updateMap(null); }
    render();
  }
  function updateMap(jpeg) { mapJpeg = typeof jpeg === 'string' && jpeg.indexOf('/9j/') === 0 ? jpeg : null; lastMap = Date.now(); showMap(); }
  function offline() { state = Object.assign({}, lastGood || state, { connected: false }); updateMap(null); render(); }
  function connect() {
    if (stopped) return; clearTimeout(retryTimer);
    var s; try { s = new WebSocket(FEED); } catch (e) { offline(); retryTimer = setTimeout(connect, retry); retry = Math.min(30000, retry * 2); return; }
    sock = s;
    s.onopen = function () { retry = 1000; };
    s.onmessage = function (e) { if (s !== sock) return; try { var m = JSON.parse(e.data); if (m.type === 'timing') accept(m.data); else if (m.type === 'map') updateMap(m.jpeg); } catch (err) {} };
    s.onerror = function () { try { s.close(); } catch (err) {} };
    s.onclose = function () { if (s !== sock || stopped) return; offline(); retryTimer = setTimeout(connect, retry + Math.random() * 350); retry = Math.min(30000, retry * 2); };
  }

  function init() {
    document.querySelectorAll('[data-group]').forEach(function (b) { b.onclick = function () { group = b.dataset.group; tab = 'Laps'; sort = 'position'; asc = true; render(); }; });
    $('lt-map-toggle').onclick = function () { mapOpen = !mapOpen; showMap(); };
    render(); loadLeague(); connect();
    setInterval(function () { if (state.connected && Date.now() - lastTiming > 6500) offline(); if (mapJpeg && Date.now() - lastMap > 3000) updateMap(null); }, 1000);
    window.addEventListener('pagehide', function () { stopped = true; clearTimeout(retryTimer); if (sock) sock.close(); });
    window.addEventListener('pageshow', function (e) { if (e.persisted) { stopped = false; connect(); } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
