const $ = (selector, root = document) => root.querySelector(selector);

// text/plain keeps this a "simple" request; Apps Script cannot answer CORS preflights.
async function api(action, payload = {}) {
  let body;
  try {
    const response = await fetch(window.APP_CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, action })
    });
    body = await response.json();
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  if (!body.ok) throw new Error(body.error);
  return body.data;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

const ICONS = {
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  user: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c1-4 4-6 8-6s7 2 8 6',
  users: 'M9 5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM2 20c.8-3.5 3.500-5 7-5s6.2 1.500 7 5M16 5a3.500 3.500 0 010 7M18 15c2.200.6 3.500 2.200 4 5',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  check: 'M5 13l4 4L19 7',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6',
  upload: 'M12 16V4M7 9l5-5 5 5M4 17v3h16v-3',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  card: 'M3 6h18v12H3zM3 10h18M7 15h4',
  seal: 'M12 3a6 6 0 100 12 6 6 0 000-12zM9 14l-2 7 5-3 5 3-2-7',
  report: 'M5 4h14v16H5zM9 16v-3M12 16V8M15 16v-5',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.500 3.500 0 100 7 3.500 3.500 0 000-7z',
  clock: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2',
  money: 'M7 5h10M7 9h10M7 5c8 0 8 9 0 9l7 6',
  sun: 'M12 4V2M12 22v-2M4.93 4.93L3.51 3.51M20.49 20.49l-1.42-1.42M4 12H2M22 12h-2M4.93 19.07l-1.42 1.42M20.49 3.51l-1.42 1.42M12 7a5 5 0 100 10 5 5 0 000-10z',
  moon: 'M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6L6 18'
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

document.querySelectorAll('[data-icon]').forEach(node => node.prepend(icon(node.dataset.icon)));

/** A row of connected circles; steps before `current` are ticked. steps: [[label, iconName]] */
function journey(steps, current) {
  return steps.map(([label, name], i) => el('li', {
    className: i < current ? 'done' : i === current ? 'current' : '',
    ariaCurrent: i === current ? 'step' : null
  }, el('span', { className: 'dot' }, icon(i < current ? 'check' : name)), el('span', {}, label)));
}

const details = rows => rows.filter(Boolean).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]);

function readFile(file, maxBytes = 8 * 1024 * 1024) {
  if (file.size > maxBytes) return Promise.reject(new Error(`${file.name} is larger than 8 MB.`));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(',')[1] || '' });
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function toBlob({ mime, data }) {
  return new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: mime });
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const saveFile = file => download(toBlob(file), file.name);

async function busy(button, label, task) {
  const original = [...button.childNodes];
  button.disabled = true;
  button.textContent = label;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.replaceChildren(...original);
  }
}

function showMessage(node, text, kind = 'error') {
  node.textContent = text;
  node.className = `message ${kind}`;
  node.hidden = !text;
}

const STATUS_LABELS = {
  AWAITING_PAYMENT: 'Awaiting payment',
  PAID: 'Paid - in queue',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  REJECTED: 'Rejected'
};

const badge = status => el('span', { className: `badge ${status}` }, STATUS_LABELS[status] || status);
const rupees = amount => `₹${Number(amount).toLocaleString('en-IN')}`;
const when = iso => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/* Seasonal Christmas & New Year theme (set to false to turn off) */
const FESTIVE_THEME = true;
if (FESTIVE_THEME) {
  document.documentElement.classList.add('festive');

  const lights = el('div', { className: 'festive-lights', ariaHidden: 'true' },
    ...Array.from({ length: 18 }, (_, i) => el('span', { className: `bulb bulb-${i % 4}` })));
  document.body.prepend(lights);

  const banner = el('div', { className: 'festive-banner', role: 'note' },
    el('span', {}, '🎄 Merry Christmas & Happy New Year 2027! ✨'),
    el('button', { type: 'button', className: 'festive-close', ariaLabel: 'Dismiss festive banner' }, '×'));
  banner.querySelector('.festive-close').onclick = () => banner.remove();
  document.body.prepend(banner);

  const snow = el('div', { className: 'snowfall', ariaHidden: 'true' },
    ...Array.from({ length: 22 }, (_, i) => {
      const flake = el('span', { className: 'flake' }, i % 3 === 0 ? '❄' : '•');
      flake.style.left = `${(i * 4.7 + (i % 5) * 1.3) % 100}%`;
      flake.style.fontSize = `${10 + (i % 4) * 4}px`;
      flake.style.animationDuration = `${7 + (i % 6) * 1.8}s`;
      flake.style.animationDelay = `${-(i * 0.7)}s`;
      flake.style.opacity = String(0.35 + (i % 4) * 0.14);
      return flake;
    }));
  document.body.append(snow);
}
