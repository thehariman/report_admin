var COLUMNS = [
  'requestId', 'createdAt', 'updatedAt', 'status', 'service', 'amount',
  'internshipId', 'fullName', 'collegeName', 'collegeCity', 'department', 'year',
  'collegeEmail', 'email', 'phone',
  'orderId', 'paymentId', 'paidAt',
  'folderId', 'letterFileId', 'additionalFileId', 'deliveryFileIds',
  'studentMessage', 'adminNote', 'history'
];

function spreadsheet_() {
  return SpreadsheetApp.openById(prop_('SHEET_ID'));
}

function initSheets_() {
  var ss = spreadsheet_();
  var requests = ss.getSheetByName('Requests') || ss.insertSheet('Requests');
  writeRow_(requests, 1, COLUMNS);
  requests.setFrozenRows(1);

  var settings = ss.getSheetByName('Settings') || ss.insertSheet('Settings');
  var existing = readSettings_();
  if (!settings.getLastRow()) writeRow_(settings, 1, ['key', 'value']);
  Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
    if (!(key in existing)) writeRow_(settings, settings.getLastRow() + 1, [key, DEFAULT_SETTINGS[key]]);
  });
}

/** Student input must never be evaluated as a spreadsheet formula. */
function safeCell_(value) {
  var text = value === undefined || value === null ? '' : String(value);
  return /^[=+\-@']/.test(text) ? "'" + text : text;
}

function writeRow_(sheet, rowNumber, values) {
  sheet.getRange(rowNumber, 1, 1, values.length).setNumberFormat('@').setValues([values.map(safeCell_)]);
}

function readSettings_() {
  var sheet = spreadsheet_().getSheetByName('Settings');
  var out = {};
  if (!sheet || !sheet.getLastRow()) return out;
  sheet.getDataRange().getValues().slice(1).forEach(function (row) {
    out[row[0]] = String(row[1]);
  });
  return out;
}

function settings_() {
  var merged = {};
  var saved = readSettings_();
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
    merged[k] = k in saved ? saved[k] : DEFAULT_SETTINGS[k];
  });
  return merged;
}

function allRequests_() {
  var values = spreadsheet_().getSheetByName('Requests').getDataRange().getValues();
  return values.slice(1).map(function (row, i) {
    var record = { _row: i + 2 };
    COLUMNS.forEach(function (col, c) {
      record[col] = row[c] === undefined ? '' : String(row[c]);
    });
    return record;
  });
}

function findRequest_(requestId) {
  return allRequests_().filter(function (r) {
    return r.requestId === requestId;
  })[0] || null;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function insertRequest_(record) {
  withLock_(function () {
    var sheet = spreadsheet_().getSheetByName('Requests');
    writeRow_(sheet, sheet.getLastRow() + 1, COLUMNS.map(function (c) { return record[c]; }));
  });
}

/** Returns the record's history with one more entry, as stored in its cell. */
function logged_(record, text) {
  var list = JSON.parse(record.history || '[]');
  list.push({ at: new Date().toISOString(), text: text });
  return JSON.stringify(list.slice(-40));
}

/** `change` receives the freshly read record and returns the fields to update, or null to leave it alone. */
function updateRequest_(requestId, change) {
  return withLock_(function () {
    var record = findRequest_(requestId);
    if (!record) throw userError_('Request not found.');
    var patch = change(record);
    if (!patch) return null;
    Object.keys(patch).forEach(function (k) { record[k] = String(patch[k]); });
    record.updatedAt = new Date().toISOString();
    writeRow_(spreadsheet_().getSheetByName('Requests'), record._row, COLUMNS.map(function (c) { return record[c]; }));
    return record;
  });
}
