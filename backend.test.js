const test = require('node:test');
const assert = require('node:assert');
const { createBackend } = require('./fake-google');

const pdf = { name: 'letter.pdf', data: Buffer.from('%PDF-1.4 test').toString('base64') };
const fields = {
  internshipId: 'IC123', fullName: '=HYPERLINK("x")', collegeName: 'ABC College', collegeCity: 'Chennai',
  department: 'CSE', year: '3rd Year', collegeEmail: '', email: 'Student@Example.com', phone: '+91 98765 43210'
};
const submit = (b, over = {}) => b.post({ action: 'submit', service: 'both', fields, files: { letter: pdf }, ...over });
const owner = id => ({ requestId: id, email: 'student@example.com' });
const login = b => b.post({ action: 'adminLogin', password: 'local-admin-pass' }).data.token;

test('server decides the price and stores input as text, not formulas', () => {
  const b = createBackend();
  const result = submit(b, { amount: 1 });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.data.checkout.amount, 35000);
  assert.equal(b.sheets.get('Requests').rows[1][7], '=HYPERLINK("x")');
  assert.equal(b.triggers.length, 1);
});

test('invalid submissions are rejected', () => {
  const b = createBackend();
  assert.equal(submit(b, { files: {} }).ok, false);
  assert.equal(submit(b, { service: 'constructor' }).ok, false);
  assert.equal(submit(b, { files: { letter: { name: 'x.pdf', data: Buffer.from('MZ evil').toString('base64') } } }).ok, false);
  assert.equal(submit(b, { fields: { ...fields, email: 'nope' } }).ok, false);
  assert.equal(b.post({ action: 'toString' }).ok, false);
  assert.equal(b.files.size, 0);
});

test('payment needs a valid signature and is recorded once', () => {
  const b = createBackend();
  const { requestId, checkout } = submit(b).data;
  const payment = b.pay(checkout.orderId);
  assert.equal(b.post({ action: 'verifyPayment', requestId, paymentId: payment.paymentId, signature: 'bad' }).ok, false);
  assert.equal(b.post({ action: 'verifyPayment', requestId, ...payment }).data.status, 'PAID');
  b.post({ action: 'verifyPayment', requestId, ...payment });
  assert.equal(b.mails.length, 1);
  assert.equal(b.post({ action: 'pay', ...owner(requestId) }).ok, false);
});

test('payment made after the tab closed is picked up by the timer', () => {
  const b = createBackend();
  const { requestId, checkout } = submit(b).data;
  b.pay(checkout.orderId);
  b.context.reconcilePayments();
  assert.equal(b.post({ action: 'track', ...owner(requestId) }).data.status, 'PAID');
});

test('admin actions require a session and unpaid work cannot be delivered', () => {
  const b = createBackend();
  const { requestId } = submit(b).data;
  assert.equal(b.post({ action: 'adminList' }).error, 'SESSION_EXPIRED');
  assert.equal(b.post({ action: 'adminList', token: 'guess' }).ok, false);
  const token = login(b);
  assert.equal(b.post({ action: 'adminUpdate', token, requestId, status: 'COMPLETED' }).ok, false);
  assert.equal(b.post({ action: 'adminDeliver', token, requestId, file: pdf }).ok, false);
});

test('delivery reaches only the owner of the request', () => {
  const b = createBackend();
  const { requestId, checkout } = submit(b).data;
  b.post({ action: 'verifyPayment', requestId, ...b.pay(checkout.orderId) });
  const token = login(b);
  const delivered = b.post({ action: 'adminDeliver', token, requestId, file: pdf });
  assert.equal(delivered.data.emailed, true, delivered.error);

  const tracked = b.post({ action: 'track', ...owner(requestId) }).data;
  assert.equal(tracked.status, 'COMPLETED');
  const fileId = tracked.files[0].id;
  assert.equal(b.post({ action: 'download', ...owner(requestId), fileId }).data.data, pdf.data);
  assert.equal(b.post({ action: 'download', requestId, email: 'other@example.com', fileId }).ok, false);
  const letterId = delivered.data.request.letterFileId;
  assert.equal(b.post({ action: 'download', ...owner(requestId), fileId: letterId }).ok, false);
});

const paid = (b, over) => {
  const { requestId, checkout } = submit(b, over).data;
  b.post({ action: 'verifyPayment', requestId, ...b.pay(checkout.orderId) });
  return requestId;
};
const allSettings = over => ({
  priceSeal: '150', priceReport: '200', priceBoth: '350', enabledSeal: 'yes', enabledReport: 'yes', enabledBoth: 'yes', ...over
});

test('the admin sees a request only after it is paid', () => {
  const b = createBackend();
  const unpaid = submit(b).data.requestId;
  const done = paid(b);
  const token = login(b);
  const list = b.post({ action: 'adminList', token }).data.requests;
  assert.deepEqual(list.map(r => r.requestId), [done]);
  assert.equal(b.post({ action: 'adminUpdate', token, requestId: unpaid, status: 'PAID' }).error, 'Request not found.');
});

test('services can be switched off and repriced', () => {
  const b = createBackend();
  const token = login(b);
  const save = over => b.post({ action: 'adminSaveSettings', token, settings: allSettings(over) });
  assert.equal(save({ priceSeal: '0' }).ok, false);
  assert.equal(save({ enabledSeal: 'no', enabledReport: 'no', enabledBoth: 'no' }).ok, false);
  const saved = save({ enabledBoth: 'no', priceSeal: '175' });
  assert.equal(saved.ok, true, saved.error);
  const services = b.post({ action: 'config' }).data.services;
  assert.deepEqual(services.map(s => s.amount), [175, 200]);
  assert.equal(submit(b).ok, false);
});

test('payments report covers only portal payments, with commission and settlement', () => {
  const b = createBackend();
  paid(b);
  b.payElsewhere(99900);
  b.settle();
  paid(b, { service: 'seal' });
  assert.equal(b.post({ action: 'adminPayments' }).error, 'SESSION_EXPIRED');
  const report = b.post({ action: 'adminPayments', token: login(b) });
  assert.equal(report.ok, true, report.error);
  const { payments, settlements } = report.data;
  assert.deepEqual(payments.map(p => p.amount).sort(), [150, 350]);
  const both = payments.find(p => p.amount === 350);
  assert.equal(both.commission, 8.26);
  assert.equal(both.gst, 1.26);
  assert.equal(both.net, 341.74);
  assert.equal(both.settlementId, settlements[0].id);
  assert.equal(payments.find(p => p.amount === 150).settlementId, '');
});

test('Razorpay keys are changed only with the password and keys that work', () => {
  const b = createBackend();
  const token = login(b);
  const save = over => b.post({
    action: 'adminSaveKeys', token, password: 'local-admin-pass', keyId: 'rzp_live_new', keySecret: 'new_secret_123', ...over
  });
  assert.equal(save({ token: 'nope' }).error, 'SESSION_EXPIRED');
  assert.equal(save({ password: 'wrong' }).ok, false);
  assert.equal(save({ keyId: 'abc' }).ok, false);
  assert.equal(save({ keySecret: 'bad_secret_123' }).ok, false);
  assert.equal(b.props.RAZORPAY_KEY_ID, 'rzp_test_local');

  const saved = save();
  assert.equal(saved.ok, true, saved.error);
  assert.equal(b.props.RAZORPAY_KEY_SECRET, 'new_secret_123');
  assert.ok(!JSON.stringify([saved, b.post({ action: 'adminList', token })]).includes('new_secret_123'));
  assert.equal(b.mails.at(-1).subject, 'Razorpay keys changed');
});

test('an unpaid request gets a new order after the Razorpay account changes', () => {
  const b = createBackend();
  const { requestId, checkout } = submit(b).data;
  b.orders.clear();
  const again = b.post({ action: 'pay', requestId, email: 'student@example.com' });
  assert.equal(again.ok, true, again.error);
  assert.notEqual(again.data.checkout.orderId, checkout.orderId);
});

test('bulk update skips unpaid requests and resend needs a delivery', () => {
  const b = createBackend();
  const { requestId } = submit(b).data;
  const token = login(b);
  const result = b.post({ action: 'adminBulk', token, requestIds: [requestId], status: 'IN_PROGRESS' }).data;
  assert.deepEqual(result, { changed: 0, skipped: 1 });
  assert.equal(b.post({ action: 'adminResend', token, requestId }).ok, false);
});

test('repeated wrong passwords lock sign-in', () => {
  const b = createBackend();
  for (let i = 0; i < 10; i++) b.post({ action: 'adminLogin', password: 'wrong' });
  assert.equal(b.post({ action: 'adminLogin', password: 'local-admin-pass' }).ok, false);
});
