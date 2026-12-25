# Build prompt: Prescription Manager (30-minute MVP)

Build a small prescription management web app for one doctor, running on their own computer. The doctor uploads a photo or PDF of a prescription, types in the details beside it, and saves it to the right patient. Later they search for the patient and see every prescription.

Use made-up patients only. See "Before real patients" at the end.

## Features

1. **Login:** the first visit creates the one doctor account. Log in, log out, and lock after 15 minutes without activity. Locking must not lose a half-filled form.
2. **Patients:** add and edit name, date of birth, phone, notes and allergies. Each gets a number such as `P-000123`. Allergies are recorded as not asked yet, none known, or listed. Warn before adding someone who looks like an existing patient.
3. **Upload:** JPEG, PNG, WebP or PDF, up to 5 files of 10 MB each, checked by content and not by file extension. Warn if the same file was saved before.
4. **Automatic reading:** once there is a file and a patient, try to read the medicines first. If anything fails, or there is no key, say why and let the doctor type them in. The doctor can also stop the reading and type.
5. **Review:** the original on one side with zoom and rotate, the form on the other, and the patient's allergies in view. Fields: patient, date prescribed, prescriber, clinic, reason, notes, and one row per medicine (name, strength, dose, frequency, duration, instructions). A final check screen comes before saving.
6. **Search:** one box for patient name, number, phone or medicine, ignoring case and accents and matching partial words. Medicine searches leave out voided prescriptions.
7. **Corrections:** correct a saved prescription, including moving it to another patient, or void it. Both need a reason. Show the full history with what changed, who changed it and when. If a prescription moves, both patients' pages show it. Voiding is final, and voided prescriptions stay viewable.
8. **WhatsApp:** a button on the patient page opens a chat with that patient in the doctor's own WhatsApp (`https://wa.me/<number>`). The doctor writes and sends the message there. Show the full number beside the button. If the number is incomplete or unclear, show no button and say why.

## Rules

Test each one.

- A prescription belongs to a patient ID, never just a name. Always show name, date of birth and patient number together.
- Saving needs a patient, a date and at least one medicine name. The server enforces this.
- Saved prescriptions are never overwritten or deleted. Each change keeps the version before it, written in the same step as the change.
- If two windows change the same prescription, the second is refused and told why.
- The original file is kept unchanged.
- Reading only fills in the form. It never saves anything, and the doctor checks every value beside the original.
- A value that isn't word for word in the text on the page, beside its own medicine, is left empty. Unclear words are marked.
- A medicine that was found but couldn't be read can't be skipped by accident: the doctor enters it or removes it.
- Medicines read from a file are cleared when that file is removed.
- The app never says or implies that a prescription is safe.
- Nothing can be opened without logging in, including files.
- Keep patient details out of URLs and logs. The one exception is the phone number in the WhatsApp link, which never includes a name or message.

## How it's built

- Reading has two steps. Tesseract and pdf.js get the text on this computer, reading each picture at two sizes and marking words that differ. IFM's `IFM/K2-Horizon-375B-A23B` model then picks out the medicines as JSON. IFM accepts text only, so files are never sent, and the patient's details are removed from the text where they can be recognised.
- The key is `IFM_API_KEY`, or `TWIZ_IFM_APIKEY` if that isn't set, from the environment or `.env`. The server reads it, and it is never sent to the browser or written to a log.
- One Node project: a Fastify server, and a Preact front end with no build step.
- `@seald-io/nedb`, a NoSQL database kept in local files, with all access in one module so it can be replaced later.
- Data lives in a folder in the user's home directory. Refuse to start if it is inside the project or a synced folder such as OneDrive.
- Passwords hashed with scrypt, HttpOnly SameSite=Strict cookie, request origin checked, listening on `127.0.0.1` only.
- A seed command adds made-up patients and prescriptions, each marked SAMPLE.

## Left for later

Better reading of handwriting, reading details other than the medicines, more than one doctor, an audit log, encryption of the stored data, backup, printing and export, use from a phone, and hosting online.

## Before real patients

- Add encryption, backups and an audit log.
- Agree with IFM how it handles health data, or turn automatic reading off.
- Check the health privacy law in the clinic's country, and whether it requires a certified record system.
- Get an independent security review and a doctor's review of the screens.
