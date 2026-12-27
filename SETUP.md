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

## Before you start
- A Google account that will own the data (the Sheet, the Drive folder and the outgoing emails).
- A Razorpay account.
- Somewhere to host the website over HTTPS: Netlify, Vercel, Cloudflare Pages, GitHub Pages or your own domain.

Follow steps 1-5 in order.

## 1. Razorpay test keys
Razorpay Dashboard > switch to **Test mode** > Account & Settings > API Keys > generate. Copy the Key ID and Key Secret; the secret is shown only once.

## 2. Backend (Apps Script)
1. Sign in to the Google account that should own the data. Open https://script.google.com and create a project.
2. In Project Settings, tick "Show appsscript.json manifest file in editor".
3. Create the script files `Code`, `Db`, `Student`, `Payments`, `Admin` (the editor adds `.gs` itself) and paste in the matching files. Replace the contents of `appsscript.json` with the one here.
4. Project Settings > Script properties, add `ADMIN_PASSWORD` (10+ characters, not used anywhere else).
5. In the editor choose the function `setup` and click Run. Approve the permissions. If Google says the app is unverified, this is your own script: Advanced > Go to the project. The log shows the Sheet and Drive folder links.
6. Deploy > New deployment > Web app. Execute as **Me**, access **Anyone**. Copy the URL ending in `/exec`.

## 3. Website
1. In `config.js`, replace `PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE` with the `/exec` URL.
2. Upload only these files: `index.html`, `admin.html`, `style.css`, `common.js`, `app.js`, `admin.js`, `config.js`, `LOGO.png`.
3. Student link: `https://your-site/` - Admin link: `https://your-site/admin.html`

## 4. First sign-in
Open the admin link and sign in with `ADMIN_PASSWORD`, then go to **Settings**.

1. **Razorpay keys:** paste the test Key ID and Key Secret, enter your admin password and click "Check and save keys". Students cannot pay until this is done.
2. Tick the services you offer and set each price.
3. Set "Email me new paid requests at" and the support email. Both are empty at first.
4. Check the processing time and sample report link, and add the WhatsApp and LinkedIn links if you want them.
5. Click "Save settings". Changes apply immediately.

## 5. Test, then go live
1. Submit a request on the student page and pay with Razorpay's test cards or UPI.
2. Check that the request appears in the admin console, the row is in the Sheet, the file is in the Drive folder and the emails arrived.
3. Upload a finished document to the request in the admin console, then download it from "Track request" on the student page.
4. In Razorpay, add your website address under website/app details and get it approved for live payments.
5. In Razorpay payment settings, set capture to **automatic**.
6. In the admin console > Settings > Razorpay keys, save the **Live** key and secret.
7. Make one small real payment to confirm it works, and refund it in Razorpay.

## Daily use
- A request appears in the admin console only after its payment succeeds.
- The portal is not connected to the InternCircle database, so check the registered email and internship ID yourself.
- **Payments page:** reads live from Razorpay: payments made through this portal, the commission and GST Razorpay charged, your bank settlements and a timeline. Settlements cover your whole Razorpay account. With test keys the settlement list is usually empty.
- **Refunds** are done in the Razorpay dashboard; then set the request to Rejected.
- **Changing Razorpay keys:** you need the admin password, and an email is sent to the owner account and the notification address. If you switch to a different Razorpay account, the Payments page shows only the new account's payments. Change keys when no student is likely to be paying.

## Updating the backend later
1. Paste the changed `.gs` files (and `appsscript.json` if it changed).
2. If permissions changed, run `setup` again and approve them.
3. Deploy > Manage deployments > edit > Version: **New version**. The URL stays the same.

For website changes, upload the changed files again and keep your `/exec` URL in `config.js`.

## Troubleshooting
| Problem | What to do |
|---|---|
| Pages load but nothing happens | Check the `/exec` URL in `config.js` and that the web app access is **Anyone**. |
| Backend changes have no effect | Deploy a **New version** (see above). |
| "Razorpay did not accept these keys" | Copy both values again; the Key ID and secret must be from the same mode (test or live). |
| "Something went wrong" | Open the Apps Script project > Executions and read the error. |
| "Too many attempts" at sign-in | Wait 15 minutes. |
| Paid request not showing | Wait 10 minutes, then check the payment in Razorpay shows as captured. |
| No emails | Check spam and the daily email limit below. |

## Limits and safety
- A Gmail account can send about 100 emails a day from Apps Script. Each paid request uses 1-3. Google Workspace allows more.
- Uploaded files can be up to 8 MB each.
- If a student pays and closes the tab, a timer confirms the payment within about 10 minutes.
- Do not reorder or rename columns in the Sheet.
- Keep the Sheet, the Drive folder and the Apps Script project private. Anyone who can edit the script can read the Razorpay secret.

## Local preview
```bash
node server.js
```
Open http://localhost:8123 (admin: `/admin.html`, password `local-admin-pass`). Nothing real is stored or charged. It starts with a few sample requests; sent emails are listed in the server window.

```bash
node --test backend.test.js
```
