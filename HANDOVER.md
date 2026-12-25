# Prescription Manager: requirements and developer handbook

Dec 25, 2026 · @Zaki

Prescription Manager is a working web app that lets one doctor, on one computer, upload prescriptions and save them to the right patient. It is for made-up patients only until the work under “What is left” is done.

## Where the project stands

The app is built and working, and all 31 automated tests pass. The code is in the private GitHub repository [masoodmaz/PrescriptionApp](https://github.com/masoodmaz/PrescriptionApp), on the `main` branch. The repository holds no patient records, uploads or API key.

The first version covered login, patients, upload, review and search. Three features have been added since:

- **Correcting and voiding:** a saved prescription can be fixed, moved to another patient or voided, and every earlier version is kept.
- **Automatic reading:** the app reads the medicines from the upload and fills in the form. If that fails, the doctor types them in.
- **WhatsApp:** a button on the patient’s page opens a chat with that patient.

Three things have not been checked:

- **Real handwriting.** Reading was measured only on generated pages: about 95% of printed words were right, and about 70% in handwriting-style fonts.
- **A WhatsApp chat opening.** The button’s address was checked, but no chat was seen opening and no message was sent.
- **Other systems.** The app has been run only on Windows 11 with Node 26.13.

## Set up your computer

You need Node 22 or later and access to the repository. There is no build step and no separate database to install.

```
git clone https://github.com/masoodmaz/PrescriptionApp.git
cd PrescriptionApp
npm install
npm run seed
npm start
```

Open `http://localhost:3000` and create a login. To try an upload, use `samples/sample-prescription.png` with the patient Omar Khan.

### Commands

| Command | What it does |
| --- | --- |
| `npm start` | Starts the app. Add `-- --port 3001` or `-- --data <folder>` to change the port or data folder. |
| `npm run seed` | Adds 20 made-up patients and 40 prescriptions. It works only when there are no patients yet. Stop the app first. |
| `npm run reset-login` | Removes the login so a new one can be created. Patients and prescriptions stay. Stop the app first. |
| `npm test` | Runs every automated test. It uses temporary folders and never calls the real IFM service. |

### Settings

All settings are optional. Those marked `.env` can be set in the environment or in a `.env` file in the project folder, and the environment wins.

| Setting | Default | Where | What it does |
| --- | --- | --- | --- |
| `IFM_API_KEY` | none | `.env` | Turns on automatic reading. It is looked up on every use, so a new key needs no restart. |
| `TWIZ_IFM_APIKEY` | none | `.env` | A second name for the same key, used only when `IFM_API_KEY` is not set. |
| `IFM_MODEL` | `IFM/K2-Horizon-375B-A23B` | `.env` | The IFM model that picks out the medicines. |
| `IFM_BASE_URL` | `https://api.ifm.ai/v1` | `.env` | The address of the IFM service. Prescription text is sent here. A change needs a restart. |
| `PHONE_COUNTRY_CODE` | `44` | `.env` | Added to phone numbers saved without a country code. 44 is the UK. |
| `DATA_DIR` | `prescription-manager-data` in the home folder | Environment only | Where records and uploads are kept. |
| `PORT` | `3000` | Environment only | The port the app answers on. |

Get your own IFM key from [IFM’s key page](https://platform.ifm.ai/api-keys). Never commit `.env`; Git already ignores it.

## How it fits together

The app is one Node project: a Fastify server and a Preact front end, with the records in local files beside them.

*Diagram: Only text and a phone number leave this computer (The parts of the app and what each one does)*

This computer
Browser · public/app.js draws every screen. There is no build step. · It stores no records: everything comes from the server.
Server, started by server/index.js
app.js · Every route, and the login check in front of them. · Uses auth.js for logins and validate.js for input rules.\
store.js · All database and · file access\
whatsapp.js · Turns a phone into · a WhatsApp number\
reading.js · Reads medicines · from an upload\
Data folder, outside the project · users.db, patients.db and prescriptions.db hold the records. · The files folder holds the original photos and PDFs. · Not encrypted and not backed up yet.\
WhatsApp · Opens in a new tab. · The link holds only · the phone number.\
IFM · Picks out the medicines. · Gets text only, never · the photo or PDF.\
Outside services\
The two thick lines are\
all that leaves.\
localhost only, with a session cookie

Each part has one job, so the database, the reading service or the screens can be replaced without touching the others.

### Libraries

| Package | Version | Used for |
| --- | --- | --- |
| `fastify` | 5.12.10 | The server |
| `@fastify/cookie` | 11.1.6 | The session cookie |
| `@fastify/multipart` | 10.1.10 | Uploads |
| `@fastify/static` | 11.0.0 | The page files |
| `htm` | 3.1.1 | The screens, with Preact from its standalone build |
| `@seald-io/nedb` | 4.1.2 | The database |
| `zod` | 4.6.7 | Checking input |
| `tesseract.js` | 7.0.0 | Reading text from pictures |
| `@tesseract.js-data/eng` | 1.0.0 | The English data that tesseract.js uses |
| `pdfjs-dist` | 6.5.438 | Reading the text of PDFs |
| `@napi-rs/canvas` | 1.2.1 | Drawing scanned PDF pages as pictures |
| `sharp` | 0.35.6 | Preparing pictures for reading |

### Where to make common changes

| To change | Edit |
| --- | --- |
| A prescription detail | `prescriptionFields` in `server/validate.js`, `snapshot` in `server/store.js`, and `DETAIL_FIELDS`, `CHANGE_LABELS`, `Details` and the form in `public/app.js`. If `snapshot` is missed, the history won’t keep the field. |
| A medicine field | `medicines` in `server/validate.js`, `MEDICINE_FIELDS` and `INSTRUCTIONS` in `server/reading.js`, and `MEDICINE_FIELDS` in `public/app.js` |
| The reading service | `createIfmExtractor` in `server/reading.js`. A replacement needs the same two functions, `ready` and `extract`. |
| The database | `server/store.js` only. Keep the function names and the rules listed under Data. |
| The 15-minute lock | `idleMs` in `server/app.js` and `IDLE_MS` in `public/app.js`. Change both. |
| The file limits | The `multipart` settings in `server/app.js` and `addFiles` in `public/app.js`. Change both, and the messages. |

## Requirements

Each requirement describes what the code does today. The last column says how it was checked. Automated test means a test in npm test covers it. By hand means someone tried it in a browser or read the code. Not checked means nobody has verified it yet. Update the column as you add tests.

### Login

| ID | Requirement | Checked by |
| --- | --- | --- |
| LOG-1 | The first visit creates the one doctor account. A second account is refused. | Automated test |
| LOG-2 | A password has at least 10 characters. | Automated test |
| LOG-3 | After 5 wrong logins in a row, login is blocked for 60 seconds. | Automated test |
| LOG-4 | No patient, prescription or original file opens without logging in. | Automated test |
| LOG-5 | The app locks after 15 minutes without activity. A half-filled form is still there after logging back in. | By hand |
| LOG-6 | A forgotten login can be reset without losing patients or prescriptions. | By hand |

### Patients

| ID | Requirement | Checked by |
| --- | --- | --- |
| PAT-1 | Patients can be added and edited: name, date of birth, phone, notes and allergies. A name and a real date of birth are required. | Automated test |
| PAT-2 | Each new patient gets the next number, starting at P-000001. | Automated test |
| PAT-3 | Allergies are recorded as not asked yet, none known, or listed. | Automated test |
| PAT-4 | Adding someone who looks like an existing patient shows the matches first. A match is the same name, or a shared name word with the same date of birth or phone. The doctor picks one or adds the patient anyway. | By hand |
| PAT-5 | If two windows edit the same patient, the second save is refused with an explanation. | Automated test |
| PAT-6 | Patients who share a name stay separate. | Automated test |
| PAT-7 | Name, date of birth and patient number are shown together when a patient is chosen or checked. | By hand |
| PAT-8 | The patient’s page lists prescriptions newest first, with voided ones behind a button. | By hand |

### Upload and review

| ID | Requirement | Checked by |
| --- | --- | --- |
| UPL-1 | A prescription has 1 to 5 files, each a JPEG, PNG, WebP or PDF of up to 10 MB. The type is decided from the content. | Automated test |
| UPL-2 | A HEIC photo is refused, with advice to save it as JPEG. | Automated test |
| UPL-3 | If a file was saved before, the app shows where and asks before saving it again. | Automated test |
| UPL-4 | The original is shown beside the form. Pictures can be zoomed and rotated. | By hand |
| UPL-5 | The patient’s allergies stay in view on the form and the check screen. | By hand |
| UPL-6 | Saving needs a patient, a date, at least one medicine name and a file. The date can’t be in the future or before the patient’s birth. | Automated test |
| UPL-7 | A check screen comes before every save. | By hand |
| UPL-8 | The original file is kept exactly as uploaded. | Automated test |
| UPL-9 | Repeating a save after a lost reply doesn’t create a second record. | Automated test |
| UPL-10 | Leaving an unsaved form asks first. | By hand |

### Automatic reading (added since the first version)

| ID | Requirement | Checked by |
| --- | --- | --- |
| READ-1 | Reading starts by itself once there is a file and a patient, unless medicines are already typed in. | By hand |
| READ-2 | Reading only fills in the form. It saves nothing. | Automated test |
| READ-3 | If reading fails, the app says why, and the doctor can type the medicines in or try again. | Automated test |
| READ-4 | The doctor can stop the reading and type instead. | By hand |
| READ-5 | Without a key, the app says reading isn’t set up, and everything else works. | By hand |
| READ-6 | The photo or PDF is never sent. IFM gets text only. | Automated test |
| READ-7 | The patient’s name, phone, and lines such as date of birth and address are taken out of the text where they can be recognised. | Automated test |
| READ-8 | A value that isn’t word for word in the text, beside its own medicine, is left empty. | Automated test |
| READ-9 | Hard-to-read and missing values are marked, and listed again on the check screen. | By hand |
| READ-10 | A medicine that was found but couldn’t be read must be typed in or removed before saving. | By hand |
| READ-11 | Removing the file clears the medicines read from it. | By hand |
| READ-12 | A saved prescription records that its medicines were first filled in by reading. | By hand |

### Search

| ID | Requirement | Checked by |
| --- | --- | --- |
| FIND-1 | One box finds patients by part of a name, patient number or phone, ignoring capitals and accents. | Automated test |
| FIND-2 | The same box finds prescriptions by part of a medicine name, from two characters. Voided ones are left out. | Automated test |
| FIND-3 | An empty box lists the patients with the latest activity. | By hand |
| FIND-4 | Each list shows up to 25 results. | By hand |

### Correcting and voiding (added since the first version)

| ID | Requirement | Checked by |
| --- | --- | --- |
| FIX-1 | A saved prescription can be corrected or moved to another patient. The original file can’t be swapped. | Automated test |
| FIX-2 | Correcting and voiding both need a reason. | Automated test |
| FIX-3 | Each change keeps the full version before it, with who made the change, when and why. | Automated test |
| FIX-4 | The app shows what changed, as “Was” and “Now”, before saving and in the history. | By hand |
| FIX-5 | A moved prescription appears on both patients’ pages. | Automated test |
| FIX-6 | If two windows change the same prescription, the second change is refused with an explanation. | Automated test |
| FIX-7 | Voiding is final. A voided prescription can still be opened, with a warning not to use it. | Automated test |
| FIX-8 | A saved prescription can’t be deleted. | Automated test |

### WhatsApp (added since the first version)

| ID | Requirement | Checked by |
| --- | --- | --- |
| MSG-1 | A button on the patient’s page opens a chat with that patient in the doctor’s own WhatsApp. | Not checked |
| MSG-2 | The full number is shown with the button, so the doctor can check it. | By hand |
| MSG-3 | A number saved without a country code uses the default country. | Automated test |
| MSG-4 | If the number is missing, incomplete or unclear, there is no button and the page says what to fix. | Automated test |
| MSG-5 | The link holds only the phone number. The app sends nothing itself and keeps no copy of messages. | By hand |

### The whole app

| ID | Requirement | Checked by |
| --- | --- | --- |
| APP-1 | The app never says or suggests that a prescription is safe. | By hand |
| APP-2 | Patient details stay out of addresses and logs. The one exception is the phone number in the WhatsApp link. | By hand |
| APP-3 | Only this computer can open the app, and requests from other sites are refused. | Automated test |
| APP-4 | The app refuses a data folder inside the project or a synced folder. | Automated test |
| APP-5 | Only one copy of the app can use the data folder at a time. | Automated test |
| APP-6 | The screens fit a phone-width window. | By hand |

## How automatic reading works


Reading only fills in the form, and the doctor checks every value before anything is saved. The code is in `server/reading.js`.

*Diagram: Every failure leads to typing the medicines in (Automatic reading, from upload to saved record)*

1\. File and patient chosen · Reading starts by itself
2\. Look for the IFM key · In the environment, then in .env\
3\. Get the text, on this computer · From a typed PDF directly, otherwise by OCR\
4\. Take out the patient details · Name, phone and lines such as date of birth\
5\. IFM picks out the medicines · Only text is sent, and the answer is JSON\
6\. Check every value against the text · A value that is not on the page is left empty\
7\. Fill in the form · Hard-to-read and missing values are marked\
Type the medicines in · The form says why. · The doctor can also stop · the reading at any time.\
8\. The doctor checks everything beside the original, then saves\
no key\
file can’t be read\
refused, slow or offline\
no medicine matches

### Rules and limits

- **Two readings:** each picture is read at 2,400 and 1,600 pixels. A word that comes out differently is marked, because OCR can misread handwriting and still sound certain.
- **Marking:** a word with a confidence below 75 out of 100 is marked “Hard to read”. A value IFM returned that isn’t in the text is emptied and marked “Couldn’t be read”.
- **Limits:** a PDF can have up to 5 pages, and the text up to 20,000 characters. Each reading of a picture stops after 60 seconds, and the IFM request after 90 seconds.
- **IFM:** the request goes to `/chat/completions` in the OpenAI format, with a strict JSON schema. The service accepts text only, which is why the text is read on this computer first. Its [documentation](https://docs.ifm.ai) doesn’t say how long it keeps what it is sent.

## How the WhatsApp button works

The button is a link to `https://wa.me/` followed by the patient’s number. It needs no WhatsApp Business account or API key. The number is worked out in `server/whatsapp.js`:

- A number that starts with `+` or `00` is used as it is.
- A number that starts with one `0` gets the default country code in place of the `0`.
- A UK number must have 10 digits after `44`.
- Anything else gives no link, including letters, two numbers, or a number that is too short. A wrong guess would open a chat with a stranger.

## Data

Records are kept in NeDB, a NoSQL database that runs inside the app and stores one JSON record per line. The data folder holds `users.db`, `patients.db`, `prescriptions.db`, a `files` folder for the originals, and `app.lock`, which stops two copies of the app using the folder at once.

### Patient

| Field | What it holds |
| --- | --- |
| `_id` | Random ID. The API returns it as `id`. |
| `patientNumber` | `P-000001` and up. Unique. |
| `fullName` | Required, up to 200 characters. |
| `dateOfBirth` | Required, `YYYY-MM-DD`, from 1900 to today. |
| `phone` | Up to 40 characters, kept as typed. |
| `notes` | Up to 2,000 characters. |
| `allergyStatus` | `not_asked`, `none_known` or `listed`. |
| `allergies` | Up to 1,000 characters. Required when the status is `listed`, and emptied otherwise. |
| `revision` | Starts at 1 and goes up with each edit. |
| `createdAt`, `updatedAt` | Date and time, in UTC. |

### Prescription

| Field | What it holds |
| --- | --- |
| `_id` | Random ID. The API returns it as `id`. |
| `requestId` | Made by the browser for each new upload. Unique, so a repeated save cannot create a second record. |
| `patientId` | The patient’s ID, never just a name. |
| `prescribedOn` | Required. Not in the future or before the patient’s birth. |
| `prescriber`, `clinic` | Up to 200 characters each. |
| `reason`, `notes` | Up to 500 and 2,000 characters. |
| `medicines` | 1 to 50 entries, each with `name` (required), `strength`, `dose`, `frequency`, `duration` and `instructions`. |
| `autoRead` | True if the medicines were first filled in by automatic reading. |
| `files` | 1 to 5 entries, each with `id`, `name`, `type`, `size` and `sha256`. The file is stored under its `id`, with no extension. |
| `savedBy`, `savedAt` | The doctor’s name, and the date and time in UTC. |
| `revision` | Starts at 1 and goes up with each change. |
| `voided` | True once voided. |
| `history` | One entry per change: `action` (`corrected` or `voided`), `why`, `by`, `at`, and `before`, a full copy of the details before the change. |

### Login

There is one record with `_id` set to `doctor`, holding `name`, `username` and `passwordHash`.

### Rules the database code keeps

- Uploaded files are written before the record, so a saved prescription always has its originals.
- A change and its history entry are one write. It applies only if the revision still matches and the prescription is not voided.
- No function deletes a patient or a prescription, on purpose.
- A damaged database file stops the app from starting, so no records are dropped silently.
- Prescriptions saved before corrections existed are upgraded when the app starts.

## API

Every route needs the session cookie except the first three. Requests and answers are JSON. The two upload routes take a multipart form instead, with a `data` field (JSON) and the `files`.

### Login

| Route | Takes | Returns |
| --- | --- | --- |
| `GET /api/status` | nothing | `needsSetup`, `loggedIn`, `name` |
| `POST /api/setup` | `name`, `username`, `password` | `name`, and logs in. Refused once an account exists. |
| `POST /api/login` | `username`, `password` | `name`, and sets the session cookie |
| `POST /api/logout` | nothing | `ok` |
| `GET /api/ping` | nothing | `ok`, and keeps the session alive |

### Patients and search

| Route | Takes | Returns |
| --- | --- | --- |
| `POST /api/patients` | the patient’s details. Add `allowLookalike: true` to save past the duplicate warning. | the new patient |
| `GET /api/patients/:id` | nothing | `patient`, `prescriptions`, `movedAway`, and `whatsapp` (`number` and `label`, or null) |
| `PUT /api/patients/:id` | all the details and the current `revision` | the updated patient |
| `POST /api/search` | `q` | `patientCount`, `patients`, `prescriptionCount`, `prescriptions`. Each list holds up to 25. |

### Prescriptions

| Route | Takes | Returns |
| --- | --- | --- |
| `GET /api/reading` | nothing | `ready`: whether an IFM key was found |
| `POST /api/read-medicines` | `patientId` in `data`, and the files | `medicines`, each with an `unsure` object that marks each field `check` or `missing`. Saves nothing. |
| `POST /api/prescriptions` | the details and a `requestId` in `data`, and the files. Add `allowDuplicateFile: true` to save past the repeated file warning. | `id` |
| `GET /api/prescriptions/:id` | nothing | `prescription`, `patient`, and `patients`: everyone named in its history |
| `PUT /api/prescriptions/:id` | all the details, the current `revision` and `why` | `id` |
| `POST /api/prescriptions/:id/void` | the current `revision` and `why` | `id` |
| `GET /api/files/:id` | nothing | the original file |

### Errors

An error answer has an `error` message written for the doctor. It can also have `fields`, with a message for each field, or a `code` with the matching records in `matches`.

| Status | Meaning |
| --- | --- |
| 400 | A field is missing or wrong, nothing was changed, or the username or password is wrong |
| 401 | Not logged in, or the session has ended |
| 403 | The request came from another site or used another host name |
| 404 | Not found |
| 409 | A conflict: a possible duplicate patient (`lookalike`), a file saved before (`duplicate_file`), a change made in another window, a voided prescription, or an account that already exists |
| 413, 415 | Too many files, a file that is too large, or a file type that is not accepted |
| 422, 502, 503 | Reading failed (`reading_failed`): the file could not be read, IFM failed, or there is no key |
| 429 | Login is blocked for a minute |
| 500 | Something unexpected. The log names the route and the error type only. A reading that fails unexpectedly also returns 500, with the code reading\_failed. |

## Security and privacy rules to keep

These protections are in the code today. A change should not weaken them.

- **This computer only:** the server listens on `127.0.0.1`, answers only to `localhost` and `127.0.0.1`, and refuses changes sent from another site.
- **Login:** passwords are stored as scrypt hashes. The session cookie is `HttpOnly` and `SameSite=Strict`. Sessions are kept in memory, so a restart logs the doctor out.
- **Pages:** the content policy allows only the app’s own files, so no outside scripts, fonts or images load.
- **Addresses and logs:** search is a POST request, so patient details stay out of addresses. Error logs name the route and never the request. API answers are marked `no-store`.
- **Uploads:** the file type is decided from the file’s first bytes, never from its name.
- **IFM key:** only the server reads it. It is never sent to the browser or written to a log.
- **Data folder:** the app refuses to start if the folder is inside the project or a synced folder such as OneDrive.
- **Outside services:** IFM gets prescription text with the patient’s details removed where they can be recognised. Some could be missed. The WhatsApp link carries only the phone number.

If the app is ever hosted online, it will need HTTPS, a `Secure` cookie, a new host and origin check, and proper user accounts. The present checks assume one computer.

## Testing

Run `npm test` before every change is merged. The 31 tests take about 10 seconds and need no key or internet connection.

| File | Tests | What it covers |
| --- | --- | --- |
| `test/app.test.js` | 18 | Login, patients, saving, files, corrections, voiding, search and the data folder, mostly through the API |
| `test/reading.test.js` | 11 | Getting text from photos and PDFs, removing patient details, checking the answer, and every way reading can fail |
| `test/whatsapp.test.js` | 2 | Phone numbers that should and should not give a WhatsApp link |

The screens have no automated tests, so try these in a browser after changing `public/app.js`:

1. Upload the sample photo, let the medicines fill in, check them, save, and find the prescription by searching.
2. Remove `IFM_API_KEY` and `TWIZ_IFM_APIKEY`, upload again, and type the medicines in.
3. Correct the prescription, move it to another patient, then void it. Check the history and both patients’ pages.
4. Leave a half-filled form until the app locks, log back in, and check that nothing was lost.
5. Open a patient with a full phone number and one without, and check the WhatsApp button and message.
6. Repeat the first step in a phone-width window.

The message `Reading failed: TypeError` appears during the tests. It comes from a test that makes reading fail on purpose.

## What is left

The app must not hold real patient records until every row in this table is done.

### Before any real patient

The “Done when” column is a proposal for the owner to confirm.

| Work | Done when |
| --- | --- |
| Encrypt the stored records and files | A copied data folder can’t be read without the key |
| Back up the data folder | A backup has been restored on another computer and the records match |
| Add an audit log | Every login, view and change is recorded with who and when |
| Settle how IFM handles health data | There is a written agreement on how the text is used and kept, or reading is turned off |
| Get patients’ agreement to WhatsApp | The agreement is recorded for each patient, and local rules allow health messages this way |
| Check the health privacy law | The clinic’s country is known, and whether it requires a certified record system |
| Get an independent security review | Its findings are fixed |
| Get a doctor’s review of the screens | A doctor has used every screen with made-up patients and their problems are fixed |

### Known gaps

- **Patient edits have no history.** Changing a patient’s details, including allergies, overwrites the earlier version. Only prescriptions keep theirs.
- **The locked page is hidden, not removed.** Its contents stay in the browser’s memory so that a half-filled form survives.
- **Reading makes mistakes.** Most are marked, but not all, and handwriting is the weakest. It reads English only.
- **Large amounts of data are untested.** The database is held in memory and each search goes through every record.
- **There are no automatic checks on GitHub** and no code style tool, so tests run only when someone runs them.
- **The sample PDF is missing from the repository,** because `.gitignore` leaves out every PDF. The sample photo is there.

### Left for later

Reading more than the medicines, more than one doctor, printing and export, use from a phone, and hosting online.

## Questions for the owner

The answers change what gets built next, so settle them before work starts.

- [ ] Which country is the clinic in? This decides the privacy law and the default phone code.
- [ ] Will the app stay on one computer, or will several people or devices use it? More than one needs user accounts, hosting and a different database.
- [ ] Should prescription text from real patients go to IFM, or should reading be replaced or turned off?
- [ ] How long must records be kept, and what happens if a patient asks for theirs to be deleted? Nothing can be deleted today.
- [ ] Who gives the developer access to the private GitHub repository?
