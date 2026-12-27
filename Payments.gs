function razorpay_(method, path, payload, keys) {
  keys = keys || { id: prop_('RAZORPAY_KEY_ID'), secret: prop_('RAZORPAY_KEY_SECRET') };
  var options = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      Authorization: 'Basic ' + Utilities.base64Encode(keys.id + ':' + keys.secret)
    }
  };
  if (payload) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  var response = UrlFetchApp.fetch('https://api.razorpay.com/v1' + path, options);
  var code = response.getResponseCode();
  if (code >= 300) throw new Error('Razorpay ' + code + ': ' + response.getContentText());
  return JSON.parse(response.getContentText());
}

/** Creates (once) the Razorpay order for a request and returns what Checkout needs. */
function checkoutFor_(requestId) {
  var record = findRequest_(requestId);
  var paise = Math.round(Number(record.amount) * 100);
  if (!record.orderId) {
    var order = razorpay_('post', '/orders', {
      amount: paise,
      currency: 'INR',
      receipt: requestId,
      payment_capture: 1,
      notes: { requestId: requestId, internshipId: record.internshipId }
    });
    record = updateRequest_(requestId, function (r) {
      return r.orderId ? null : { orderId: order.id };
    }) || findRequest_(requestId);
  }
  return {
    keyId: prop_('RAZORPAY_KEY_ID'),
    orderId: record.orderId,
    amount: paise,
    name: record.fullName,
    email: record.email,
    phone: record.phone,
    description: SERVICES[record.service].label
  };
}

function resumePayment(body) {
  var record = ownedRequest_(body);
  if (record.status !== 'AWAITING_PAYMENT') throw userError_('This request is already paid or closed.');
  if (record.orderId) {
    var paid = null;
    try {
      paid = syncPayment_(record);
    } catch (err) {
      // The order belongs to a Razorpay account that was replaced, so start a new one.
      if (err.message.indexOf('does not exist') === -1) throw err;
      updateRequest_(record.requestId, function () { return { orderId: '' }; });
    }
    if (paid) throw userError_('Payment already received. Refresh the status.');
  }
  return { requestId: record.requestId, checkout: checkoutFor_(record.requestId) };
}

function hmacHex_(message, secret) {
  return Utilities.computeHmacSha256Signature(message, secret).map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function constantTimeEquals_(a, b) {
  var diff = a.length ^ b.length;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length || 0);
  return diff === 0;
}

function verifyPayment(body) {
  var record = findRequest_(String(body.requestId || ''));
  var paymentId = String(body.paymentId || '');
  var signature = String(body.signature || '');
  if (!record || !record.orderId || !paymentId || !signature) throw userError_('Payment could not be verified.');
  // Signed with the stored order ID, never one supplied by the browser.
  var expected = hmacHex_(record.orderId + '|' + paymentId, prop_('RAZORPAY_KEY_SECRET'));
  if (!constantTimeEquals_(expected, signature)) throw userError_('Payment could not be verified.');
  markPaid_(record.requestId, paymentId);
  return { requestId: record.requestId, status: 'PAID' };
}

function markPaid_(requestId, paymentId) {
  var updated = updateRequest_(requestId, function (r) {
    if (r.status !== 'AWAITING_PAYMENT') return null;
    return { status: 'PAID', paymentId: paymentId, paidAt: new Date().toISOString(), history: logged_(r, 'Payment received') };
  });
  if (updated) notifyPaid_(updated);
  return updated;
}

/** Asks Razorpay directly, which covers students who close the tab right after paying. */
function syncPayment_(record) {
  var result = razorpay_('get', '/orders/' + encodeURIComponent(record.orderId) + '/payments');
  var captured = result.items.filter(function (p) {
    return p.status === 'captured' && p.amount === Math.round(Number(record.amount) * 100);
  })[0];
  return captured ? markPaid_(record.requestId, captured.id) : null;
}

/** Replaces the Razorpay keys from the admin console. The secret is never sent back. */
function adminSaveKeys(body) {
  requireAdmin_(body);
  checkPassword_(body.password);
  var keys = { id: String(body.keyId || '').trim(), secret: String(body.keySecret || '').trim() };
  if (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keys.id)) throw userError_('The Key ID should start with rzp_test_ or rzp_live_.');
  if (!/^\S{8,100}$/.test(keys.secret)) throw userError_('Enter the Key Secret.');
  try {
    razorpay_('get', '/payments?count=1', null, keys);
  } catch (err) {
    console.error(err.message);
    throw userError_('Razorpay did not accept these keys. Nothing was changed.');
  }

  // Record anything already paid while the old keys still work.
  if (prop_('RAZORPAY_KEY_ID')) reconcilePayments();
  withLock_(function () {
    var props = PropertiesService.getScriptProperties();
    props.setProperty('RAZORPAY_KEY_ID', keys.id);
    props.setProperty('RAZORPAY_KEY_SECRET', keys.secret);
  });

  var to = [Session.getEffectiveUser().getEmail(), settings_().notifyEmail].filter(function (address, i, all) {
    return address && all.indexOf(address) === i;
  }).join(',');
  sendMail_({
    to: to,
    subject: 'Razorpay keys changed',
    body: 'The Razorpay Key ID in the admin console is now ' + keys.id +
      '.\n\nIf you did not do this, change ADMIN_PASSWORD and the Razorpay keys immediately.'
  });
  return { razorpayKeyId: keys.id };
}

/** Time trigger, every 10 minutes. */
function reconcilePayments() {
  var cutoff = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  allRequests_().filter(function (r) {
    return r.status === 'AWAITING_PAYMENT' && r.orderId && r.createdAt > cutoff;
  }).forEach(function (r) {
    try {
      syncPayment_(r);
    } catch (err) {
      console.error(r.requestId + ': ' + err.message);
    }
  });
}

/** A mail failure (for example the daily quota) must never fail a payment. */
function sendMail_(message) {
  try {
    MailApp.sendEmail(message);
    return true;
  } catch (err) {
    console.error('Mail failed: ' + err.message);
    return false;
  }
}

function notifyPaid_(record) {
  var settings = settings_();
  sendMail_({
    to: record.email,
    name: 'Team InternCircle',
    subject: 'Payment received - ' + record.requestId,
    body: 'Hi ' + record.fullName + ',\n\n' +
      'We received your payment of Rs. ' + record.amount + ' for: ' + SERVICES[record.service].label + '.\n' +
      'Request ID: ' + record.requestId + '\n' +
      'Payment ID: ' + record.paymentId + '\n' +
      'Processing time: ' + settings.processingTime + '\n\n' +
      'Use your Request ID and this email address to track the request.\n\nTeam InternCircle'
  });
  if (settings.notifyEmail) {
    sendMail_({
      to: settings.notifyEmail,
      subject: 'New paid request ' + record.requestId,
      body: record.fullName + ' (' + record.internshipId + ') paid Rs. ' + record.amount + ' for ' + SERVICES[record.service].label + '.'
    });
  }
}

/** Reads every page of a Razorpay list, capped so one call stays within Apps Script limits. */
function razorpayAll_(path, size) {
  var items = [];
  var page = [];
  for (var i = 0; i < 20; i++) {
    var join = path.indexOf('?') === -1 ? '?' : '&';
    page = razorpay_('get', path + join + 'count=' + size + '&skip=' + i * size).items;
    items = items.concat(page);
    if (page.length < size) break;
  }
  return { items: items, truncated: page.length === size };
}

/** Which bank settlement each payment went into, for every month since the first payment (at most 12). */
function settlementByPayment_(since) {
  var map = {};
  var month = new Date(since.getFullYear(), since.getMonth(), 1);
  var earliest = new Date(new Date().getFullYear(), new Date().getMonth() - 11, 1);
  if (month < earliest) month = earliest;
  for (; month <= new Date(); month.setMonth(month.getMonth() + 1)) {
    razorpayAll_('/settlements/recon/combined?year=' + month.getFullYear() + '&month=' + (month.getMonth() + 1), 1000)
      .items.forEach(function (item) {
        if (item.type === 'payment' && item.settled) map[item.entity_id] = { id: item.settlement_id, utr: item.settlement_utr || '' };
      });
  }
  return map;
}

/** Money view: payments made through this portal, Razorpay's charges on them, and bank settlements. */
function adminPayments(body) {
  requireAdmin_(body);
  var byOrder = {};
  var since = null;
  allRequests_().forEach(function (r) {
    if (!r.paidAt || !r.orderId) return;
    byOrder[r.orderId] = r;
    var created = new Date(r.createdAt);
    if (!since || created < since) since = created;
  });

  var payments = [];
  var settlements;
  var truncated = false;
  try {
    settlements = razorpayAll_('/settlements/', 100);
    if (since) {
      var list = razorpayAll_('/payments?from=' + Math.floor(since.getTime() / 1000), 100);
      var settled = settlementByPayment_(since);
      truncated = list.truncated;
      // The Razorpay account may also take other payments; only this portal's orders are shown.
      list.items.forEach(function (p) {
        var record = byOrder[p.order_id];
        if (!record || (p.status !== 'captured' && p.status !== 'refunded')) return;
        var fee = p.fee || 0;
        var refunded = p.amount_refunded || 0;
        var into = settled[p.id];
        payments.push({
          paymentId: p.id,
          requestId: record.requestId,
          name: record.fullName,
          at: new Date(p.created_at * 1000).toISOString(),
          method: p.method || '',
          amount: p.amount / 100,
          commission: fee / 100,
          gst: (p.tax || 0) / 100,
          refunded: refunded / 100,
          net: (p.amount - fee - refunded) / 100,
          settlementId: into ? into.id : '',
          utr: into ? into.utr : ''
        });
      });
    }
  } catch (err) {
    console.error(err.message);
    throw userError_('Could not read from Razorpay. Check the keys in Script properties and try again.');
  }

  return {
    payments: payments.sort(function (a, b) { return b.at.localeCompare(a.at); }),
    settlements: settlements.items.map(function (s) {
      return {
        id: s.id,
        at: new Date(s.created_at * 1000).toISOString(),
        amount: s.amount / 100,
        fees: (s.fees || 0) / 100,
        tax: (s.tax || 0) / 100,
        utr: s.utr || '',
        status: s.status
      };
    }),
    truncated: truncated || settlements.truncated
  };
}
