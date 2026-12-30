const form = $('#request-form');
const steps = [...form.querySelectorAll('fieldset')];
const STEPS = [['Details', 'user'], ['Service', 'layers'], ['Documents', 'file'], ['Pay', 'card'], ['Done', 'check']];
const SERVICE_INFO = {
  seal: ['seal', 'Your feedback letter, signed and sealed.'],
  report: ['report', 'We prepare your feedback OJT report.'],
  both: ['layers', 'Signed letter and prepared report together.']
};
let config;
let step = 0;

const selectedService = () => config.services.find(s => s.key === new FormData(form).get('service'));
const showJourney = current => $('#journey').replaceChildren(...journey(STEPS, current));

const noticeModal = $('#notice-modal');
if (noticeModal) {
  $('#notice-ok').onclick = () => noticeModal.close();
  noticeModal.showModal();
}

function showStep(n) {
  step = n;
  showJourney(n);
  steps.forEach((f, i) => { f.hidden = i !== n; });
  $('#back').hidden = n === 0;
  if (n === 2) $('#letter-required').textContent = selectedService().needsLetter ? '*' : '(optional)';
  if (n === 3) renderReview();
  $('#next').textContent = n === 3 ? `Pay ${rupees(selectedService().amount)}` : 'Continue';
  showMessage($('#form-message'), '');
}

function greet(name) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  $('#greeting').textContent = words.length ? `Welcome, ${words[0]}.` : 'Feedback letter and OJT report';
  $('#chip-name').textContent = name;
  $('#chip-initials').textContent = words.slice(0, 2).map(w => w[0]).join('').toUpperCase();
  $('#student-chip').hidden = !words.length;
}
form.elements.fullName.onchange = event => greet(event.target.value);

for (const input of form.querySelectorAll('.drop input')) {
  input.onchange = () => {
    const file = input.files[0];
    input.closest('.drop').classList.toggle('filled', Boolean(file));
    $('.file-name', input.closest('.drop')).textContent = file ? file.name : 'Click or drop a file here';
  };
}

/* Steps and payment */

function renderReview() {
  const data = new FormData(form);
  $('#review').replaceChildren(...details([
    ['Internship ID', data.get('internshipId')],
    ['Name', data.get('fullName')],
    ['College', `${data.get('collegeName')}, ${data.get('collegeCity')}`],
    ['Department', `${data.get('department')}, ${data.get('year')}`],
    ['Email', data.get('email')],
    ['Mobile', data.get('phone')],
    ['Documents', [form.letter.files[0], form.additional.files[0]].filter(Boolean).map(f => f.name).join(', ') || 'None'],
    ['Service', selectedService().label],
    ['Amount', rupees(selectedService().amount)]
  ]));
}

function stepError() {
  const invalid = [...steps[step].querySelectorAll('input, select')].find(i => !i.checkValidity());
  if (invalid) {
    invalid.focus();
    const label = invalid.closest('label').firstChild.textContent.replace('*', '').trim();
    return `${label}: ${invalid.validationMessage}`;
  }
  if (step === 1 && !selectedService()) return 'Choose a service.';
  if (step === 2) {
    if (selectedService().needsLetter && !form.letter.files[0]) return 'Upload your Internship Feedback Letter.';
    const big = [form.letter.files[0], form.additional.files[0]].find(f => f && f.size > config.maxFileBytes);
    if (big) return `${big.name} is larger than 8 MB.`;
  }
  if (step === 3 && !$('#confirm').checked) return 'Please tick the confirmation box.';
  return '';
}

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = el('script', { src: window.APP_CONFIG.CHECKOUT_SRC });
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error('Could not load the payment window.')); };
    document.head.append(script);
  });
}

/** Resolves true once the server has verified the payment, false if the student closed the window. */
async function payNow(requestId, checkout) {
  await loadCheckout();
  return new Promise((resolve, reject) => {
    new window.Razorpay({
      key: checkout.keyId,
      order_id: checkout.orderId,
      amount: checkout.amount,
      currency: 'INR',
      name: 'InternCircle',
      description: checkout.description,
      prefill: { name: checkout.name, email: checkout.email, contact: checkout.phone },
      notes: { requestId },
      theme: { color: '#2563eb' },
      handler: response => api('verifyPayment', {
        requestId,
        paymentId: response.razorpay_payment_id,
        signature: response.razorpay_signature
      }).then(() => resolve(true), reject),
      modal: { ondismiss: () => resolve(false) }
    }).open();
  });
}

/* Confirmation */

/** A PNG copy of the pass, for students who would rather save than screenshot. */
async function downloadSlip(info) {
  const canvas = el('canvas', { width: 900, height: 620 });
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 900, 620);
  const logo = await new Promise(resolve => {
    const image = el('img', { src: 'LOGO.png' });
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
  });
  if (logo) g.drawImage(logo, 250, 24, 400, 400 * logo.naturalHeight / logo.naturalWidth);
  g.fillStyle = '#082a55';
  g.fillRect(0, 170, 900, 130);
  g.textAlign = 'center';
  g.fillStyle = '#fff';
  g.font = '22px Segoe UI, sans-serif';
  g.fillText('Request ID', 450, 212);
  g.font = 'bold 46px Segoe UI, sans-serif';
  g.fillText(info.requestId, 450, 268);
  g.textAlign = 'left';
  info.rows.forEach(([label, value], i) => {
    g.fillStyle = '#5f7092';
    g.font = '22px Segoe UI, sans-serif';
    g.fillText(label, 70, 360 + i * 46);
    g.fillStyle = '#0c1c36';
    g.fillText(String(value), 300, 360 + i * 46, 540);
  });
  canvas.toBlob(blob => download(blob, `${info.requestId}.png`));
}

function banner(kind, url, title, label) {
  if (!/^https:\/\//.test(url || '')) return null;
  return el('div', { className: `banner ${kind}` }, el('h3', {}, title),
    el('a', { className: 'button', href: url, target: '_blank', rel: 'noopener' }, label));
}

function showResult(info, paid, problem) {
  const rows = [
    ['Name', info.name],
    ['Service', info.service.label],
    ['Amount', rupees(info.service.amount)],
    ['Payment', paid ? 'Received' : 'Pending'],
    ['Submitted', when(new Date().toISOString())]
  ];
  const copy = el('button', { type: 'button', className: 'small' }, 'Copy ID');
  copy.onclick = () => navigator.clipboard.writeText(info.requestId).then(
    () => { copy.textContent = 'Copied'; },
    () => { copy.textContent = 'Select the ID and copy it'; });

  const slip = el('button', { type: 'button', className: 'secondary' }, 'Download slip');
  slip.onclick = () => downloadSlip({ requestId: info.requestId, rows });
  const track = el('button', { type: 'button' }, paid ? 'Track this request' : 'Retry payment');
  track.onclick = () => {
    $('#track-form').requestId.value = info.requestId;
    $('#track-form').email.value = info.email;
    showTab('track');
    $('#track-form').requestSubmit();
  };

  const note = paid
    ? `We will verify your details and process your request within ${config.processingTime}.`
    : `${problem || 'The payment was not completed.'} If money was deducted, do not pay again. Check the status in a few minutes.`;

  $('#result').replaceChildren(...[
    el('div', { className: 'pass' },
      el('div', { className: 'pass-top' },
        el('h2', {}, paid ? 'Payment successful' : 'Request saved, payment pending'),
        el('p', {}, note),
        el('span', { className: 'pass-id' }, info.requestId),
        copy),
      el('div', { className: 'pass-body' },
        el('div', { className: 'screenshot' }, icon('camera'),
          el('div', {}, el('b', {}, 'Take a screenshot of this page for tracking'),
            'You need this Request ID and your email to check status and download your document.')),
        el('dl', {}, ...details(rows)),
        el('div', { className: 'actions' }, slip, track))),
    banner('whatsapp', config.whatsappUrl, 'Get internship updates on WhatsApp', 'Join community'),
    banner('linkedin', config.linkedinUrl, 'Follow InternCircle on LinkedIn', 'Follow us')
  ].filter(Boolean));
  $('#result').className = 'result';
  form.hidden = true;
  $('#hero').hidden = true;
  $('#result').hidden = false;
  showJourney(paid ? 5 : 3);
  window.scrollTo(0, 0);
}

$('#back').onclick = () => showStep(step - 1);

form.onsubmit = async event => {
  event.preventDefault();
  const error = stepError();
  if (error) return showMessage($('#form-message'), error);
  if (step < 3) return showStep(step + 1);

  await busy($('#next'), 'Please wait...', async () => {
    let info;
    const data = new FormData(form);
    $('#back').disabled = true;
    try {
      const files = {};
      for (const name of ['letter', 'additional']) {
        const file = form[name].files[0];
        if (file) files[name] = await readFile(file, config.maxFileBytes);
      }
      showMessage($('#form-message'), 'Uploading your details...', 'info');
      const fields = Object.fromEntries([...data].filter(([, v]) => typeof v === 'string'));
      const result = await api('submit', { fields, service: data.get('service'), files });
      info = { requestId: result.requestId, email: data.get('email').trim(), name: data.get('fullName'), service: selectedService() };
      if (!result.checkout) return showResult(info, false, 'The payment gateway is unavailable right now.');
      showMessage($('#form-message'), '');
      showResult(info, await payNow(info.requestId, result.checkout));
    } catch (err) {
      if (info) showResult(info, false, err.message);
      else showMessage($('#form-message'), err.message);
    } finally {
      $('#back').disabled = false;
    }
  });
};

/* Tracking */

function showTab(name) {
  for (const tab of ['new', 'track']) {
    if (tab === name) $(`#tab-${tab}`).setAttribute('aria-current', 'page');
    else $(`#tab-${tab}`).removeAttribute('aria-current');
    $(`#view-${tab}`).hidden = tab !== name;
  }
  $('#crumb').textContent = name === 'new' ? 'New request' : 'Track request';
}
$('#tab-new').onclick = () => {
  if (form.hidden) location.reload();
  else showTab('new');
};
$('#tab-track').onclick = () => showTab('track');

async function refreshStatus(requestId, email) {
  const r = await api('track', { requestId, email });
  const actions = el('div', { className: 'files' });
  if (r.status === 'AWAITING_PAYMENT') {
    const pay = el('button', { type: 'button' }, `Pay ${rupees(r.amount)}`);
    pay.onclick = () => busy(pay, 'Please wait...', async () => {
      try {
        const { checkout } = await api('pay', { requestId, email });
        await payNow(requestId, checkout);
        await refreshStatus(requestId, email);
      } catch (err) {
        showMessage($('#track-message'), err.message);
      }
    });
    actions.append(pay);
  }
  for (const file of r.files) {
    const button = el('button', { type: 'button' }, icon('download'), file.name);
    button.onclick = () => busy(button, 'Downloading...', async () => {
      try {
        saveFile(await api('download', { requestId, email, fileId: file.id }));
      } catch (err) {
        showMessage($('#track-message'), err.message);
      }
    });
    actions.append(button);
  }

  const stage = { AWAITING_PAYMENT: 1, PAID: 2, IN_PROGRESS: 2, COMPLETED: 4 }[r.status];
  const progress = stage === undefined ? null : el('ol', { className: 'journey' },
    ...journey([['Submitted', 'file'], ['Paid', 'card'], ['In progress', 'clock'], ['Completed', 'check']], stage));
  if (progress) progress.style.marginBottom = '24px';

  $('#track-result').replaceChildren(...[
    el('div', { className: 'card-head' }, el('h2', {}, r.requestId), badge(r.status)),
    progress,
    el('dl', {}, ...details([
      ['Service', r.serviceLabel],
      ['Amount', rupees(r.amount)],
      ['Submitted', when(r.createdAt)],
      r.paymentId && ['Payment ID', r.paymentId],
      r.message && ['Message', r.message]
    ])),
    actions
  ].filter(Boolean));
  $('#track-result').hidden = false;
}

$('#track-form').onsubmit = async event => {
  event.preventDefault();
  const data = new FormData(event.target);
  showMessage($('#track-message'), '');
  $('#track-result').hidden = true;
  await busy($('#track-form button'), 'Checking...', async () => {
    try {
      await refreshStatus(data.get('requestId').trim(), data.get('email').trim());
    } catch (err) {
      showMessage($('#track-message'), err.message);
    }
  });
};

// Staff entry: five quick taps on the logo. Not a security measure; the password is.
let logoTaps = [];
$('.brand').onclick = event => {
  event.preventDefault();
  logoTaps = [...logoTaps.filter(time => Date.now() - time < 3000), Date.now()];
  if (logoTaps.length >= 5) location.href = 'ic-desk.html';
};

(async () => {
  showJourney(0);
  $('#next').disabled = true;
  $('#back').hidden = true;
  showMessage($('#form-message'), 'Loading...', 'info');
  try {
    config = await api('config');
  } catch (err) {
    return showMessage($('#form-message'), err.message);
  }
  $('#services').replaceChildren(...config.services.map(s => {
    const [iconName, description] = SERVICE_INFO[s.key];
    return el('label', { className: 'option' },
      el('input', { type: 'radio', name: 'service', value: s.key }),
      el('span', { className: 'tile-icon' }, icon(iconName)),
      el('span', {}, el('b', {}, s.label), el('small', {}, description)),
      el('span', { className: 'price' }, rupees(s.amount)));
  }));
  if (/^https:\/\//.test(config.sampleReportUrl)) $('#sample-link').href = config.sampleReportUrl;
  else $('#sample-link').hidden = true;
  $('#processing').textContent = config.processingTime;
  if (config.supportEmail) {
    Object.assign($('#support a'), { textContent: config.supportEmail, href: `mailto:${config.supportEmail}` });
    $('#support').hidden = false;
  }
  $('#next').disabled = false;
  showStep(0);
})();
