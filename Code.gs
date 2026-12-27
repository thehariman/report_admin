var DEFAULT_SETTINGS = {
  priceSeal: '150',
  priceReport: '200',
  priceBoth: '350',
  enabledSeal: 'yes',
  enabledReport: 'yes',
  enabledBoth: 'yes',
  sampleReportUrl: 'https://drive.google.com/open?id=1hDmBYyxXdumC7YcbobyC8Tj4jJTudLNa',
  processingTime: '1 Working Day',
  notifyEmail: '',
  supportEmail: '',
  whatsappUrl: '',
  linkedinUrl: ''
};

// A function, because files load one by one and these live in later files.
function actions_() {
  return {
    config: publicConfig,
    submit: submitRequest,
    verifyPayment: verifyPayment,
    pay: resumePayment,
    track: trackRequest,
    download: downloadDelivery,
    adminLogin: adminLogin,
    adminList: adminList,
    adminPayments: adminPayments,
    adminFile: adminFile,
    adminUpdate: adminUpdate,
    adminDeliver: adminDeliver,
    adminLogout: adminLogout,
    adminBulk: adminBulk,
    adminResend: adminResend,
    adminSaveSettings: adminSaveSettings,
    adminSaveKeys: adminSaveKeys
  };
}

function doGet() {
  return json_({ ok: true, data: { service: 'InternCircle API' } });
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var actions = actions_();
    var action = Object.prototype.hasOwnProperty.call(actions, body.action) ? actions[body.action] : null;
    if (!action) throw userError_('Unknown action.');
    return json_({ ok: true, data: action(body) });
  } catch (err) {
    if (!err.isUserError) console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: err.isUserError ? err.message : 'Something went wrong. Please try again.' });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function userError_(message) {
  var err = new Error(message);
  err.isUserError = true;
  return err;
}

function prop_(name) {
  return PropertiesService.getScriptProperties().getProperty(name);
}

/** Run once from the Apps Script editor. Safe to run again. */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var missing = ['ADMIN_PASSWORD'].filter(function (k) {
    return !props.getProperty(k);
  });
  if (missing.length) throw new Error('Add these in Project Settings > Script properties first: ' + missing.join(', '));
  if (props.getProperty('ADMIN_PASSWORD').length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters.');

  if (!props.getProperty('SHEET_ID')) {
    props.setProperty('SHEET_ID', SpreadsheetApp.create('InternCircle Requests').getId());
  }
  if (!props.getProperty('FOLDER_ID')) {
    props.setProperty('FOLDER_ID', DriveApp.createFolder('InternCircle Uploads').getId());
  }
  initSheets_();

  var scheduled = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'reconcilePayments';
  });
  if (!scheduled) ScriptApp.newTrigger('reconcilePayments').timeBased().everyMinutes(10).create();

  console.log('Sheet: https://docs.google.com/spreadsheets/d/' + props.getProperty('SHEET_ID'));
  console.log('Drive folder: https://drive.google.com/drive/folders/' + props.getProperty('FOLDER_ID'));
}
