/**
 * Westerman Life: the back office. The website itself is on GitHub Pages.
 *
 * It runs as the person who deploys it (Brandon), reads the calendars in his Google
 * account (read only) and keeps everything else in a Google Sheet in his Drive called
 * "Westerman Life data". The sheet is created the first time the app opens.
 */
var OWNER = 'brandon';                    // whose Google account owns and deploys this project
var PARENTS = ['stephanie', 'brandon'];   // may move, edit and delete anything
var LOGINS = ['stephanie', 'brandon', 'hudson'];

// The website lives on GitHub Pages; this script only answers it. Neither value is a secret.
var SITE_URL = 'https://bpwesterman.github.io/westerman-life/';
var CLIENT_ID = '495882715386-la2c8g38vadpjo7o9gt4eltj2pr6v8vc.apps.googleusercontent.com';

function doGet() {
  return HtmlService.createHtmlOutput('<p style="font:18px/1.5 sans-serif;margin:40px">Westerman Life is at <a href="' + SITE_URL + '" target="_top">' + SITE_URL + '</a></p>')
    .setTitle('Westerman Life');
}

function doPost(e) {
  var out;
  try { out = api_(e.postData.contents); } catch (err) { out = JSON.stringify({ error: String(err && err.message || err) }); }
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/** The one door the website uses. Takes and returns JSON text. */
function api_(text) {
  var q = JSON.parse(text), a = q.a || {};
  if (q.f === 'logout') { if (q.s) endSess_(q.s); return JSON.stringify({ ok: true }); }
  var id = q.s ? sess_(q.s) : email_(q.idToken);
  if (id.fail) return JSON.stringify({ auth: false, reason: id.fail, sess: q.s ? false : undefined });
  var give = !q.s;                                   // signed in with Google just now: hand back a pass that keeps this device signed in
  if (q.f === 'login') { var lr = login_(id.email, a.code); if (give && lr.ok) lr.sess = newSess_(id.email); return JSON.stringify(lr); }
  var me = who_(id.email);
  if (!me) return JSON.stringify({ auth: false, code: true, email: id.email });
  var parent = PARENTS.indexOf(me) >= 0, out;
  switch (q.f) {
    case 'boot': out = changes_(0); out.me = me; out.parent = parent; out.email = id.email; break;
    case 'poll': out = changes_(Number(a.since) || 0); break;
    case 'apply': out = apply_(me, parent, a.ops || [], Number(a.since) || 0); break;
    case 'cal': out = events_(a.feed, a.from, a.to); break;
    case 'meals': out = mealSheet_(a.from, a.to); break;
    case 'cals': out = parent ? { cals: calendars_() } : { error: 'Parents only' }; break;
    case 'codes': out = parent ? { codes: codes_(), sheet: book_().getUrl() } : { error: 'Parents only' }; break;
    case 'newcode': out = parent ? newCode_(a.who) : { error: 'Parents only' }; break;
    default: out = { error: 'Unknown request' };
  }
  if (give && out && !out.error) out.sess = newSess_(id.email);
  return JSON.stringify(out);
}

/** Run this once from the editor (pick checkSetup, click Run). It makes Google ask for every permission the app needs. */
function checkSetup() {
  UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true });
  CalendarApp.getAllCalendars();
  book_();
  props_().setProperty('owner', String(Session.getEffectiveUser().getEmail()).toLowerCase());   // the website can't always see this, so save it
  Logger.log('All set. Westerman Life can check sign-ins, read calendars and save data as ' + Session.getEffectiveUser().getEmail() + '. Now deploy a new version.');
}

/* ---------- Who is this ---------- */

function props_() { return PropertiesService.getScriptProperties(); }

/** Checks the Google sign-in sent by the website. Returns { email } or { fail }. */
function email_(idToken) {
  if (!idToken) return { fail: 'Please sign in with Google.' };
  var cache = CacheService.getScriptCache();
  var key = 'id' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken));
  var email = cache.get(key);
  if (!email) {
    var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return { fail: 'Google sign-in expired. Please sign in again.' };
    var info = JSON.parse(res.getContentText());
    if (info.aud !== CLIENT_ID) return { fail: 'This sign-in was made for a different app.' };
    if (String(info.email_verified) !== 'true') return { fail: 'This Google account\'s email is not verified.' };
    email = String(info.email).toLowerCase();
    cache.put(key, email, 1800);
  }
  return { email: email };
}

/* ---------- Staying signed in ----------
   After one Google sign-in, each device gets its own pass, good for 180 days and renewed as it's used,
   so nobody has to go through Google (or its "confirm the number" check) every time they open the app. */
var SESS_DAYS = 180;
function sessKey_(t) { return 'sx_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t)).slice(0, 40); }
function newSess_(email) {
  var t = Utilities.getUuid() + Utilities.getUuid(), p = props_(), now = Date.now();
  p.setProperty(sessKey_(t), JSON.stringify({ e: email, x: now + SESS_DAYS * 864e5 }));
  if (Math.random() < 0.1) { var all = p.getProperties(); for (var k in all) if (k.indexOf('sx_') === 0) { try { if (JSON.parse(all[k]).x < now) p.deleteProperty(k); } catch (e) { p.deleteProperty(k); } } }
  return t;
}
function sess_(t) {
  var k = sessKey_(String(t)), cache = CacheService.getScriptCache(), hit = cache.get(k);
  if (hit) return { email: hit };
  var raw = props_().getProperty(k), s = raw ? JSON.parse(raw) : null, now = Date.now();
  if (!s || s.x < now) { if (raw) props_().deleteProperty(k); return { fail: 'Please sign in with Google again.' }; }
  if (s.x - now < (SESS_DAYS - 7) * 864e5) { s.x = now + SESS_DAYS * 864e5; props_().setProperty(k, JSON.stringify(s)); }
  cache.put(k, s.e, 600);
  return { email: s.e };
}
function endSess_(t) { var k = sessKey_(String(t)); props_().deleteProperty(k); CacheService.getScriptCache().remove(k); }

function who_(email) {
  var owner = props_().getProperty('owner') || String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
  if (owner && email === owner) return OWNER;
  var known = props_().getProperty('e_' + email);
  return LOGINS.indexOf(known) >= 0 ? known : null;
}

/** A family code ties a Google account to a person, once. */
function login_(email, code) {
  var cache = CacheService.getScriptCache(), tries = Number(cache.get('try_' + email)) || 0;
  if (tries >= 8) return { error: 'Too many tries. Wait 10 minutes and try again.' };
  cache.put('try_' + email, String(tries + 1), 600);
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  var codes = codes_(), me = null;
  LOGINS.forEach(function (w) { if (code && codes[w] === code) me = w; });
  if (!me) return { error: 'That code did not match. Check it with Mom or Dad.' };
  props_().setProperty('e_' + email, me);
  return { ok: true };
}

function codes_() {
  var p = props_(), saved = p.getProperty('codes');
  if (saved) return JSON.parse(saved);
  var c = {};
  LOGINS.forEach(function (w) { c[w] = code_(); });
  p.setProperty('codes', JSON.stringify(c));
  return c;
}

function code_() {
  var abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', hex = Utilities.getUuid().replace(/-/g, ''), s = '';
  for (var i = 0; i < 8; i++) s += abc.charAt(parseInt(hex.substr(i * 2, 2), 16) % abc.length);
  return s;
}

/** A new code also unlinks every Google account that used the old one. */
function newCode_(who) {
  if (LOGINS.indexOf(who) < 0) return { error: 'Unknown person' };
  var p = props_(), c = codes_(), all = p.getProperties();
  c[who] = code_();
  p.setProperty('codes', JSON.stringify(c));
  Object.keys(all).forEach(function (k) { if (/^(e|u|t)_/.test(k) && all[k] === who) p.deleteProperty(k); });
  return { codes: c };
}

/* ---------- Saved data: one row per thing, as path | JSON | revision ---------- */

function book_() {
  var p = props_(), id = p.getProperty('sheet');
  if (id) return SpreadsheetApp.openById(id);
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    id = p.getProperty('sheet');
    if (id) return SpreadsheetApp.openById(id);
    var b = SpreadsheetApp.create('Westerman Life data'), s = b.getSheets()[0], now = Date.now();
    s.setName('Data');
    s.getRange('A:B').setNumberFormat('@');
    var rows = [['path', 'json', 'rev']], seed = seed_();
    Object.keys(seed).forEach(function (k) { rows.push([k, JSON.stringify(seed[k]), now]); });
    s.getRange(1, 1, rows.length, 3).setValues(rows);
    SpreadsheetApp.flush();
    p.setProperty('rev', String(now));
    p.setProperty('sheet', b.getId());
    return b;
  } finally { lock.releaseLock(); }
}

function seed_() {
  var feeds = {}, n = 0;
  try {
    calendars_().forEach(function (c) {
      var t = c.name.toLowerCase(), w = null;
      if (c.main) w = OWNER;
      else if (/hudson/.test(t)) w = 'hudson';
      else if (/juliette/.test(t)) w = 'juliette';
      else if (/brandon/.test(t)) w = 'brandon';
      else if (/family/.test(t)) w = 'family';
      else if (/recime|meal|dinner/.test(t)) w = 'meals';
      if (w) feeds['f' + (++n)] = { cal: c.id, name: c.main ? OWNER.charAt(0).toUpperCase() + OWNER.slice(1) : c.name, who: w, on: true };
    });
  } catch (e) {}
  return {
    'cfg/people': {
      brandon: { name: 'Brandon', color: '#2f5f94' }, stephanie: { name: 'Stephanie', color: '#a03a5e' },
      hudson: { name: 'Hudson', color: '#b0601f' }, juliette: { name: 'Juliette', color: '#6a4c9c' },
      family: { name: 'Family', color: '#3a7068' }
    },
    'cfg/cats': { chores: { name: 'Chores', o: 1 }, trips: { name: 'Trips', o: 2 }, misc: { name: 'Miscellaneous', o: 3 } },
    'cfg/feeds': feeds,
    'cfg/meals': { link: '' }
  };
}

function rows_(sheet) {
  var n = sheet.getLastRow();
  return n < 2 ? [] : sheet.getRange(2, 1, n - 1, 3).getValues();
}

function changes_(since) {
  var p = props_(), rev = Number(p.getProperty('rev')) || 0;
  if (since && rev <= since) return { rev: since, docs: [] };
  var sheet = book_().getSheetByName('Data');
  rev = Number(p.getProperty('rev')) || 0;
  var docs = rows_(sheet).filter(function (r) { return r[0] && Number(r[2]) > since; });
  // A write may land while we read, so report only as far as the rows we saw or knew of.
  return { rev: rev, docs: docs };
}

function merge_(a, b) {
  var o = {}, k;
  for (k in a) o[k] = a[k];
  for (k in b) {
    var v = b[k];
    if (v === null) delete o[k];
    else if (plain_(v)) o[k] = merge_(plain_(o[k]) ? o[k] : {}, v);
    else o[k] = v;
  }
  return o;
}
function plain_(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function apply_(me, parent, ops, since) {
  var bad = [], sheet = book_().getSheetByName('Data'), lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var p = props_(), rows = rows_(sheet), at = {}, touched = {};
    rows.forEach(function (r, i) { at[r[0]] = i; });
    var rev = Math.max(Date.now(), (Number(p.getProperty('rev')) || 0) + 1);
    ops.slice(0, 100).forEach(function (op) {
      var path = String(op.p), i = at[path], was = i === undefined || rows[i][1] === 'null' ? null : JSON.parse(rows[i][1]);
      if (!/^(i|l|r|m|cfg)\/[\w~.-]{1,120}$/.test(path) || !(op.d === null || plain_(op.d))) return bad.push(op.n);
      if (!parent && !kidMay_(me, path, was, op.d)) return bad.push(op.n);
      var text = op.d === null ? 'null' : JSON.stringify(merge_(was || {}, op.d));
      if (text.length > 45000) return bad.push(op.n);
      if (i === undefined) { i = at[path] = rows.length; rows.push([path, text, rev]); }
      else rows[i] = [path, text, rev];
      touched[i] = true;
    });
    var keys = Object.keys(touched).map(Number);
    keys.forEach(function (i) { sheet.getRange(i + 2, 1, 1, 3).setValues([rows[i]]); });
    if (keys.length) {
      SpreadsheetApp.flush();
      p.setProperty('rev', String(rev));
    } else rev = Number(p.getProperty('rev')) || 0;
    return { rev: rev, bad: bad, docs: rows.filter(function (r) { return Number(r[2]) > since; }) };
  } finally { lock.releaseLock(); }
}

/** Hudson can tick things off and make his own to-dos and lists. He can edit and delete what he made,
    and edit what a parent made only when they checked "Check to allow Hudson to edit". */
function kidMay_(me, path, was, d) {
  var kind = path.split('/')[0], mine = !!was && was.by === me, same = function (a, b) { return JSON.stringify(a || null) === JSON.stringify(b || null); };
  if (d === null) return (kind === 'i' || kind === 'l') && mine;
  var keys = Object.keys(d), ok = function (list) {
    return keys.every(function (k) { return list.indexOf(k) >= 0; });
  };
  var keepsOwner = function () { return !('by' in d) && !('kid' in d) && (!('who' in d) || same(d.who, was.who)) && (!('also' in d) || same(d.also, was.also)) && (!('shared' in d) || same(d.shared, was.shared)); };
  if (kind === 'i') {
    if (!was) { if (d.who !== me || !ok(['t', 'who', 'date', 'done', 'o', 'subs', 'by'])) return false; d.by = me; return true; }
    if (mine || was.kid) return keepsOwner();
    return ok(['done', 'sc']);
  }
  if (kind === 'l') {
    if (!was) { if (!same(d.who, [me]) || 'kid' in d || 'also' in d || 'shared' in d) return false; d.by = me; return true; }
    return (mine || !!was.kid) && keepsOwner();
  }
  if (kind === 'r') {
    var part = path.slice(2).split('~');               // list ~ original day ~ person
    if (!ok(['l', 'who', 'od', 'date', 'checks'])) return false;
    if (was) return ['l', 'who', 'od', 'date'].every(function (k) { return !(k in d) || d[k] === was[k]; });
    return d.l === part[0] && d.date === part[1] && d.od === part[1] && d.who === part[2];
  }
  return false;
}

/* ---------- Google Calendar, read only ---------- */

function calendars_() {
  return CalendarApp.getAllCalendars().map(function (c) {
    return { id: c.getId(), name: c.getName(), main: c.isMyPrimaryCalendar() };
  });
}

function events_(feedId, from, to) {
  var sheet = book_().getSheetByName('Data'), feeds = {};
  rows_(sheet).forEach(function (r) { if (r[0] === 'cfg/feeds') feeds = JSON.parse(r[1]) || {}; });
  var f = feeds[feedId], tz = Session.getScriptTimeZone();
  if (!f) return { error: 'This calendar was removed.' };
  var cal = CalendarApp.getCalendarById(f.cal);
  if (!cal) return { error: 'Google could not open this calendar. Check that it is shared with the account that runs the app.' };
  var day = function (s) { var x = String(s).split('-'); return new Date(+x[0], x[1] - 1, +x[2]); };
  var list = cal.getEvents(day(from), day(to)).map(function (e) {
    var all = e.isAllDayEvent(), fmt = all ? 'yyyy-MM-dd' : "yyyy-MM-dd'T'HH:mm";
    return {
      i: e.getId(), t: e.getTitle() || 'Busy', a: all ? 1 : 0, l: e.getLocation() || '',
      s: Utilities.formatDate(all ? e.getAllDayStartDate() : e.getStartTime(), tz, fmt),
      e: Utilities.formatDate(all ? e.getAllDayEndDate() : e.getEndTime(), tz, fmt)
    };
  });
  return { events: list };
}


/* ---------- Meals from a Google Sheet (Date, Meal Type, Meal Name, Last Updated) ---------- */

function cleanMeal_(t) {
  return String(t || '')
    .replace(/\s*[•·|].*$/, '')                    // "… • 20 Dec - 26 D…"
    .replace(/\s+\d{1,2}:\d{2,3}\b.*$/, '')          // "9:411 NEW …"
    .replace(/\s+NEW\b.*$/i, '')
    .replace(/(\.{3}|…)\s*$/, '')
    .replace(/\s+/g, ' ').trim();
}

function mealSheet_(from, to) {
  var cfg = {};
  rows_(book_().getSheetByName('Data')).forEach(function (r) { if (r[0] === 'cfg/meals') cfg = JSON.parse(r[1]) || {}; });
  var m = String(cfg.sheet || '').match(/\/d\/([\w-]{20,})/) || String(cfg.sheet || '').match(/^\s*([\w-]{25,})\s*$/);
  if (!m) return { none: true };
  var b;
  try { b = SpreadsheetApp.openById(m[1]); } catch (e) {
    return { error: 'Cannot open the meal sheet. Ask Brandon to share it with this Google account, view only.' };
  }
  var tz = Session.getScriptTimeZone(), found = null;
  b.getSheets().some(function (s) {
    var v = s.getDataRange().getValues();
    for (var i = 0; i < Math.min(v.length, 10); i++) {
      var h = v[i].map(function (x) { return String(x).trim().toLowerCase(); });
      var c = { d: h.indexOf('date'), t: h.indexOf('meal type'), n: h.indexOf('meal name'), u: h.indexOf('last updated') };
      if (c.d >= 0 && c.n >= 0) { found = { v: v, i: i, c: c }; return true; }
    }
    return false;
  });
  if (!found) return { error: 'The meal sheet needs columns named Date and Meal Name.' };
  var best = {}, c = found.c;
  found.v.slice(found.i + 1).forEach(function (r, k) {
    var d = r[c.d], name = cleanMeal_(r[c.n]);
    if (!(d instanceof Date)) d = new Date(String(d));
    if (!name || isNaN(d)) return;
    var day = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
    if (day < from || day > to) return;
    var type = c.t >= 0 ? String(r[c.t] || '').trim() : '';
    type = type ? type.charAt(0).toUpperCase() + type.slice(1).toLowerCase() : 'Dinner';
    var u = c.u >= 0 ? new Date(r[c.u] instanceof Date ? r[c.u] : String(r[c.u])).getTime() || 0 : 0;
    var key = day + '|' + type, was = best[key];
    if (!was || u >= was.u) best[key] = { d: day, type: type, t: name.slice(0, 120), u: u, k: k };   // newest wins
  });
  return { meals: Object.keys(best).map(function (k) { var x = best[k]; return { d: x.d, type: x.type, t: x.t }; }) };
}
