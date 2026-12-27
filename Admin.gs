var SESSION_SECONDS = 6 * 3600;
var MAX_LOGIN_FAILURES = 10;
var LOGIN_LOCK_SECONDS = 15 * 60;
var ADMIN_STATUSES = ['PAID', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'];

/** Shared by sign-in and key changes, so both count towards the same lockout. */
function checkPassword_(password) {
  var cache = CacheService.getScriptCache();
  var failures = Number(cache.get('loginFailures') || 0);
  if (failures >= MAX_LOGIN_FAILURES) throw userError_('Too many attempts. Try again in 15 minutes.');
  if (!constantTimeEquals_(String(password || ''), prop_('ADMIN_PASSWORD'))) {
    cache.put('loginFailures', String(failures + 1), LOGIN_LOCK_SECONDS);
    throw userError_('Incorrect password.');
  }
  cache.remove('loginFailures');
}

function adminLogin(body) {
  checkPassword_(body.password);
  var cache = CacheService.getScriptCache();
  var token = Utilities.getUuid() + Utilities.getUuid();
  cache.put('session:' + token, '1', SESSION_SECONDS);
  return { token: token };
}

function requireAdmin_(body) {
  var token = String(body.token || '');
  if (!token || token.length > 100 || !CacheService.getScriptCache().get('session:' + token)) {
    throw userError_('SESSION_EXPIRED');
  }
}

function adminLogout(body) {
  requireAdmin_(body);
  CacheService.getScriptCache().remove('session:' + body.token);
  return {};
}

function adminView_(record) {
  var view = {};
  COLUMNS.forEach(function (c) { view[c] = record[c]; });
  view.serviceLabel = SERVICES[record.service] ? SERVICES[record.service].label : record.service;
  return view;
}

function adminList(body) {
  requireAdmin_(body);
  return {
    requests: allRequests_().filter(function (r) { return r.paidAt; }).reverse().map(adminView_),
    settings: settings_(),
    razorpayKeyId: prop_('RAZORPAY_KEY_ID') || '',
    sheetUrl: 'https://docs.google.com/spreadsheets/d/' + prop_('SHEET_ID')
  };
}

function adminRecord_(body) {
  requireAdmin_(body);
  var record = findRequest_(String(body.requestId || ''));
  // Unpaid requests are not shown to the admin and cannot be acted on.
  if (!record || !record.paidAt) throw userError_('Request not found.');
  return record;
}

function adminFile(body) {
  var record = adminRecord_(body);
  var ids = [record.letterFileId, record.additionalFileId].concat(record.deliveryFileIds.split(','));
  if (!body.fileId || ids.indexOf(String(body.fileId)) === -1) throw userError_('File not found.');
  return filePayload_(String(body.fileId));
}

function adminUpdate(body) {
  var record = adminRecord_(body);
  var status = String(body.status || record.status);
  if (ADMIN_STATUSES.indexOf(status) === -1) throw userError_('Invalid status.');
  return adminView_(updateRequest_(record.requestId, function (r) {
    var patch = {
      status: status,
      studentMessage: String(body.studentMessage || '').slice(0, 1000),
      adminNote: String(body.adminNote || '').slice(0, 1000)
    };
    if (status !== r.status) patch.history = logged_(r, 'Status changed to ' + status);
    return patch;
  }));
}

/** Moves several paid requests to one status. */
function adminBulk(body) {
  requireAdmin_(body);
  var status = String(body.status);
  if (ADMIN_STATUSES.indexOf(status) === -1) throw userError_('Invalid status.');
  var ids = Array.isArray(body.requestIds) ? body.requestIds.slice(0, 100) : [];
  var changed = 0;
  ids.forEach(function (id) {
    var applied = false;
    updateRequest_(String(id), function (r) {
      if (!r.paidAt || r.status === status) return null;
      applied = true;
      return { status: status, history: logged_(r, 'Status changed to ' + status) };
    });
    if (applied) changed++;
  });
  return { changed: changed, skipped: ids.length - changed };
}

function sendDelivery_(record, blobs) {
  return sendMail_({
    to: record.email,
    name: 'Team InternCircle',
    subject: 'Your document is ready - ' + record.requestId,
    body: 'Hi ' + record.fullName + ',\n\nYour document for request ' + record.requestId + ' is attached.\n' +
      (record.studentMessage ? '\n' + record.studentMessage + '\n' : '') +
      '\nTeam InternCircle',
    attachments: blobs
  });
}

/** Saves the finished document to Drive, marks the request complete and emails it to the student. */
function adminDeliver(body) {
  var record = adminRecord_(body);
  if (['PAID', 'IN_PROGRESS', 'COMPLETED'].indexOf(record.status) === -1) {
    throw userError_('Only paid requests can be delivered.');
  }
  var blob = decodeFile_(body.file, 'Delivery file');
  var fileId = DriveApp.getFolderById(record.folderId).createFile(blob).getId();
  var updated = updateRequest_(record.requestId, function (r) {
    return {
      status: 'COMPLETED',
      deliveryFileIds: r.deliveryFileIds.split(',').filter(String).concat(fileId).join(','),
      studentMessage: String(body.studentMessage || r.studentMessage).slice(0, 1000),
      history: logged_(r, 'Document delivered')
    };
  });
  var emailed = sendDelivery_(updated, [blob]);
  return { request: adminView_(updated), emailed: emailed };
}

function adminResend(body) {
  var record = adminRecord_(body);
  var ids = record.deliveryFileIds.split(',').filter(String);
  if (record.status !== 'COMPLETED' || !ids.length) throw userError_('Nothing to resend.');
  var emailed = sendDelivery_(record, ids.map(function (id) { return DriveApp.getFileById(id).getBlob(); }));
  if (!emailed) throw userError_('The email could not be sent. The daily limit may be reached.');
  return adminView_(updateRequest_(record.requestId, function (r) {
    return { history: logged_(r, 'Document emailed again') };
  }));
}

function adminSaveSettings(body) {
  requireAdmin_(body);
  var input = body.settings || {};
  var clean = {};
  Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
    var value = String(input[key] === undefined ? '' : input[key]).trim().slice(0, 500);
    if (/^price/.test(key) && !(Number(value) >= 1 && Number(value) <= 100000)) throw userError_('Prices must be between 1 and 100000.');
    if (/^enabled/.test(key) && value !== 'yes' && value !== 'no') throw userError_('Each service must be on or off.');
    if (/Url$/.test(key) && value && !/^https:\/\//.test(value)) throw userError_('Links must start with https://');
    clean[key] = value;
  });
  if (!Object.keys(SERVICES).some(function (k) { return clean[SERVICES[k].enabled] === 'yes'; })) {
    throw userError_('Keep at least one service switched on.');
  }
  withLock_(function () {
    var sheet = spreadsheet_().getSheetByName('Settings');
    var keys = sheet.getDataRange().getValues().map(function (row) { return row[0]; });
    Object.keys(clean).forEach(function (key) {
      var row = keys.indexOf(key) + 1 || sheet.getLastRow() + 1;
      writeRow_(sheet, row, [key, clean[key]]);
    });
  });
  return settings_();
}
