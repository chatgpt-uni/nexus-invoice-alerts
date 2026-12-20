/**
 * NEXUS — Email Service (Google Apps Script) · v1.2 (V1.7: password-reset emails)
 * -----------------------------------------------------------------------------
 * Sends NEXUS invoice-alert emails from the Google account that deploys it and
 * reads replies to those emails. The NEXUS dashboard calls this web app.
 *
 * SAFETY (enforced HERE, on the server, whatever the dashboard sends):
 *   1. Every request must carry the shared secret created by setup().
 *   2. Every recipient must be an @univariety.com address.
 *   3. While TEST_MODE is "true" (the default), every email is redirected to
 *      TEST_RECIPIENT only, CC is dropped, and the subject is prefixed "[TEST] ".
 *   4. The same alert (same dedupe key) is never sent twice unless resend=true.
 *   5. Every send attempt is written to the "NEXUS Email Log" spreadsheet.
 *   6. (v1.2) Password-reset emails ("system" action) go to the one person who
 *      asked, even in test mode — a reset link must reach its owner. Only the
 *      NEXUS server can ask for one (it holds the secret); the link itself is
 *      never written to the log sheet.
 *
 * Run setup() once, then deploy as a Web app (see the setup guide).
 */

var ALLOWED_DOMAIN = 'univariety.com';
var LABEL_NAME = 'NEXUS/Alerts';
var SENDER_NAME = 'NEXUS';
var MAX_PER_REQUEST = 60;
var LOG_HEADERS = ['Timestamp', 'Result', 'Mode', 'Dedupe key', 'Invoice ID', 'Client', 'Subject',
                   'Intended To', 'Intended CC', 'Actually sent To', 'Actually sent CC',
                   'Message ID', 'Thread ID', 'Requested by', 'Error'];

/* ============================== ONE-TIME SETUP ============================== */

/** Run once from the editor. Creates the secret, the log sheet and default settings. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var me = Session.getEffectiveUser().getEmail();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', newSecret_());
  if (!props.getProperty('TEST_MODE')) props.setProperty('TEST_MODE', 'true');
  if (!props.getProperty('TEST_RECIPIENT')) props.setProperty('TEST_RECIPIENT', me);
  if (!props.getProperty('LOG_SHEET_ID')) {
    var ss = SpreadsheetApp.create('NEXUS Email Log');
    var sh = ss.getSheets()[0];
    sh.setName('Log');
    sh.appendRow(LOG_HEADERS);
    sh.setFrozenRows(1);
    props.setProperty('LOG_SHEET_ID', ss.getId());
  }
  getOrCreateLabel_();
  Logger.log('NEXUS setup complete.');
  Logger.log('Account sending emails: ' + me);
  Logger.log('Test mode: ' + props.getProperty('TEST_MODE') + ' (all emails go only to ' + props.getProperty('TEST_RECIPIENT') + ')');
  Logger.log('Log sheet: https://docs.google.com/spreadsheets/d/' + props.getProperty('LOG_SHEET_ID'));
  Logger.log('SECRET (paste into NEXUS > Settings > Email connection): ' + props.getProperty('SECRET'));
}

/** Run from the editor to see the current secret and settings again. */
function showSettings() {
  var p = PropertiesService.getScriptProperties();
  Logger.log('SECRET: ' + p.getProperty('SECRET'));
  Logger.log('TEST_MODE: ' + p.getProperty('TEST_MODE') + ' · TEST_RECIPIENT: ' + p.getProperty('TEST_RECIPIENT'));
  Logger.log('Emails left today (quota): ' + MailApp.getRemainingDailyQuota());
}

/** Run from the editor to issue a new secret (the old one stops working immediately). */
function rotateSecret() {
  PropertiesService.getScriptProperties().setProperty('SECRET', newSecret_());
  showSettings();
}

/** Switch real sending ON. Only run when you are ready for emails to reach the team. */
function goLive() {
  PropertiesService.getScriptProperties().setProperty('TEST_MODE', 'false');
  Logger.log('TEST_MODE is now OFF — emails will go to the real recipients.');
}

/** Switch back to safe test mode (all emails go only to TEST_RECIPIENT). */
function backToTestMode() {
  PropertiesService.getScriptProperties().setProperty('TEST_MODE', 'true');
  Logger.log('TEST_MODE is ON.');
}

/** Sends one sample email to yourself, to confirm Gmail permissions work. */
function sendSelfTest() {
  var me = Session.getEffectiveUser().getEmail();
  var r = sendOne_({to: [{name: 'Me', email: me}], cc: [], subject: 'NEXUS self-test',
                    body: 'If you can read this, NEXUS can send email from this account.',
                    key: 'selftest-' + Date.now(), invoiceId: '-', client: '-'}, me, true);
  Logger.log(JSON.stringify(r));
}

/* ================================ WEB APP ================================= */

function doGet() {
  return json_({ok: true, service: 'NEXUS Email Service', version: '1.2',
                note: 'Use POST from the NEXUS dashboard.'});
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e && e.postData && e.postData.contents || '{}'); }
  catch (err) { return json_({ok: false, error: 'Request is not valid JSON.'}); }

  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('SECRET');
  if (!secret) return json_({ok: false, error: 'Service not set up. Run setup() in the script editor.'});
  if (!req.secret || !safeEquals_(String(req.secret), secret)) {
    return json_({ok: false, error: 'Wrong or missing secret.'});
  }
  var user = String(req.user || '').toLowerCase();
  if (!isAllowed_(user)) return json_({ok: false, error: 'Requests must come from a signed-in @' + ALLOWED_DOMAIN + ' user.'});

  try {
    if (req.action === 'ping') return json_(ping_());
    if (req.action === 'send') return json_(sendBatch_(req.emails || [], user));
    if (req.action === 'replies') return json_(replies_(req.threads || [], req.since || null));
    if (req.action === 'system') return json_(system_(req));
    return json_({ok: false, error: 'Unknown action: ' + req.action});
  } catch (err) {
    return json_({ok: false, error: 'Server error: ' + (err && err.message || err)});
  }
}

/* ================================ ACTIONS ================================= */

function ping_() {
  var p = PropertiesService.getScriptProperties();
  return {ok: true, account: Session.getEffectiveUser().getEmail(),
          testMode: p.getProperty('TEST_MODE') !== 'false',
          testRecipient: p.getProperty('TEST_RECIPIENT'),
          quotaLeft: MailApp.getRemainingDailyQuota(),
          logSheet: 'https://docs.google.com/spreadsheets/d/' + p.getProperty('LOG_SHEET_ID'),
          version: '1.2'};
}

function sendBatch_(emails, user) {
  if (!emails.length) return {ok: false, error: 'No emails in request.'};
  if (emails.length > MAX_PER_REQUEST) return {ok: false, error: 'Too many emails in one request (max ' + MAX_PER_REQUEST + ').'};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return {ok: false, error: 'Another send is in progress. Try again in a minute.'};
  try {
    var sentKeys = loggedKeys_();
    var results = emails.map(function (m) {
      if (m.key && sentKeys[m.key] && !m.resend) {
        return {key: m.key, ok: false, duplicate: true, error: 'Already sent on ' + sentKeys[m.key] + '. Not sent again.'};
      }
      var r = sendOne_(m, user, false);
      if (r.ok && m.key) sentKeys[m.key] = new Date().toISOString();
      return r;
    });
    return {ok: true, results: results, quotaLeft: MailApp.getRemainingDailyQuota()};
  } finally {
    lock.releaseLock();
  }
}

/** Validates, applies test-mode redirection, sends, labels, logs. Never throws. */
function sendOne_(m, user, forceSelf) {
  var p = PropertiesService.getScriptProperties();
  var testMode = forceSelf || p.getProperty('TEST_MODE') !== 'false';
  var intendedTo = cleanList_(m.to), intendedCc = cleanList_(m.cc);
  var base = {key: m.key || null, invoiceId: m.invoiceId || '', client: m.client || '', mode: testMode ? 'TEST' : 'LIVE'};
  var fail = function (msg) { logRow_(base, 'FAILED', m.subject, intendedTo, intendedCc, [], [], '', '', user, msg); return merge_(base, {ok: false, error: msg}); };

  if (!m.subject || !String(m.subject).trim()) return fail('Subject is empty.');
  if (!m.body || !String(m.body).trim()) return fail('Body is empty.');
  if (!intendedTo.length) return fail('No To recipient.');
  var bad = intendedTo.concat(intendedCc).filter(function (r) { return !isAllowed_(r.email); });
  if (bad.length) return fail('Blocked: not @' + ALLOWED_DOMAIN + ': ' + bad.map(function (r) { return r.email; }).join(', '));

  var to = intendedTo, cc = intendedCc, subject = String(m.subject).trim(), body = String(m.body);
  if (testMode) {
    var tr = String(p.getProperty('TEST_RECIPIENT') || '').toLowerCase();
    if (!isAllowed_(tr)) return fail('TEST_RECIPIENT is not a valid @' + ALLOWED_DOMAIN + ' address.');
    to = [{name: 'Test', email: tr}]; cc = [];
    subject = '[TEST] ' + subject;
    body = '[TEST MODE — in live mode this would go to: To ' + listStr_(intendedTo) +
           (intendedCc.length ? ' · CC ' + listStr_(intendedCc) : '') + ']\n\n' + body;
  }
  try {
    var opts = {name: SENDER_NAME};
    if (cc.length) opts.cc = cc.map(function (r) { return r.email; }).join(',');
    var fromAlias = p.getProperty('FROM_ALIAS');
    if (fromAlias) opts.from = fromAlias;          // only works if this alias is set up in Gmail "Send mail as"
    var draft = GmailApp.createDraft(to.map(function (r) { return r.email; }).join(','), subject, body, opts);
    var msg = draft.send();
    var thread = msg.getThread();
    try { thread.addLabel(getOrCreateLabel_()); } catch (le) { /* label is a convenience only */ }
    var out = merge_(base, {ok: true, messageId: msg.getId(), threadId: thread.getId(), sentAt: new Date().toISOString(),
                            sentTo: to.map(function (r) { return r.email; }), sentCc: cc.map(function (r) { return r.email; })});
    logRow_(base, 'SENT', subject, intendedTo, intendedCc, to, cc, out.messageId, out.threadId, user, '');
    return out;
  } catch (err) {
    return fail('Gmail error: ' + (err && err.message || err));
  }
}

/** v1.2: one password-reset email to the person who asked (never redirected by test mode). */
function system_(req) {
  if (req.kind !== 'password-reset') return {ok: false, error: 'Unknown system email.'};
  var to = String(req.to || '').trim().toLowerCase();
  if (!isAllowed_(to)) return {ok: false, error: 'Blocked: not @' + ALLOWED_DOMAIN};
  var base = {key: null, invoiceId: '-', client: 'NEXUS sign-in', mode: 'SYSTEM'};
  try {
    var opts = {name: SENDER_NAME};
    var fromAlias = PropertiesService.getScriptProperties().getProperty('FROM_ALIAS');
    if (fromAlias) opts.from = fromAlias;
    GmailApp.sendEmail(to, 'NEXUS: reset your password', String(req.body || ''), opts);
    logRow_(base, 'SENT', 'NEXUS: reset your password', [{email: to}], [], [{email: to}], [], '', '', String(req.user || ''), '');
    return {ok: true};
  } catch (err) {
    logRow_(base, 'FAILED', 'NEXUS: reset your password', [{email: to}], [], [], [], '', '', String(req.user || ''), String(err && err.message || err));
    return {ok: false, error: 'Gmail error: ' + (err && err.message || err)};
  }
}

/** Returns messages in NEXUS alert threads other than the alert itself (i.e. replies). */
function replies_(threads, since) {
  var sinceMs = since ? new Date(since).getTime() : 0;
  var ids = {};
  threads.forEach(function (t) { if (t && t.threadId) ids[t.threadId] = t.messageId || null; });
  var found = [];
  Object.keys(ids).slice(0, 200).forEach(function (tid) {
    var th = null;
    try { th = GmailApp.getThreadById(tid); } catch (e) { th = null; }
    if (!th) return;
    th.getMessages().forEach(function (msg, i) {
      if (msg.getId() === ids[tid] || (ids[tid] === null && i === 0)) return;   // the alert itself
      var at = msg.getDate();
      if (at.getTime() <= sinceMs) return;
      found.push({messageId: msg.getId(), threadId: tid, from: msg.getFrom(), date: at.toISOString(),
                  subject: msg.getSubject(), text: stripQuoted_(msg.getPlainBody())});
    });
  });
  return {ok: true, replies: found, checkedThreads: Object.keys(ids).length};
}

/* ================================ HELPERS ================================= */

function isAllowed_(email) {
  return /^[^\s@,;<>]+@univariety\.com$/i.test(String(email || '').trim());
}
function cleanList_(list) {
  var seen = {};
  return (list || []).map(function (r) {
    if (typeof r === 'string') r = {name: '', email: r};
    return {name: String(r.name || ''), email: String(r.email || '').trim().toLowerCase()};
  }).filter(function (r) {
    if (!r.email || seen[r.email]) return false;
    seen[r.email] = true; return true;
  });
}
function listStr_(list) { return list.map(function (r) { return r.email; }).join(', '); }
function stripQuoted_(text) {
  var lines = String(text || '').split(/\r?\n/), out = [];
  for (var i = 0; i < lines.length; i++) {
    if (/^On .+wrote:\s*$/.test(lines[i]) || /^-{2,}\s*Original Message/i.test(lines[i]) || /^>/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n').trim().slice(0, 4000);
}
function getOrCreateLabel_() {
  return GmailApp.getUserLabelByName(LABEL_NAME) || GmailApp.createLabel(LABEL_NAME);
}
function loggedKeys_() {
  var keys = {}, id = PropertiesService.getScriptProperties().getProperty('LOG_SHEET_ID');
  if (!id) return keys;
  var rows = SpreadsheetApp.openById(id).getSheets()[0].getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (rows[i][1] === 'SENT' && rows[i][2] === 'LIVE' && rows[i][3]) keys[rows[i][3]] = String(rows[i][0]);
  }
  return keys;
}
function logRow_(base, result, subject, iTo, iCc, aTo, aCc, mid, tid, user, err) {
  var id = PropertiesService.getScriptProperties().getProperty('LOG_SHEET_ID');
  if (!id) return;
  SpreadsheetApp.openById(id).getSheets()[0].appendRow([new Date(), result, base.mode, base.key || '', base.invoiceId, base.client,
    subject || '', listStr_(iTo), listStr_(iCc), listStr_(aTo), listStr_(aCc), mid, tid, user, err]);
}
function safeEquals_(a, b) {
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function newSecret_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}
function merge_(a, b) { var o = {}, k; for (k in a) o[k] = a[k]; for (k in b) o[k] = b[k]; return o; }
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
