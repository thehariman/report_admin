var SERVICES = {
  seal: { label: 'Seal & Signature on Feedback Letter', price: 'priceSeal', enabled: 'enabledSeal', needsLetter: true },
  report: { label: 'Feedback OJT Report Preparation', price: 'priceReport', enabled: 'enabledReport', needsLetter: false },
  both: { label: 'Seal & Signature + OJT Report', price: 'priceBoth', enabled: 'enabledBoth', needsLetter: true }
};

var FIELDS = {
  internshipId: { label: 'Internship ID', required: true, max: 60 },
  fullName: { label: 'Full Name', required: true, max: 100 },
  collegeName: { label: 'College Name', required: true, max: 200 },
  collegeCity: { label: 'College Location (City)', required: true, max: 100 },
  department: { label: 'Department / Branch', required: true, max: 100 },
  year: { label: 'Current Year of Study', required: true, max: 30 },
  collegeEmail: { label: 'College Email ID', required: false, max: 150, email: true },
  email: { label: 'Email', required: true, max: 150, email: true },
  phone: { label: 'Mobile Number', required: true, max: 16, pattern: /^\+?[0-9]{10,15}$/ }
};

var MAX_FILE_BYTES = 8 * 1024 * 1024;
var FILE_TYPES = {
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  png: { mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  jpeg: { mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b] },
  doc: { mime: 'application/msword', magic: [0xd0, 0xcf, 0x11, 0xe0] }
};

var MAX_UNPAID_PER_DAY = 5;

function amountFor_(serviceKey, settings) {
  var key = SERVICES[serviceKey].price;
  var rupees = Number(settings[key]);
  if (!(rupees >= 1)) throw new Error('Invalid price in Settings sheet: ' + key);
  return Math.round(rupees * 100) / 100;
}

function publicConfig() {
  var settings = settings_();
  return {
    services: Object.keys(SERVICES).filter(function (key) {
      return settings[SERVICES[key].enabled] === 'yes';
    }).map(function (key) {
      return { key: key, label: SERVICES[key].label, amount: amountFor_(key, settings), needsLetter: SERVICES[key].needsLetter };
    }),
    sampleReportUrl: settings.sampleReportUrl,
    processingTime: settings.processingTime,
    supportEmail: settings.supportEmail,
    whatsappUrl: settings.whatsappUrl,
    linkedinUrl: settings.linkedinUrl,
    maxFileBytes: MAX_FILE_BYTES
  };
}

function cleanFields_(input) {
  var out = {};
  Object.keys(FIELDS).forEach(function (key) {
    var rule = FIELDS[key];
    var value = String((input && input[key]) || '').trim();
    if (key === 'phone') value = value.replace(/[\s\-()]/g, '');
    if (!value) {
      if (rule.required) throw userError_(rule.label + ' is required.');
    } else if (value.length > rule.max) {
      throw userError_(rule.label + ' is too long.');
    } else if (rule.email && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(value)) {
      throw userError_(rule.label + ' is not a valid email address.');
    } else if (rule.pattern && !rule.pattern.test(value)) {
      throw userError_(rule.label + ' is not valid.');
    }
    out[key] = rule.email ? value.toLowerCase() : value;
  });
  return out;
}

/** Decodes and validates an uploaded file without writing anything to Drive. */
function decodeFile_(file, label) {
  var name = String((file && file.name) || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(-120);
  var ext = name.split('.').pop().toLowerCase();
  var type = Object.prototype.hasOwnProperty.call(FILE_TYPES, ext) ? FILE_TYPES[ext] : null;
  if (!type) throw userError_(label + ' must be a PDF, Word document, JPG or PNG.');
  var data = String(file.data || '');
  if (!data) throw userError_(label + ' is empty.');
  if (data.length > MAX_FILE_BYTES * 4 / 3 + 4) throw userError_(label + ' is larger than 8 MB.');
  var bytes = Utilities.base64Decode(data);
  var matches = type.magic.every(function (b, i) { return (bytes[i] & 0xff) === b; });
  if (!matches) throw userError_(label + ' does not look like a real .' + ext + ' file.');
  return Utilities.newBlob(bytes, type.mime, name);
}

function newRequestId_() {
  var date = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyMMdd');
  return 'REQ-' + date + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
}

function submitRequest(body) {
  var fields = cleanFields_(body.fields);
  var serviceKey = String(body.service);
  if (!Object.prototype.hasOwnProperty.call(SERVICES, serviceKey)) throw userError_('Choose a service.');
  var service = SERVICES[serviceKey];
  var settings = settings_();
  if (settings[service.enabled] !== 'yes') throw userError_('That service is not available right now. Refresh the page and choose another.');

  var files = body.files || {};
  if (service.needsLetter && !files.letter) throw userError_('Upload your Internship Feedback Letter.');
  var letter = files.letter ? decodeFile_(files.letter, 'Feedback letter') : null;
  var additional = files.additional ? decodeFile_(files.additional, 'Additional document') : null;

  var dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  var unpaid = allRequests_().filter(function (r) {
    return r.email === fields.email && r.status === 'AWAITING_PAYMENT' && r.createdAt > dayAgo;
  });
  if (unpaid.length >= MAX_UNPAID_PER_DAY) {
    throw userError_('You have several unpaid requests. Complete one from "Track request" instead of creating another.');
  }

  var requestId = newRequestId_();
  var folder = DriveApp.getFolderById(prop_('FOLDER_ID')).createFolder(requestId);
  var now = new Date().toISOString();
  var record = {
    requestId: requestId,
    createdAt: now,
    updatedAt: now,
    status: 'AWAITING_PAYMENT',
    service: serviceKey,
    amount: amountFor_(serviceKey, settings),
    folderId: folder.getId(),
    history: logged_({}, 'Request submitted'),
    letterFileId: letter ? folder.createFile(letter).getId() : '',
    additionalFileId: additional ? folder.createFile(additional).getId() : ''
  };
  Object.keys(fields).forEach(function (k) { record[k] = fields[k]; });
  insertRequest_(record);

  // The request is already saved, so a gateway outage must not lose it.
  try {
    return { requestId: requestId, checkout: checkoutFor_(requestId) };
  } catch (err) {
    console.error(err.stack || err);
    return { requestId: requestId, checkout: null };
  }
}

/** Returns the request only when both the ID and the email used to create it match. */
function ownedRequest_(body) {
  var id = String(body.requestId || '').trim().toUpperCase();
  var email = String(body.email || '').trim().toLowerCase();
  var record = id && findRequest_(id);
  if (!record || record.email !== email) throw userError_('No request matches that Request ID and email.');
  return record;
}

function deliveryList_(record) {
  return record.deliveryFileIds.split(',').filter(String).map(function (id) {
    return { id: id, name: DriveApp.getFileById(id).getName() };
  });
}

function trackRequest(body) {
  var record = ownedRequest_(body);
  if (record.status === 'AWAITING_PAYMENT' && record.orderId) {
    try {
      record = syncPayment_(record) || record;
    } catch (err) {
      console.error(err.stack || err);
    }
  }
  return {
    requestId: record.requestId,
    status: record.status,
    serviceLabel: SERVICES[record.service].label,
    amount: Number(record.amount),
    createdAt: record.createdAt,
    paymentId: record.paymentId,
    message: record.studentMessage,
    files: record.status === 'COMPLETED' ? deliveryList_(record) : []
  };
}

function filePayload_(fileId) {
  var blob = DriveApp.getFileById(fileId).getBlob();
  return { name: blob.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

function downloadDelivery(body) {
  var record = ownedRequest_(body);
  var allowed = record.status === 'COMPLETED' && record.deliveryFileIds.split(',').indexOf(String(body.fileId)) !== -1;
  if (!allowed || !body.fileId) throw userError_('File not available.');
  return filePayload_(String(body.fileId));
}
