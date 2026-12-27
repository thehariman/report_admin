# InternCircle request system - setup

Everything is in this one folder.

| Files | What they are | Where they go |
|---|---|---|
| `index.html`, `app.js` | Student portal | Website |
| `admin.html`, `admin.js` | Admin console | Website |
| `style.css`, `common.js`, `config.js`, `LOGO.png` | Shared by both pages | Website |
| `Code.gs`, `Db.gs`, `Student.gs`, `Payments.gs`, `Admin.gs`, `appsscript.json` | API, payments, emails | Google Apps Script |
| `server.js`, `fake-google.js`, `backend.test.js` | Local preview and tests | Your computer only |

Data goes to a Google Sheet, files go to a private Google Drive folder. Both are created automatically.

## 1. Razorpay keys
Razorpay Dashboard > Account & Settings > API Keys > generate a **Test** key first. Copy the Key ID and Key Secret.

## 2. Backend (Apps Script)
1. Sign in to the Google account that should own the data. Open https://script.google.com and create a project.
2. In Project Settings, tick "Show appsscript.json manifest file in editor".
3. Create the files `Code`, `Db`, `Student`, `Payments`, `Admin` and paste in the matching `.gs` files. Replace `appsscript.json` with the one here.
4. Project Settings > Script properties, add `ADMIN_PASSWORD` (10+ characters, not used anywhere else).
   The Razorpay keys are added later in the admin console (or here, as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`).
5. In the editor choose the function `setup` and click Run. Approve the permissions. The log shows the Sheet and Drive folder links.
6. Deploy > New deployment > Web app. Execute as **Me**, access **Anyone**. Copy the URL ending in `/exec`.

After editing backend code later: Deploy > Manage deployments > edit > Version: New version. The URL stays the same.

## 3. Website
1. Put the `/exec` URL into `config.js`.
2. Upload only these files to Netlify, Vercel, Cloudflare Pages, GitHub Pages or your own domain (HTTPS): `index.html`, `admin.html`, `style.css`, `common.js`, `app.js`, `admin.js`, `config.js`, `LOGO.png`.
3. Student link: `https://your-site/` - Admin link: `https://your-site/admin.html`
4. Sign in to the admin console > Settings > Razorpay keys, paste the test Key ID and Key Secret, and save.

## 4. Go live
1. Make one test payment with the test key (Razorpay's test cards/UPI) and check the Sheet, the Drive folder and the email.
2. In Razorpay, add your website address under website/app details and get it approved for live payments.
3. In Payment settings, set capture to **automatic**.
4. In the admin console > Settings > Razorpay keys, save the **Live** key and secret.

## Changing prices and text
Admin console > Settings: which services are offered (tick or untick) and the price of each, processing time, sample report link, notification and support emails, WhatsApp and LinkedIn links. Changes apply immediately.

## Payments page
Admin console > Payments reads live from Razorpay: payments made through this portal, the commission and GST Razorpay charged, your bank settlements and a timeline. Settlements cover your whole Razorpay account. With test keys the settlement list is usually empty.

A request appears in the admin console only after its payment succeeds. The portal is not connected to the InternCircle database, so check the registered email and internship ID yourself.

## Good to know
- A Gmail account can send about 100 emails a day from Apps Script. Each paid request uses 1-3. Google Workspace allows more.
- If a student pays and closes the tab, a timer confirms the payment within about 10 minutes.
- Do not reorder or rename columns in the Sheet.
- Refunds are done in the Razorpay dashboard; then set the request to Rejected.

## Local preview
```bash
node server.js
```
Open http://localhost:8123 (admin: `/admin.html`, password `local-admin-pass`). Nothing real is stored or charged. It starts with a few sample requests; sent emails are listed in the server window.

```bash
node --test backend.test.js
```
