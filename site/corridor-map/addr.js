// Address to map point, for the corridor map's form and the office's Map tab.
// The addresses come from the city's assessment roll (one point per parcel; built by westsidebuffalo/build_addresses.py
// into addresses.json). The lookup runs in the browser, so what people type is not sent to an outside service.
// The roll writes streets its own way ("FERRY WEST", "GRANT" with no "St"), so both sides are cut down to the
// same words before they are compared.
//   wsbAddr.load(url)  loads addresses.json once
//   wsbAddr.find(text) -> null (not an address yet) or up to 5 matches { n, street, exact, lat, lon }
window.wsbAddr = (function () {
  var ADDR = null, addrWait = null;
  var SUF = /^(ST|STREET|AVE|AV|AVENUE|PL|PLACE|RD|ROAD|BLVD|BOULEVARD|PKWY|PARKWAY|TER|TERRACE|CT|COURT|DR|DRIVE|LN|LANE|ALY|ALLEY|SQ|SQUARE|CIR|CIRCLE|WAY|BUFFALO|NY|NEW|YORK|CALLE|AVENIDA)$/;
  var DIRS = { W: 'WEST', E: 'EAST', N: 'NORTH', S: 'SOUTH', OESTE: 'WEST', ESTE: 'EAST', NORTE: 'NORTH', SUR: 'SOUTH' };
  var ORD = { '4TH': 'FOURTH', '7TH': 'SEVENTH', '10TH': 'TENTH', '14TH': 'FOURTEENTH', '15TH': 'FIFTEENTH', '16TH': 'SIXTEENTH', '17TH': 'SEVENTEENTH', '18TH': 'EIGHTEENTH', '19TH': 'NINETEENTH' };
  function toks(s, keep) {
    return s.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
      .map(function (t) { return DIRS[t] || ORD[t] || t; }).filter(function (t) { return !/^\d{5}$/.test(t) && (keep || !SUF.test(t)); });
  }
  function loadAddr(url) {
    return addrWait || (addrWait = fetch(url).then(function (r) { return r.json(); }).then(function (d) {
      d.keys = Object.keys(d.st).map(function (k) { var t = toks(k); return { k: k, t: t.length ? t : toks(k, true) }; }); ADDR = d;
    }).catch(function () { addrWait = null; }));
  }
  function pretty(k) {
    var t = k.split(' '); if (t.length > 1 && /^(WEST|EAST|NORTH|SOUTH)$/.test(t[t.length - 1])) t.unshift(t.pop());
    if (t.length === 1 && /^(WEST|NORTH)$/.test(t[0])) t.push(t[0] === 'WEST' ? 'AVE' : 'ST');
    return t.map(function (w) { return w.charAt(0) + w.slice(1).toLowerCase(); }).join(' ');
  }
  function findAddr(q) {
    var m = /^\s*(\d{1,5})\s*[a-zA-Z]?\s+(.+)$/.exec(q); if (!m || !ADDR) return null;
    var num = Number(m[1]), want = toks(m[2]); if (!want.length) want = toks(m[2], true);
    if (!want.length || want.join('').length < 2) return null;
    var out = [];
    ADDR.keys.forEach(function (s) {
      var left = s.t.slice();
      var whole = true;   // every word typed is a whole word of the street's name, not just its start
      var ok = want.every(function (w) { var i = left.indexOf(w); if (i < 0) { whole = false; i = left.findIndex(function (x) { return x.indexOf(w) === 0; }); } if (i < 0) return false; left.splice(i, 1); return true; });
      if (!ok) return;
      // The nearest number on record; odd and even numbers are on opposite sides of the street, so the same side wins.
      var a = ADDR.st[s.k], best = -1, bd = 1e9;
      for (var i = 0; i < a.length; i += 3) { var d = Math.abs(a[i] - num) + ((a[i] - num) % 2 ? 12 : 0); if (d < bd) { bd = d; best = i; } }
      if (best < 0 || bd > 40) return;
      out.push({ n: a[best], exact: a[best] === num, whole: whole, street: pretty(s.k), extra: left.length, d: bd, lat: ADDR.s + a[best + 1] / 1e5, lon: ADDR.w + a[best + 2] / 1e5 });
    });
    out.sort(function (x, y) { return (y.whole - x.whole) || (y.exact - x.exact) || (x.extra - y.extra) || (x.d - y.d) || x.street.localeCompare(y.street); });
    return out.slice(0, 5);
  }
  return { load: loadAddr, find: findAddr };
})();
