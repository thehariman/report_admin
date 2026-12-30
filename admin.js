let token = sessionStorage.getItem('adminToken') || '';
let requests = [];
let current;
let previewUrl = '';
let view = 'overview';
let page = 0;
let money = { payments: [], settlements: [] };
let payPage = 0;
let statusFilter = '';
let sort = { key: 'createdAt', dir: -1 };
const selected = new Set();
const PAGE_SIZE = 15;
const DAY = 86400000;
const VIEWS = { overview: 'Overview', requests: 'Requests', payments: 'Payments', settings: 'Settings' };

/* Theme */

function applyTheme(theme) {
  const dark = theme === 'dark';
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('adminTheme', dark ? 'dark' : 'light'); } catch {}
  document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
    btn.replaceChildren(icon(dark ? 'sun' : 'moon'), dark ? 'Light mode' : 'Dark mode');
    btn.setAttribute('aria-pressed', String(dark));
    btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  });
}

document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
  btn.onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

/* Session and data */

async function adminApi(action, payload = {}) {
  try {
    return await api(action, { ...payload, token });
  } catch (err) {
    if (err.message !== 'SESSION_EXPIRED') throw err;
    signedOut();
    showMessage($('#login-message'), 'Your session expired. Sign in again.');
    throw new Error('Your session expired. Sign in again.');
  }
}

function signedIn() {
  $('#login-page').hidden = true;
  $('#app').hidden = false;
  showView('overview');
  load();
}

function signedOut() {
  token = '';
  sessionStorage.removeItem('adminToken');
  requests = [];
  money = { payments: [], settlements: [] };
  selected.clear();
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
  for (const id of ['#rows', '#kpis', '#pay-tiles', '#pay-rows', '#money-timeline', '#detail-fields', '#history']) $(id).replaceChildren();
  $('#app').hidden = true;
  $('#login-page').hidden = false;
}

async function load(quiet) {
  if (!quiet) showMessage($('#list-message'), 'Loading...', 'info');
  try {
    const data = await adminApi('adminList');
    requests = data.requests;
    $('#sheet-link').href = data.sheetUrl;
    // A background refresh must not overwrite settings that are being typed.
    if (!quiet) fillSettings(data.settings);
    showKeyStatus(data.razorpayKeyId);
    $('#synced').textContent = `Updated ${new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`;
    showMessage($('#list-message'), '');
    render();
  } catch (err) {
    if (token) showMessage($('#list-message'), err.message);
  }
}

function showView(name) {
  view = name;
  for (const key of Object.keys(VIEWS)) {
    const tab = $(`[data-view="${key}"]`);
    if (key === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
    $(`#view-${key}`).hidden = key !== name;
  }
  $('#crumb').textContent = VIEWS[name];
  if (name === 'payments') loadPayments();
}

function render() {
  renderOverview();
  renderRequests();
}

/* Overview */

const isOpen = r => r.status === 'PAID' || r.status === 'IN_PROGRESS';

/** Due one working day after payment; Sundays do not count. */
function isOverdue(r) {
  if (!isOpen(r)) return false;
  const due = new Date(new Date(r.paidAt || r.createdAt).getTime() + DAY);
  if (due.getDay() === 0) due.setTime(due.getTime() + DAY);
  return Date.now() > due.getTime();
}

function kpi(label, value, iconName, tag = 'div') {
  return el(tag, { className: 'card kpi' },
    el('span', { className: 'tile-icon' }, icon(iconName)),
    el('span', {}, el('b', {}, String(value)), el('small', {}, label)));
}

const STATUS_ICONS = { '': 'list', PAID: 'clock', IN_PROGRESS: 'report', COMPLETED: 'check', REJECTED: 'file' };
const statusTabs = () => [['', 'All'], ...ADMIN_STATUSES.map(s => [s, STATUS_LABELS[s]])];

function renderOverview() {
  $('#kpis').replaceChildren(...statusTabs().map(([key, label]) => {
    const tile = kpi(label, requests.filter(r => !key || r.status === key).length, STATUS_ICONS[key], 'button');
    tile.type = 'button';
    tile.onclick = () => {
      // Clear the other filters so the list matches the number on the card.
      for (const id of ['#search', '#service-filter', '#date-filter']) $(id).value = '';
      statusFilter = key;
      page = 0;
      renderRequests();
      showView('requests');
    };
    return tile;
  }));
}

/* Requests */

const ADMIN_STATUSES = ['PAID', 'IN_PROGRESS', 'COMPLETED', 'REJECTED'];
const COLUMNS_SHOWN = [['createdAt', 'Request'], ['fullName', 'Student'], ['collegeName', 'College'], ['serviceLabel', 'Service'], ['amount', 'Amount'], ['status', 'Status']];

/** Everything except the status chip, so the chips can show counts for the current search. */
function matching() {
  const q = $('#search').value.trim().toLowerCase();
  const service = $('#service-filter').value;
  const days = Number($('#date-filter').value);
  const since = days ? new Date(new Date().setHours(0, 0, 0, 0) - (days - 1) * DAY) : null;
  return requests.filter(r => (!service || r.serviceLabel === service) && (!since || new Date(r.createdAt) >= since) && (!q ||
    [r.requestId, r.internshipId, r.fullName, r.collegeName, r.email, r.phone, r.paymentId].join(' ').toLowerCase().includes(q)));
}

function filtered() {
  return matching().filter(r => !statusFilter || r.status === statusFilter).sort((a, b) =>
    sort.dir * (sort.key === 'amount' ? a.amount - b.amount : String(a[sort.key]).localeCompare(String(b[sort.key]))));
}

function pager(node, count, at, go) {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const move = (label, to) => {
    const button = el('button', { type: 'button', className: 'secondary small', disabled: to < 0 || to >= pages }, label);
    button.onclick = () => go(to);
    return button;
  };
  node.replaceChildren(el('span', {}, `${count} total, page ${at + 1} of ${pages}`), move('Previous', at - 1), move('Next', at + 1));
}

function renderRequests() {
  const services = [...new Set(requests.map(r => r.serviceLabel))];
  const chosen = $('#service-filter').value;
  $('#service-filter').replaceChildren(el('option', { value: '' }, 'All services'), ...services.map(s => el('option', { value: s }, s)));
  $('#service-filter').value = chosen;

  const base = matching();
  $('#status-chips').replaceChildren(...statusTabs().map(([key, label]) => {
    const count = base.filter(r => !key || r.status === key).length;
    const chip = el('button', { type: 'button', ariaPressed: String(statusFilter === key) }, `${label} (${count})`);
    chip.onclick = () => { statusFilter = key; page = 0; renderRequests(); };
    return chip;
  }));

  const list = filtered();
  page = Math.min(page, Math.max(0, Math.ceil(list.length / PAGE_SIZE) - 1));
  const shown = list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  for (const id of selected) if (!list.some(r => r.requestId === id)) selected.delete(id);

  const all = el('input', { type: 'checkbox', ariaLabel: 'Select all on this page', checked: shown.length > 0 && shown.every(r => selected.has(r.requestId)) });
  all.onchange = () => {
    shown.forEach(r => all.checked ? selected.add(r.requestId) : selected.delete(r.requestId));
    renderRequests();
  };
  $('#head').replaceChildren(el('th', {}, all), ...COLUMNS_SHOWN.map(([key, label]) => {
    const button = el('button', { type: 'button' }, label + (sort.key === key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''));
    button.onclick = () => {
      sort = { key, dir: sort.key === key ? -sort.dir : 1 };
      renderRequests();
    };
    const th = el('th', {}, button);
    if (sort.key === key) th.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
    return th;
  }));

  const rows = shown.map(r => {
    const box = el('input', { type: 'checkbox', ariaLabel: `Select ${r.requestId}`, checked: selected.has(r.requestId) });
    box.onclick = event => event.stopPropagation();
    box.onchange = () => {
      box.checked ? selected.add(r.requestId) : selected.delete(r.requestId);
      renderRequests();
    };
    const boxCell = el('td', {}, box);
    boxCell.onclick = event => event.stopPropagation();
    const row = el('tr', { tabIndex: 0 },
      boxCell,
      el('td', {}, r.requestId, el('small', {}, when(r.createdAt))),
      el('td', {}, r.fullName, el('small', {}, r.internshipId)),
      el('td', {}, r.collegeName, el('small', {}, r.collegeCity)),
      el('td', {}, r.serviceLabel),
      el('td', {}, rupees(r.amount)),
      el('td', {}, badge(r.status), isOverdue(r) ? el('small', {}, 'Overdue') : null));
    row.onclick = () => openDetail(r);
    row.onkeydown = event => { if (event.key === 'Enter' && event.target === row) openDetail(r); };
    return row;
  });
  $('#rows').replaceChildren(...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 7 }, 'No requests match these filters.'))]));

  $('#bulk').hidden = !selected.size;
  $('#bulk-count').textContent = `${selected.size} selected`;
  pager($('#pager'), list.length, page, to => { page = to; renderRequests(); });
}

function exportCsv(name, header, rows) {
  // Leading apostrophe stops spreadsheet programs from running a cell as a formula.
  const cell = v => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const csv = [header.join(','), ...rows.map(row => row.map(v => cell(String(v ?? ''))).join(','))].join('\r\n');
  download(new Blob(['﻿' + csv], { type: 'text/csv' }), name);
}

/* Request drawer */

function link(label, href) {
  return el('a', { className: 'button secondary small', href, target: '_blank', rel: 'noopener' }, label);
}

function clearPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  $('#preview').replaceChildren();
}

async function fileAction(button, r, fileId, then) {
  await busy(button, 'Opening...', async () => {
    try {
      then(await adminApi('adminFile', { requestId: r.requestId, fileId }));
    } catch (err) {
      showMessage($('#detail-message'), err.message);
    }
  });
}

function preview(file) {
  clearPreview();
  if (!/^(application\/pdf|image\/(png|jpeg))$/.test(file.mime)) return saveFile(file);
  previewUrl = URL.createObjectURL(toBlob(file));
  $('#preview').append(file.mime === 'application/pdf'
    ? el('iframe', { src: previewUrl, title: file.name })
    : el('img', { src: previewUrl, alt: file.name }));
}

function openDetail(r) {
  current = r;
  clearPreview();
  $('#detail-title').textContent = r.fullName;
  $('#detail-badges').replaceChildren(badge(r.status), ' ',
    isOverdue(r) ? el('span', { className: 'badge overdue' }, 'Overdue') : '');

  const copy = el('button', { type: 'button', className: 'secondary small' }, 'Copy request ID');
  copy.onclick = () => navigator.clipboard.writeText(r.requestId).then(() => { copy.textContent = 'Copied'; });
  const digits = String(r.phone).replace(/\D/g, '');
  $('#contact').replaceChildren(copy,
    link('Email', `mailto:${encodeURIComponent(r.email)}?subject=${encodeURIComponent(`Your request ${r.requestId}`)}`),
    link('WhatsApp', `https://wa.me/${digits.length === 10 ? '91' : ''}${digits}`),
    link('Call', `tel:${digits}`));

  $('#detail-fields').replaceChildren(...details([
    ['Request ID', r.requestId], ['Service', r.serviceLabel], ['Amount', rupees(r.amount)],
    ['Internship ID', r.internshipId],
    ['College', `${r.collegeName}, ${r.collegeCity}`], ['Department', `${r.department}, ${r.year}`],
    ['Email', r.email], r.collegeEmail && ['College email', r.collegeEmail], ['Mobile', r.phone],
    r.orderId && ['Order ID', r.orderId], r.paymentId && ['Payment ID', r.paymentId],
    ['Submitted', when(r.createdAt)], r.paidAt && ['Paid', when(r.paidAt)]
  ]));

  const delivered = r.deliveryFileIds.split(',').filter(Boolean);
  const files = [
    r.letterFileId && ['Feedback letter', r.letterFileId],
    r.additionalFileId && ['Additional document', r.additionalFileId],
    ...delivered.map((id, i) => [`Delivered file ${i + 1}`, id])
  ].filter(Boolean);
  $('#detail-files').replaceChildren(...(files.length ? files.map(([label, fileId]) => {
    const show = el('button', { type: 'button', className: 'secondary small' }, 'Preview');
    show.onclick = () => fileAction(show, r, fileId, preview);
    const save = el('button', { type: 'button', className: 'secondary small' }, 'Download');
    save.onclick = () => fileAction(save, r, fileId, saveFile);
    return el('div', { className: 'files' }, el('span', { style: 'margin-right:auto' }, label), show, save);
  }) : [el('p', { className: 'muted' }, 'No documents uploaded.')]));

  const form = $('#update-form');
  form.status.replaceChildren(...ADMIN_STATUSES.map(s => el('option', { value: s }, STATUS_LABELS[s])));
  form.status.value = r.status;
  form.studentMessage.value = r.studentMessage;
  form.adminNote.value = r.adminNote;
  $('#deliver').hidden = r.status === 'REJECTED';
  $('#resend').hidden = r.status !== 'COMPLETED' || !delivered.length;
  $('#delivery-file').value = '';

  let history = [];
  try { history = JSON.parse(r.history || '[]'); } catch { /* a hand-edited cell must not break the drawer */ }
  $('#history').replaceChildren(...history.slice().reverse().map(h => el('li', {}, h.text, el('small', {}, when(h.at)))));

  showMessage($('#detail-message'), '');
  if (!$('#detail').open) $('#detail').showModal();
}

async function detailAction(button, label, task) {
  showMessage($('#detail-message'), '');
  await busy(button, label, async () => {
    try {
      const [updated, note] = await task();
      requests = requests.map(r => r.requestId === updated.requestId ? updated : r);
      render();
      openDetail(updated);
      showMessage($('#detail-message'), note, 'success');
    } catch (err) {
      showMessage($('#detail-message'), err.message);
    }
  });
}

/* Payments */

const day = iso => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const sum = (list, key) => Math.round(list.reduce((total, item) => total + item[key], 0) * 100) / 100;
const emptyRow = (columns, text) => el('tr', {}, el('td', { colSpan: columns }, text));

async function loadPayments() {
  showMessage($('#payments-message'), 'Fetching from Razorpay...', 'info');
  try {
    money = await adminApi('adminPayments');
    showMessage($('#payments-message'), money.truncated ? 'Only the most recent records are shown. See the Razorpay dashboard for the rest.' : '', 'info');
    renderPayments();
  } catch (err) {
    if (token) showMessage($('#payments-message'), err.message);
  }
}

function renderPayments() {
  const { payments, settlements } = money;
  $('#pay-tiles').replaceChildren(
    kpi('Collected', rupees(sum(payments, 'amount')), 'money'),
    kpi('Razorpay commission', rupees(sum(payments, 'commission')), 'card'),
    kpi('GST inside commission', rupees(sum(payments, 'gst')), 'file'),
    kpi('You get', rupees(sum(payments, 'net')), 'check'),
    kpi('Awaiting settlement', rupees(sum(payments.filter(p => !p.settlementId), 'net')), 'clock'));
  renderPaymentRows();

  const events = [
    ...payments.map(p => ({ at: p.at, text: `${rupees(p.amount)} paid by ${p.name}`, detail: `${p.requestId}, commission ${rupees(p.commission)}` }))
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
  $('#money-timeline').replaceChildren(...(events.length
    ? events.map(e => el('li', {}, e.text, el('small', {}, `${when(e.at)}, ${e.detail}`)))
    : [el('li', { className: 'muted' }, 'No money has moved yet.')]));
}

function renderPaymentRows() {
  const list = money.payments;
  payPage = Math.min(payPage, Math.max(0, Math.ceil(list.length / PAGE_SIZE) - 1));
  const shown = list.slice(payPage * PAGE_SIZE, (payPage + 1) * PAGE_SIZE);
  $('#pay-rows').replaceChildren(...(shown.length ? shown.map(p => el('tr', {},
    el('td', {}, day(p.at), el('small', {}, p.method)),
    el('td', {}, p.name, el('small', {}, p.requestId)),
    el('td', {}, p.paymentId),
    el('td', {}, rupees(p.amount), p.refunded ? el('small', {}, `Refunded ${rupees(p.refunded)}`) : null),
    el('td', {}, rupees(p.commission), el('small', {}, `GST ${rupees(p.gst)}`)),
    el('td', {}, rupees(p.net)),
    el('td', {}, p.settlementId ? 'Settled' : 'Awaiting', el('small', {}, p.utr ? `UTR ${p.utr}` : p.settlementId))))
    : [emptyRow(7, 'No payments yet.')]));
  pager($('#pay-pager'), list.length, payPage, to => { payPage = to; renderPaymentRows(); });
}

/* Settings */

function fillSettings(settings) {
  for (const input of $('#settings').querySelectorAll('input')) {
    if (input.type === 'checkbox') input.checked = settings[input.name] === 'yes';
    else input.value = settings[input.name] ?? '';
  }
}

function showKeyStatus(keyId) {
  $('#key-status').textContent = keyId
    ? `${keyId.startsWith('rzp_live_') ? 'Live' : 'Test'} mode, ${keyId}`
    : 'Not set. Students cannot pay yet.';
}

/* Events */

$('#login').onsubmit = async event => {
  event.preventDefault();
  const form = event.target;
  showMessage($('#login-message'), '');
  await busy($('button', form), 'Signing in...', async () => {
    try {
      token = (await api('adminLogin', { password: form.password.value })).token;
      sessionStorage.setItem('adminToken', token);
      form.reset();
      signedIn();
    } catch (err) {
      showMessage($('#login-message'), err.message);
    }
  });
};

function setMenuOpen(open) {
  const nav = $('#sidebar-nav');
  const toggle = $('#menu-toggle');
  if (!nav || !toggle) return;
  nav.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  toggle.replaceChildren(icon(open ? 'close' : 'menu'));
}

const menuToggle = $('#menu-toggle');
if (menuToggle) {
  setMenuOpen(false);
  menuToggle.onclick = () => setMenuOpen(!$('#sidebar-nav').classList.contains('open'));
}

document.querySelectorAll('[data-view]').forEach(tab => {
  tab.onclick = () => {
    showView(tab.dataset.view);
    setMenuOpen(false);
  };
});
document.querySelectorAll('[data-close]').forEach(button => { button.onclick = () => button.closest('dialog').close(); });
$('#detail').onclose = clearPreview;
$('#refresh').onclick = event => {
  setMenuOpen(false);
  return busy(event.currentTarget, 'Refreshing...',
    () => Promise.all([load(), view === 'payments' && loadPayments()]));
};
$('#export-payments').onclick = () => {
  const cols = ['at', 'requestId', 'name', 'paymentId', 'method', 'amount', 'commission', 'gst', 'refunded', 'net', 'settlementId', 'utr'];
  exportCsv('interncircle-payments.csv', cols, money.payments.map(p => cols.map(c => p[c])));
};
$('#logout').onclick = async () => {
  await api('adminLogout', { token }).catch(() => {});
  signedOut();
};

for (const id of ['#search', '#service-filter', '#date-filter']) {
  $(id).oninput = () => { page = 0; renderRequests(); };
}
$('#export').onclick = () => {
  const cols = ['requestId', 'createdAt', 'status', 'serviceLabel', 'amount', 'internshipId', 'fullName', 'collegeName',
    'collegeCity', 'department', 'year', 'email', 'phone', 'paymentId', 'paidAt'];
  exportCsv('interncircle-requests.csv', cols, filtered().map(r => cols.map(c => r[c])));
};
$('#bulk-status').append(...['IN_PROGRESS', 'COMPLETED', 'PAID', 'REJECTED'].map(s => el('option', { value: s }, STATUS_LABELS[s])));
$('#bulk-clear').onclick = () => { selected.clear(); renderRequests(); };
$('#bulk-apply').onclick = event => {
  const status = $('#bulk-status').value;
  if (!confirm(`Set ${selected.size} request(s) to "${STATUS_LABELS[status]}"?`)) return;
  busy(event.target, 'Updating...', async () => {
    try {
      const result = await adminApi('adminBulk', { requestIds: [...selected].slice(0, 100), status });
      selected.clear();
      await load(true);
      showMessage($('#list-message'), `${result.changed} updated, ${result.skipped} skipped.`, 'success');
    } catch (err) {
      showMessage($('#list-message'), err.message);
    }
  });
};

$('#update-form').onsubmit = event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  detailAction(event.submitter, 'Saving...', async () =>
    [await adminApi('adminUpdate', { requestId: current.requestId, ...data }), 'Saved.']);
};
$('#send').onclick = event => {
  const file = $('#delivery-file').files[0];
  if (!file) return showMessage($('#detail-message'), 'Choose a file first.');
  if (!confirm(`Send "${file.name}" to ${current.email}?`)) return;
  detailAction(event.target, 'Sending...', async () => {
    const result = await adminApi('adminDeliver', {
      requestId: current.requestId,
      file: await readFile(file),
      studentMessage: $('#update-form').studentMessage.value
    });
    return [result.request, result.emailed
      ? 'Delivered and emailed.'
      : 'Saved, but the email failed. The student can download it from the tracking page.'];
  });
};
$('#resend').onclick = event => detailAction(event.target, 'Sending...', async () =>
  [await adminApi('adminResend', { requestId: current.requestId }), 'Emailed again.']);

$('#settings').onsubmit = async event => {
  event.preventDefault();
  const settings = Object.fromEntries(new FormData(event.target));
  // FormData leaves out unticked boxes, so read them directly.
  for (const box of event.target.querySelectorAll('input[type=checkbox]')) settings[box.name] = box.checked ? 'yes' : 'no';
  showMessage($('#settings-message'), '');
  await busy(event.submitter, 'Saving...', async () => {
    try {
      fillSettings(await adminApi('adminSaveSettings', { settings }));
      showMessage($('#settings-message'), 'Settings saved.', 'success');
    } catch (err) {
      showMessage($('#settings-message'), err.message);
    }
  });
};

$('#keys').onsubmit = async event => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  if (!confirm(`Send all new payments to the Razorpay account of ${data.keyId.trim()}?`)) return;
  showMessage($('#keys-message'), '');
  await busy(event.submitter, 'Checking...', async () => {
    try {
      showKeyStatus((await adminApi('adminSaveKeys', data)).razorpayKeyId);
      form.reset();
      money = null;
      showMessage($('#keys-message'), 'Keys saved. A confirmation email was sent.', 'success');
    } catch (err) {
      showMessage($('#keys-message'), err.message);
    }
  });
};

setInterval(() => {
  if (token && !document.hidden && !document.querySelector('dialog[open]') && !selected.size) load(true);
}, 60000);

if (token) signedIn();

/* Interactive neural network canvas for the login page */
(function initNeuralBg() {
  const canvas = $('#neural-bg');
  const loginPage = $('#login-page');
  if (!canvas || !loginPage) return;
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0;
  let h = 0;
  const nodes = [];
  const mouse = { x: -9999, y: -9999 };
  const COUNT = 52;
  const LINK_DIST = 140;

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);
  loginPage.addEventListener('pointermove', event => {
    mouse.x = event.clientX;
    mouse.y = event.clientY;
  });
  loginPage.addEventListener('pointerleave', () => {
    mouse.x = -9999;
    mouse.y = -9999;
  });

  for (let i = 0; i < COUNT; i++) {
    nodes.push({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.55,
      vy: (Math.random() - 0.5) * 0.55,
      r: 1.4 + Math.random() * 1.8
    });
  }

  function frame() {
    if (!loginPage.hidden) {
      const dark = document.documentElement.dataset.theme === 'dark';
      ctx.clearRect(0, 0, w, h);

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (!reduced) {
          a.x += a.vx;
          a.y += a.vy;
          if (a.x < 0 || a.x > w) a.vx *= -1;
          if (a.y < 0 || a.y > h) a.vy *= -1;
        }
        // Connect nearby nodes
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist < LINK_DIST) {
            const alpha = (1 - dist / LINK_DIST) * (dark ? 0.42 : 0.28);
            ctx.strokeStyle = dark ? `rgba(96, 165, 250, ${alpha})` : `rgba(37, 99, 235, ${alpha})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
        // Connect node to cursor for interactive AI feel
        const mDist = Math.hypot(a.x - mouse.x, a.y - mouse.y);
        if (mDist < LINK_DIST * 1.25) {
          const alpha = (1 - mDist / (LINK_DIST * 1.25)) * 0.7;
          ctx.strokeStyle = `rgba(6, 182, 212, ${alpha})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.stroke();
        }
        // Draw node glow
        ctx.fillStyle = dark ? 'rgba(125, 211, 252, 0.85)' : 'rgba(37, 99, 235, 0.75)';
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (!reduced) requestAnimationFrame(frame);
  }
  frame();
})();
