// In-memory stand-ins for the Apps Script services, so the real backend code runs under Node.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function createBackend() {
  const props = { RAZORPAY_KEY_ID: 'rzp_test_local', RAZORPAY_KEY_SECRET: 'local_secret', ADMIN_PASSWORD: 'local-admin-pass' };
  const cache = new Map();
  const files = new Map();
  const orders = new Map();
  const payments = [];
  const settlements = [];
  const recon = [];
  const mails = [];
  const triggers = [];
  const sheets = new Map();
  let nextId = 1;

  const signed = buffer => Array.from(new Int8Array(buffer));
  const makeBlob = (bytes, type, name) => ({
    getBytes: () => bytes,
    getName: () => name,
    getContentType: () => type
  });

  function makeSheet() {
    const rows = [];
    return {
      rows,
      getLastRow: () => rows.length,
      setFrozenRows() {},
      getMaxRows: () => 1000000,
      insertRowsAfter() {},
      getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
      getRange: (row, col, numRows, numCols) => ({
        setNumberFormat() { return this; },
        clearContent() { rows.splice(row - 1, numRows); },
        setValues(values) {
          if (values[0].length !== numCols) throw new Error('column mismatch');
          values.forEach((v, i) => {
            // Like Sheets: a leading apostrophe is consumed, a bare "=" would become a formula.
            rows[row - 1 + i] = v.map(cell => {
              if (cell.startsWith('=')) throw new Error('formula written to sheet: ' + cell);
              return cell.startsWith("'") ? cell.slice(1) : cell;
            });
          });
        }
      })
    };
  }

  const spreadsheet = {
    getId: () => 'sheet1',
    getSheetByName: name => sheets.get(name) || null,
    insertSheet: name => sheets.set(name, makeSheet()).get(name)
  };

  function makeFolder(id) {
    return {
      getId: () => id,
      createFolder: () => makeFolder('folder' + nextId++),
      createFile(blob) {
        const fileId = 'file' + nextId++;
        files.set(fileId, blob);
        return { getId: () => fileId };
      }
    };
  }

  function razorpayFetch(url, options) {
    const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
    const { pathname, searchParams } = new URL(url);
    const route = pathname.replace('/v1', '');
    const secret = Buffer.from(options.headers.Authorization.split(' ')[1], 'base64').toString().split(':')[1];
    if (secret.startsWith('bad')) return reply(401, { error: 'Authentication failed' });
    const page = list => {
      const skip = Number(searchParams.get('skip') || 0);
      return reply(200, { items: list.slice(skip, skip + Number(searchParams.get('count') || 10)) });
    };
    if (route === '/payments') return page(payments.filter(p => p.created_at >= Number(searchParams.get('from') || 0)));
    if (route === '/settlements/') return page(settlements);
    if (route === '/settlements/recon/combined') {
      const month = new Date(Number(searchParams.get('year')), Number(searchParams.get('month')) - 1).getMonth();
      return page(recon.filter(r => new Date(r.settled_at * 1000).getMonth() === month));
    }
    if (route === '/orders' && options.method === 'post') {
      const order = { id: 'order_' + nextId++, amount: JSON.parse(options.payload).amount, payments: [] };
      orders.set(order.id, order);
      return reply(200, order);
    }
    const match = route.match(/^\/orders\/([^/]+)\/payments$/);
    if (match && orders.has(match[1])) return reply(200, { items: orders.get(match[1]).payments });
    return reply(400, { error: 'The id provided does not exist' });
  }

  const context = {
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    console: { log() {}, error() {} },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } })
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => (cache.has(k) && cache.get(k).until > Date.now() ? cache.get(k).value : null),
        put: (k, value, seconds = 600) => cache.set(k, { value, until: Date.now() + seconds * 1000 }),
        remove: k => cache.delete(k)
      })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { create: () => spreadsheet, openById: () => spreadsheet, flush() {} },
    DriveApp: {
      createFolder: () => makeFolder('root'),
      getFolderById: makeFolder,
      getFileById: id => ({ getName: () => files.get(id).getName(), getBlob: () => files.get(id) })
    },
    ScriptApp: {
      getProjectTriggers: () => triggers,
      newTrigger: name => ({
        timeBased: () => ({ everyMinutes: () => ({ create: () => triggers.push({ getHandlerFunction: () => name }) }) })
      })
    },
    MailApp: { sendEmail: m => mails.push(m), getRemainingDailyQuota: () => 100 - mails.length },
    UrlFetchApp: { fetch: razorpayFetch },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: text => ({ setMimeType() { return this; }, getContent: () => text })
    },
    Utilities: {
      base64Decode: s => signed(Buffer.from(s, 'base64')),
      base64Encode: v => Buffer.from(v).toString('base64'),
      newBlob: makeBlob,
      getUuid: () => crypto.randomUUID(),
      formatDate: date => date.toISOString().slice(2, 10).replace(/-/g, ''),
      computeHmacSha256Signature: (msg, key) => signed(crypto.createHmac('sha256', key).update(msg).digest())
    }
  };
  vm.createContext(context);
  const dir = __dirname;
  for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.gs'))) {
    vm.runInContext(fs.readFileSync(path.join(dir, name), 'utf8'), context, { filename: name });
  }
  context.setup();

  const post = body => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

  function record(orderId, amount) {
    const fee = Math.round(amount * 0.0236);
    const payment = {
      id: 'pay_' + nextId++, order_id: orderId, status: 'captured', amount, method: 'upi',
      fee, tax: fee - Math.round(fee / 1.18), amount_refunded: 0, created_at: Math.floor(Date.now() / 1000)
    };
    payments.push(payment);
    return payment;
  }

  /** Simulates the student paying: records a captured payment and returns what Checkout would. */
  function pay(orderId) {
    const order = orders.get(orderId);
    const payment = record(orderId, order.amount);
    order.payments.push(payment);
    const signature = crypto.createHmac('sha256', props.RAZORPAY_KEY_SECRET).update(`${orderId}|${payment.id}`).digest('hex');
    return { paymentId: payment.id, signature };
  }

  /** A payment the same Razorpay account took outside this portal. */
  const payElsewhere = amount => record('order_elsewhere', amount);

  /** Moves every unsettled payment into one bank settlement. */
  function settle() {
    const due = payments.filter(p => !recon.some(r => r.entity_id === p.id));
    const id = 'setl_' + nextId++;
    const now = Math.floor(Date.now() / 1000);
    settlements.unshift({
      id, amount: due.reduce((sum, p) => sum + p.amount - p.fee, 0), status: 'processed', fees: 0, tax: 0,
      utr: 'UTR' + nextId++, created_at: now
    });
    for (const p of due) {
      recon.push({ entity_id: p.id, type: 'payment', settled: true, settled_at: now, settlement_id: id, settlement_utr: settlements[0].utr });
    }
  }

  return { post, pay, payElsewhere, settle, orders, context, mails, files, sheets, triggers, props };
}

module.exports = { createBackend };
