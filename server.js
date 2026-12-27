// Local preview: node server.js  ->  http://localhost:8123  (admin password: local-admin-pass)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createBackend } = require('./fake-google');

const backend = createBackend();
// Only the website files are served; the backend source in this folder stays private.
const web = new Set(['index.html', 'ic-desk.html', 'style.css', 'common.js', 'app.js', 'admin.js', 'LOGO.png']);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

// Sample paid requests and one settlement, so the admin pages have something to show.
const pdf = { name: 'letter.pdf', data: Buffer.from('%PDF-1.4 sample').toString('base64') };
function seed(fullName, service) {
  const fields = {
    internshipId: 'IC-2026-24C333AE17ADAB83', fullName, collegeName: 'Anna Adarsh College', collegeCity: 'Chennai',
    department: 'B.Sc Computer Science', year: '3rd Year', collegeEmail: '', email: 'student@example.com', phone: '9876543210'
  };
  const { requestId, checkout } = backend.post({ action: 'submit', service, fields, files: { letter: pdf } }).data;
  backend.post({ action: 'verifyPayment', requestId, ...backend.pay(checkout.orderId) });
  return requestId;
}
const done = seed('Priya Raman', 'both');
seed('Arjun Kumar', 'report');
backend.settle();
seed('Meena Sundar', 'seal');
const token = backend.post({ action: 'adminLogin', password: backend.props.ADMIN_PASSWORD }).data.token;
backend.post({ action: 'adminDeliver', token, requestId: done, file: pdf });
let mailsShown = backend.mails.length;

const config = "window.APP_CONFIG = { API_URL: '/api', CHECKOUT_SRC: '/fake-checkout.js' };";
const checkout = `window.Razorpay = function (options) {
  this.open = async () => {
    if (!confirm('LOCAL TEST PAYMENT of Rs. ' + options.amount / 100 + '. OK = pay, Cancel = close.')) return options.modal.ondismiss();
    const p = await (await fetch('/fake-pay?order=' + options.order_id)).json();
    options.handler({ razorpay_payment_id: p.paymentId, razorpay_signature: p.signature });
  };
};`;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (type, body) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };

  if (req.method === 'POST' && url.pathname === '/api') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      send('application/json', JSON.stringify(backend.post(JSON.parse(Buffer.concat(chunks)))));
      backend.mails.slice(mailsShown).forEach(m => console.log(`[mail] ${m.to}: ${m.subject}`));
      mailsShown = backend.mails.length;
    });
    return;
  }
  if (url.pathname === '/config.js') return send('text/javascript', config);
  if (url.pathname === '/fake-checkout.js') return send('text/javascript', checkout);
  if (url.pathname === '/fake-pay') return send('application/json', JSON.stringify(backend.pay(url.searchParams.get('order'))));

  const name = url.pathname === '/' ? 'index.html' : path.basename(url.pathname);
  if (!web.has(name)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(__dirname, name), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    send(types[path.extname(name)] || 'application/octet-stream', data);
  });
}).listen(8123, '127.0.0.1', () => console.log('http://localhost:8123'));
