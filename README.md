# Prescription Manager

Upload a prescription, let the app fill in the medicines or type them yourself, check them beside the original, save it to the right patient, and find it again later. Fix mistakes without losing the earlier version. For one doctor, on one computer.

**Use made-up patients only.** See "Before real patients" below.

## Start it

You need [Node](https://nodejs.org) 22 or later.

```
npm install
npm run seed
npm start
```

Open http://localhost:3000 and create your login. `npm run seed` is optional: it adds 20 made-up patients and 40 prescriptions, and only works while there are no patients yet. Stop the app before running it.

To try an upload, use the files in `samples/`.

## Reading the medicines automatically

This is optional. Without it, you type the medicines in.

1. Get an API key from [IFM](https://platform.ifm.ai/api-keys).
2. Put this line in a file called `.env` in this folder and save it. No restart is needed. If there isn't one, the app uses the Windows environment variable `TWIZ_IFM_APIKEY`, if it's set.

   ```
   IFM_API_KEY=your-key
   ```

When you upload a prescription and choose the patient, the app reads the text on this computer, then asks IFM to pick out the medicines. IFM only accepts text, so the photo or PDF is never sent. If anything fails, the app says why and you type the medicines in.

- **Check every word and number.** Reading makes mistakes, mostly with handwriting. Unclear words are marked, but not every mistake is. A value that isn't in the text on the page is left empty.
- **What is sent to IFM:** the rest of the text on the page. The patient's name, phone number and lines such as "Date of birth" or "Address" are taken out where they can be recognised, but some could be missed.
- **It reads English only.**

## Messaging a patient on WhatsApp

Open the patient and choose **Send WhatsApp message**. Their chat opens in your own WhatsApp, on this computer or in the browser, and you write and send the message there. The app never sends anything itself and doesn't keep a copy.

- **Check the number shown** under the button before you send.
- **Numbers without a country code are treated as UK numbers.** For another country, put its code in `.env`, such as `PHONE_COUNTRY_CODE=353`. Numbers that start with `+` or `00` are used as they are.
- **If the button is missing,** the phone number is empty, incomplete or has other text in it.

## Fixing a saved prescription

Open the prescription, then:

- **Correct a mistake** changes the details or moves it to another patient. You give a reason, and the earlier version stays in the history. The original file can't be swapped.
- **Void** is for a prescription that should never have been saved. It stays on record, marked as voided, and medicine searches leave it out. Voiding can't be undone.

## Good to know

- **Records** are kept in `prescription-manager-data` in your home folder, not in this project. To use another folder, set `DATA_DIR`. Folders inside this project or a synced folder such as OneDrive are refused.
- **To start again from nothing,** stop the app and delete that folder. This deletes every record.
- **Forgotten password:** stop the app, run `npm run reset-login`, then start it and create a new login. Patients and prescriptions are kept.
- **Another port:** `npm start -- --port 3001`
- **Only this computer can open the app.** Phones and other computers can't reach it.
- **Tests:** `npm test`

## Where things are

| Path | What it does |
|---|---|
| `server/app.js` | Every route, and the login check in front of them |
| `server/store.js` | All database and file access |
| `server/reading.js` | Reads the medicines from an upload |
| `server/whatsapp.js` | Turns a phone number into a WhatsApp number |
| `server/validate.js` | Rules for what can be saved |
| `public/app.js` | The screens |
| `test/app.test.js` | Tests |

## Before real patients

This version isn't ready for real records. It still needs:

- encryption of the stored records and files, tested backups, and an audit log of who viewed and changed what
- an agreement with IFM about health data, or automatic reading turned off. IFM's API documentation doesn't say how long it keeps what it is sent
- patients' agreement to be contacted on WhatsApp, and a check that your rules allow it for health messages
- a check of the health privacy law in the clinic's country, and whether it requires a certified record system
- an independent security review, and a doctor's review of the screens
