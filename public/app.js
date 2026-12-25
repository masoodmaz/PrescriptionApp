import { html, render, useCallback, useEffect, useRef, useState } from '/vendor/preact.js';

// ---------- Helpers ----------
const IDLE_MS = 15 * 60_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const formatDate = (iso) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
};
const formatTime = (iso) => {
  const when = new Date(iso);
  return `${formatDate(when.toLocaleDateString('sv-SE'))} at ${when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const today = () => new Date().toLocaleDateString('sv-SE');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let onLoggedOut = () => {};
let unsaved = false;

async function api(method, url, body, signal) {
  let res;
  try {
    const isForm = body instanceof FormData;
    res = await fetch(url, {
      method,
      signal,
      headers: body && !isForm ? { 'Content-Type': 'application/json' } : {},
      body: isForm ? body : body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("Can't reach the app. Check that it's still running, then try again."), { fields: {} });
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401) {
    onLoggedOut();
    data.error = "That didn't go through because the app had locked. Try again.";
  }
  throw Object.assign(new Error(data.error ?? 'Something went wrong. Try again.'), { status: res.status, fields: {}, ...data });
}

// ---------- Small pieces ----------
let nextId = 0;
const useId = () => useState(() => `f${++nextId}`)[0];

function Field({ label, error, mark, hint, as = 'input', wide, inputRef, ...props }) {
  const id = useId();
  const note = error || mark || hint;
  return html`
    <div class=${`field ${wide ? 'wide' : ''} ${error ? 'invalid' : mark ? 'marked' : ''}`}>
      <label for=${id}>${label}</label>
      <${as} id=${id} ref=${inputRef} aria-invalid=${error ? 'true' : undefined} aria-describedby=${note ? `${id}-note` : undefined} autocomplete="off" ...${props} />
      ${note && html`<p id=${`${id}-note`} class=${error ? 'error-text' : mark ? 'mark-text' : 'hint'}>${note}</p>`}
    </div>`;
}

function Alert({ children, kind = 'error' }) {
  const ref = useRef();
  useEffect(() => ref.current?.scrollIntoView({ block: 'nearest' }), [children]);
  return html`<div ref=${ref} class=${`alert ${kind}`} role="alert">${children}</div>`;
}

const Loading = () => html`<p class="muted" role="status">Loading…</p>`;

const Identity = ({ patient, as = 'span' }) => html`
  <${as} class="identity">
    <strong>${patient.fullName}</strong>
    <span>Born ${formatDate(patient.dateOfBirth)}</span>
    <span>${patient.patientNumber}</span>
  <//>`;

function Allergies({ patient }) {
  const { allergyStatus, allergies } = patient;
  if (allergyStatus === 'listed') return html`<p class="allergy listed"><b>Allergies:</b> ${allergies}</p>`;
  if (allergyStatus === 'none_known') return html`<p class="allergy none"><b>Allergies:</b> none known, according to the record</p>`;
  return html`<p class="allergy unknown"><b>Allergies:</b> not asked yet</p>`;
}

function useLoad(url) {
  const [state, setState] = useState({ loading: true });
  const load = useCallback(() => {
    let current = true;
    setState({ loading: true });
    api('GET', url).then(
      (data) => current && setState({ data }),
      (error) => current && setState({ error }),
    );
    return () => (current = false);
  }, [url]);
  useEffect(load, [load]);
  return { ...state, reload: load };
}

const LoadProblem = ({ error, reload }) => html`
  <${Alert}><p>${error.message}</p>${error.status !== 404 && html`<button class="secondary" onClick=${reload}>Try again</button>`}<//>
  <p><a href="#/">Back to search</a></p>`;

// ---------- Login ----------
function Login({ setup, setupCode, locked, onDone }) {
  const [form, setForm] = useState({ name: '', username: '', password: '', setupCode: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const first = useRef();
  useEffect(() => first.current?.focus(), []);
  const bind = (key) => ({ value: form[key], onInput: (e) => setForm({ ...form, [key]: e.target.value }), error: error?.fields[key] });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone((await api('POST', setup ? '/api/setup' : '/api/login', form)).name);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return html`
    <main class="login">
      <h1>Prescription Manager</h1>
      <p class="muted">${setup ? 'Create the login for this computer. There is one account in this version.' : locked ? 'Locked. Log in to carry on where you left off.' : 'Log in to see your patients.'}</p>
      <form onSubmit=${submit} novalidate>
        ${error && html`<${Alert}>${error.message}<//>`}
        ${setup && html`<${Field} label="Your name" inputRef=${first} autocomplete="name" hint="Shown on the prescriptions you save" ...${bind('name')} />`}
        <${Field} label="Username" inputRef=${setup ? undefined : first} autocomplete="username" ...${bind('username')} />
        <${Field} label="Password" type="password" autocomplete=${setup ? 'new-password' : 'current-password'} hint=${setup ? 'At least 10 characters' : undefined} ...${bind('password')} />
        ${setup && setupCode && html`<${Field} label="Setup code" autocomplete="off" hint="The code the owner chose for this app" ...${bind('setupCode')} />`}
        <button class="primary" disabled=${busy}>${setup ? 'Create login' : 'Log in'}</button>
      </form>
      <p class="notice">For made-up patients only. This version isn't ready for real records.</p>
    </main>`;
}

// ---------- Search (home) ----------
function useSearch(q) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      api('POST', '/api/search', { q }).then(
        (data) => current && setState({ data, q }),
        (error) => current && setState({ error }),
      );
    }, q ? 180 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [q]);
  return state;
}

function Home() {
  const [q, setQ] = useState('');
  const input = useRef();
  const { data, error, q: shown = '' } = useSearch(q);
  useEffect(() => input.current?.focus(), []);
  const searching = shown.trim() !== '';
  const nothing = data && !data.patientCount && !data.prescriptionCount;

  return html`
    <div class="page-head">
      <h1>Find a patient</h1>
      <div class="actions">
        <a class="button secondary" href="#/patients/new">Add patient</a>
        <a class="button primary" href="#/upload">Upload prescription</a>
      </div>
    </div>
    <div class="search">
      <label for="search">Search by name, patient number, phone or medicine</label>
      <input id="search" ref=${input} type="search" autocomplete="off" value=${q} onInput=${(e) => setQ(e.target.value)} />
    </div>
    ${error && html`<${Alert}>${error.message}<//>`}
    ${!data && !error && html`<${Loading} />`}
    <div aria-live="polite">
      ${nothing && searching && html`<div class="empty"><p>Nothing matches “${shown.trim()}”.</p><p class="muted">Check the spelling, or try part of the name or the phone number.</p></div>`}
      ${nothing && !searching && html`<div class="empty"><p>No patients yet.</p><p class="muted">Add a patient, or upload a prescription and add the patient as you go.</p></div>`}
      ${data?.patientCount > 0 && html`
        <h2>${searching ? plural(data.patientCount, 'patient') : 'Recent patients'}</h2>
        <ul class="list">
          ${data.patients.map((p) => html`
            <li key=${p.id}><a class="row" href=${`#/patients/${p.id}`}><${Identity} patient=${p} /><span class="muted">${p.phone}</span></a></li>`)}
        </ul>
        ${searching && data.patientCount > data.patients.length && html`<p class="muted">Showing the first ${data.patients.length}. Type more to narrow it down.</p>`}`}
      ${data?.prescriptionCount > 0 && html`
        <h2>${plural(data.prescriptionCount, 'prescription')} with this medicine</h2>
        <ul class="list">
          ${data.prescriptions.map((rx) => html`
            <li key=${rx.id}><a class="row" href=${`#/prescriptions/${rx.id}`}>
              <span><strong>${rx.medicines.join(', ')}</strong><br /><${Identity} patient=${rx.patient} /></span>
              <span class="muted">${formatDate(rx.prescribedOn)}</span>
            </a></li>`)}
        </ul>
        ${data.prescriptionCount > data.prescriptions.length && html`<p class="muted">Showing the newest ${data.prescriptions.length}.</p>`}`}
    </div>`;
}

// ---------- Patients ----------
const ALLERGY_CHOICES = [
  ['not_asked', 'Not asked yet'],
  ['none_known', 'None known'],
  ['listed', 'Has allergies'],
];

function PatientForm({ patient, onSaved, onCancel, onUseExisting }) {
  const [form, setForm] = useState(patient ?? { fullName: '', dateOfBirth: '', phone: '', notes: '', allergyStatus: 'not_asked', allergies: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const group = useId();
  const set = (key, value) => {
    if (error?.code) setError(null);
    setForm({ ...form, [key]: value });
  };
  const bind = (key) => ({ value: form[key], onInput: (e) => set(key, e.target.value), error: error?.fields[key] });

  const save = async (allowLookalike = false) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await (patient ? api('PUT', `/api/patients/${patient.id}`, form) : api('POST', '/api/patients', { ...form, allowLookalike })));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return html`
    <form class="card" novalidate onSubmit=${(e) => { e.preventDefault(); save(); }}>
      ${error && html`
        <${Alert} kind=${error.code === 'lookalike' ? 'warning' : 'error'}>
          <p>${error.message}</p>
          ${error.code === 'lookalike' && html`
            <ul class="list">
              ${error.matches.map((m) => html`
                <li key=${m.id} class="row"><${Identity} patient=${m} />
                  <button type="button" class="secondary" onClick=${() => onUseExisting(m)}>Use this patient</button></li>`)}
            </ul>
            <button type="button" class="secondary" disabled=${busy} onClick=${() => save(true)}>No, add a new patient</button>`}
        <//>`}
      <div class="grid">
        <${Field} label="Full name" ...${bind('fullName')} />
        <${Field} label="Date of birth" type="date" max=${today()} ...${bind('dateOfBirth')} />
        <${Field} label="Phone (optional)" type="tel" ...${bind('phone')} />
        <fieldset class="field wide">
          <legend>Allergies</legend>
          <div class="choices">
            ${ALLERGY_CHOICES.map(([value, label]) => html`
              <label key=${value}><input type="radio" name=${group} checked=${form.allergyStatus === value} onChange=${() => set('allergyStatus', value)} /> ${label}</label>`)}
          </div>
        </fieldset>
        ${form.allergyStatus === 'listed' && html`<${Field} wide label="Which allergies, and what happens" placeholder="Penicillin (rash), latex (swelling)" ...${bind('allergies')} />`}
        <${Field} wide as="textarea" rows="2" label="Notes (optional)" ...${bind('notes')} />
      </div>
      <div class="actions">
        <button class="primary" disabled=${busy}>${patient ? 'Save changes' : 'Add patient'}</button>
        <button type="button" class="secondary" onClick=${onCancel}>Cancel</button>
      </div>
    </form>`;
}

const NewPatient = () => html`
  <h1>Add patient</h1>
  <${PatientForm} onSaved=${(p) => (location.hash = `#/patients/${p.id}`)} onUseExisting=${(p) => (location.hash = `#/patients/${p.id}`)} onCancel=${() => (location.hash = '#/')} />`;

// Opens the chat in the doctor's own WhatsApp. They write and send the message
// there, so nothing about the patient except the number is in the link.
function Contact({ patient, whatsapp }) {
  return html`
    <div class="contact">
      <p>Phone: ${patient.phone || html`<span class="muted">Not given</span>`}</p>
      ${whatsapp && html`<a class="button secondary" href=${`https://wa.me/${whatsapp.number}`} target="_blank" rel="noopener noreferrer">Send WhatsApp message</a>`}
      <p class="hint">${whatsapp
        ? `Opens a chat with ${whatsapp.label}. Check it's the right number before you send. Messages aren't saved here.`
        : patient.phone ? "This number can't be used for WhatsApp. Edit the details and enter one full number, such as 07700 900123 or +44 7700 900123."
        : 'To send WhatsApp messages, edit the details and add a phone number.'}</p>
    </div>`;
}

function PatientPage({ id }) {
  const { data, error, loading, reload } = useLoad(`/api/patients/${id}`);
  const [editing, setEditing] = useState(false);
  const [showVoided, setShowVoided] = useState(false);
  if (loading) return html`<${Loading} />`;
  if (error) return html`<${LoadProblem} error=${error} reload=${reload} />`;
  const { patient, movedAway, whatsapp } = data;
  const prescriptions = data.prescriptions.filter((rx) => !rx.voided);
  const voided = data.prescriptions.filter((rx) => rx.voided);

  return html`
    <p class="back"><a href="#/">Back to search</a></p>
    <div class="page-head">
      <h1><${Identity} patient=${patient} /></h1>
      <div class="actions">
        ${!editing && html`<button class="secondary" onClick=${() => setEditing(true)}>Edit details</button>`}
        <a class="button primary" href=${`#/upload/${patient.id}`}>Upload prescription</a>
      </div>
    </div>
    ${editing
      ? html`<${PatientForm} patient=${patient} onSaved=${() => { setEditing(false); reload(); }} onCancel=${() => setEditing(false)} />`
      : html`
        <${Allergies} patient=${patient} />
        <${Contact} patient=${patient} whatsapp=${whatsapp} />
        ${patient.notes && html`<p class="prewrap">${patient.notes}</p>`}`}
    <h2>${prescriptions.length ? plural(prescriptions.length, 'prescription') : 'Prescriptions'}</h2>
    ${!prescriptions.length && html`<div class="empty"><p>No prescriptions saved for this patient yet.</p></div>`}
    <${PrescriptionList} prescriptions=${prescriptions} />
    ${voided.length > 0 && html`
      <button class="secondary" aria-expanded=${showVoided} onClick=${() => setShowVoided(!showVoided)}>${showVoided ? 'Hide' : 'Show'} ${voided.length} voided</button>
      ${showVoided && html`<div class="after-button"><${PrescriptionList} prescriptions=${voided} /></div>`}`}
    ${movedAway.length > 0 && html`
      <h2>Moved to another patient</h2>
      <ul class="list">
        ${movedAway.map((m) => html`
          <li key=${m.id}><a class="row" href=${`#/prescriptions/${m.id}`}>
            <span><strong>${formatDate(m.prescribedOn)}</strong> now filed under <${Identity} patient=${m.patient} /><br />Reason: ${m.why}</span>
            <span class="muted">Moved ${formatTime(m.at)}</span>
          </a></li>`)}
      </ul>`}`;
}

const PrescriptionList = ({ prescriptions }) => html`
  <ul class="list">
    ${prescriptions.map((rx) => html`
      <li key=${rx.id}><a class="row" href=${`#/prescriptions/${rx.id}`}>
        <span><strong>${formatDate(rx.prescribedOn)}</strong>
          ${rx.voided ? html` <span class="status voided">Voided</span>` : rx.history.length > 0 && html` <span class="status">Corrected</span>`}
          ${rx.reason && html` <span class="muted">${rx.reason}</span>`}<br />
          ${rx.medicines.map((m) => [m.name, m.strength].filter(Boolean).join(' ')).join(', ')}</span>
        <span class="muted">${rx.prescriber}</span>
      </a></li>`)}
  </ul>`;

// ---------- Original viewer ----------
function Viewer({ files }) {
  const [index, setIndex] = useState(0);
  const [view, setView] = useState({ zoom: 1, turn: 0, x: 0, y: 0 });
  const drag = useRef(null);
  const picture = useRef();
  const file = files[Math.min(index, files.length - 1)];
  // Turned on its side, a tall picture has to shrink to stay fully in view.
  const reset = (turn = 0) => {
    const img = picture.current;
    const box = img?.parentElement;
    const sideways = turn % 180 !== 0 && img?.offsetHeight;
    const zoom = sideways ? Math.min(box.clientWidth / img.offsetHeight, box.clientHeight / img.offsetWidth) : 1;
    setView({ zoom, turn, x: 0, y: 0 });
  };
  useEffect(() => reset(), [file.url]);
  const zoom = (factor) => setView((v) => ({ ...v, zoom: Math.min(6, Math.max(0.3, v.zoom * factor)) }));
  const pan = (dx, dy) => setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  const onKeyDown = (e) => {
    const step = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
    if (!step) return;
    e.preventDefault();
    pan(...step);
  };

  return html`
    <section class="viewer" aria-label="Original prescription">
      ${files.length > 1 && html`
        <div class="tabs">${files.map((f, i) => html`<button key=${f.url} type="button" class="secondary" aria-pressed=${f === file} onClick=${() => setIndex(i)}>Page ${i + 1}</button>`)}</div>`}
      ${file.type === 'application/pdf'
        ? html`<iframe key=${file.url} src=${file.url} title=${`Original: ${file.name}`}></iframe>`
        : html`
          <div class="stage" tabindex="0" aria-label="Drag or use the arrow keys to move the picture" onKeyDown=${onKeyDown}
            onPointerDown=${(e) => { drag.current = [e.clientX, e.clientY]; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove=${(e) => { if (!drag.current) return; pan(e.clientX - drag.current[0], e.clientY - drag.current[1]); drag.current = [e.clientX, e.clientY]; }}
            onPointerUp=${() => (drag.current = null)} onPointerCancel=${() => (drag.current = null)}>
            <img ref=${picture} src=${file.url} alt=${`Original: ${file.name}`} draggable=${false} style=${{ transform: `translate(${view.x}px, ${view.y}px) rotate(${view.turn}deg) scale(${view.zoom})` }} />
          </div>
          <div class="tools">
            <button type="button" class="secondary" onClick=${() => zoom(1.4)}>Zoom in</button>
            <button type="button" class="secondary" onClick=${() => zoom(1 / 1.4)}>Zoom out</button>
            <button type="button" class="secondary" onClick=${() => reset(view.turn + 90)}>Rotate</button>
            <button type="button" class="secondary" onClick=${() => reset()}>Reset</button>
          </div>`}
    </section>`;
}

// ---------- Upload and review ----------
const ACCEPTED = 'image/jpeg,image/png,image/webp,application/pdf';
const emptyMedicine = () => ({ key: crypto.randomUUID(), name: '', strength: '', dose: '', frequency: '', duration: '', instructions: '' });
const MEDICINE_FIELDS = [
  ['name', 'Medicine', 'Amoxicillin'],
  ['strength', 'Strength', '500 mg'],
  ['dose', 'Dose', '1 capsule'],
  ['frequency', 'How often', '3 times a day'],
  ['duration', 'For how long', '7 days'],
  ['instructions', 'Instructions', 'After food'],
];
const isBlank = (m) => MEDICINE_FIELDS.every(([key]) => !m[key].trim());
// Values filled in by reading that were unclear, until the doctor changes them.
const MARKS = { check: 'Hard to read. Check it.', missing: "Couldn't be read. Look at the original." };

const FilledIn = () => html`
  <div class="alert warning" role="status"><p><strong>Filled in from the original. Check every word and number.</strong></p>
    <p>Reading can get a medicine or dose wrong, or miss one, especially with handwriting.</p></div>`;

function ReadingStatus({ reading, autoRead, onRead, onStop }) {
  const { status, message } = reading;
  if (status === 'reading') {
    return html`
      <div class="alert info" role="status"><p><strong>Reading the medicines from the original…</strong></p><p>This can take a minute or two.</p>
        <button type="button" class="secondary" onClick=${onStop}>Type them in instead</button></div>`;
  }
  if (status === 'waiting') return html`<p class="hint">Choose the patient first and the medicines will be read from the original for you. Or type them in below.</p>`;
  if (status === 'done') return html`<${FilledIn} />`;
  if (status === 'failed') {
    return html`
      <div class="alert warning" role="alert"><p><strong>The medicines couldn't be read automatically. Type them in below.</strong></p><p>${message}</p>
        <button type="button" class="secondary" onClick=${onRead}>Try reading again</button></div>`;
  }
  if (status === 'off') return html`<p class="hint">Automatic reading isn't set up, so type the medicines in. To turn it on, add IFM_API_KEY to the .env file in the app's folder.</p>`;
  if (status === 'ready') return html`${autoRead && html`<${FilledIn} />`}<p><button type="button" class="secondary" onClick=${onRead}>Read the medicines from the original</button></p>`;
  return null;
}

function FilePicker({ onFiles, compact }) {
  const [over, setOver] = useState(false);
  const input = useRef();
  const take = (list) => { if (list.length) onFiles([...list]); };
  return html`
    <div class=${`drop ${over ? 'over' : ''} ${compact ? 'compact' : ''}`}
      onDragOver=${(e) => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)}
      onDrop=${(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
      ${!compact && html`<p><strong>Drop the prescription here</strong></p><p class="muted">Photo or PDF, up to 5 files of 10 MB each</p>`}
      <button type="button" class=${compact ? 'secondary' : 'primary'} onClick=${() => input.current.click()}>${compact ? 'Add another page' : 'Choose files'}</button>
      <input ref=${input} type="file" hidden multiple accept=${ACCEPTED} aria-label="Prescription files" onChange=${(e) => { take(e.target.files); e.target.value = ''; }} />
    </div>`;
}

function PatientPicker({ patient, onPick, error }) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const { data } = useSearch(q);
  if (patient) {
    return html`
      <div class="picked"><${Identity} patient=${patient} /><button type="button" class="secondary" onClick=${() => onPick(null)}>Change</button></div>
      <${Allergies} patient=${patient} />`;
  }
  if (adding) {
    const pick = (p) => { setAdding(false); onPick(p); };
    return html`<${PatientForm} onSaved=${pick} onCancel=${() => setAdding(false)}
      onUseExisting=${async (m) => pick((await api('GET', `/api/patients/${m.id}`)).patient)} />`;
  }
  return html`
    <${Field} label="Find the patient" type="search" error=${error} value=${q} onInput=${(e) => setQ(e.target.value)} />
    ${q.trim() && data && html`
      <ul class="list">
        ${data.patients.slice(0, 6).map((p) => html`<li key=${p.id}><button type="button" class="row" onClick=${() => onPick(p)}><${Identity} patient=${p} /></button></li>`)}
      </ul>
      ${!data.patientCount && html`<p class="muted">No patient matches “${q.trim()}”.</p>`}`}
    <button type="button" class="secondary" onClick=${() => setAdding(true)}>Add new patient</button>`;
}

const NotGiven = () => html`<span class="muted">Not given</span>`;

const Medicines = ({ medicines }) => html`
  <ol class="medicines">
    ${medicines.map((m, i) => html`
      <li key=${i}><strong>${m.name}</strong>
        <dl>${MEDICINE_FIELDS.slice(1).map(([key, label]) => html`<dt key=${key}>${label}</dt><dd>${m[key].trim() || html`<${NotGiven} />`}</dd>`)}</dl>
      </li>`)}
  </ol>`;

const Details = ({ rx }) => html`
  <dl>
    <dt>Date prescribed</dt><dd>${formatDate(rx.prescribedOn)}</dd>
    <dt>Prescriber</dt><dd>${rx.prescriber || html`<${NotGiven} />`}</dd>
    <dt>Clinic or hospital</dt><dd>${rx.clinic || html`<${NotGiven} />`}</dd>
    <dt>Reason</dt><dd>${rx.reason || html`<${NotGiven} />`}</dd>
    ${rx.notes && html`<dt>Notes</dt><dd class="prewrap">${rx.notes}</dd>`}
  </dl>`;

// ---------- Corrections and history ----------
const DETAIL_FIELDS = ['prescribedOn', 'prescriber', 'clinic', 'reason', 'notes'];
const CHANGE_LABELS = [
  ['patientId', 'Patient'],
  ['prescribedOn', 'Date prescribed'],
  ['prescriber', 'Prescriber'],
  ['clinic', 'Clinic or hospital'],
  ['reason', 'Reason'],
  ['notes', 'Notes'],
];
const medicineLine = (m) => MEDICINE_FIELDS.map(([key]) => m[key]).filter(Boolean).join(', ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The parts that can be corrected, always in the same order so they can be compared.
const snapshot = (rx) => ({
  patientId: rx.patientId,
  ...Object.fromEntries(DETAIL_FIELDS.map((key) => [key, rx[key].trim()])),
  medicines: rx.medicines.map((m) => Object.fromEntries(MEDICINE_FIELDS.map(([key]) => [key, (m[key] ?? '').trim()]))),
});

function Changes({ before, after, patients }) {
  const show = (key, value) => {
    if (key === 'patientId') return html`<${Identity} patient=${patients[value]} />`;
    if (!value) return html`<${NotGiven} />`;
    return key === 'prescribedOn' ? formatDate(value) : value;
  };
  const medicineList = (list, other, Tag) => {
    const others = other.map(medicineLine);
    return html`<ul>${list.map(medicineLine).map((line, i) => html`<li key=${i}>${others.includes(line) ? line : html`<${Tag}>${line}<//>`}</li>`)}</ul>`;
  };
  return html`
    <dl class="changes">
      ${CHANGE_LABELS.filter(([key]) => before[key] !== after[key]).map(([key, label]) => html`
        <dt key=${key}>${label}</dt>
        <dd><p><b>Was</b> <del>${show(key, before[key])}</del></p><p><b>Now</b> <ins>${show(key, after[key])}</ins></p></dd>`)}
      ${!same(before.medicines, after.medicines) && html`
        <dt>Medicines</dt>
        <dd><b>Was</b>${medicineList(before.medicines, after.medicines, 'del')}<b>Now</b>${medicineList(after.medicines, before.medicines, 'ins')}</dd>`}
    </dl>`;
}

function History({ rx, patients }) {
  const entries = rx.history.map((entry, i) => ({ ...entry, after: rx.history[i + 1]?.before ?? rx })).reverse();
  return html`
    <section class="history">
      <h2>History</h2>
      <ol>
        ${entries.map((h) => html`
          <li key=${h.at} class="card">
            <p><strong>${h.action === 'voided' ? 'Voided' : 'Corrected'}</strong> by ${h.by}, ${formatTime(h.at)}</p>
            <p>Reason: ${h.why}</p>
            ${h.action !== 'voided' && html`
              <${Changes} before=${snapshot(h.before)} after=${snapshot(h.after)} patients=${patients} />
              <details><summary>Full version before this change</summary>
                <p><${Identity} patient=${patients[h.before.patientId]} /></p>
                <${Details} rx=${h.before} /><${Medicines} medicines=${h.before.medicines} />
              </details>`}
          </li>`)}
        <li class="card"><p><strong>Saved</strong> by ${rx.savedBy}, ${formatTime(rx.savedAt)}</p>${rx.autoRead && html`<p>The medicines were first filled in by automatic reading.</p>`}</li>
      </ol>
    </section>`;
}

function VoidForm({ rx, onDone, onCancel }) {
  const [why, setWhy] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const input = useRef();
  useEffect(() => input.current?.focus(), []);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/api/prescriptions/${rx.id}/void`, { revision: rx.revision, why });
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return html`
    <form class="card void-form" novalidate onSubmit=${submit}>
      <h2>Void this prescription?</h2>
      <p>Use this when it should never have been saved, such as a duplicate or the wrong photo. It stays on record, marked as voided. This can't be undone.</p>
      ${error && !error.fields.why && html`<${Alert}>${error.message}<//>`}
      <${Field} label="Why are you voiding it?" inputRef=${input} value=${why} onInput=${(e) => setWhy(e.target.value)} error=${error?.fields.why} />
      <div class="actions">
        <button class="danger" disabled=${busy}>Void prescription</button>
        <button type="button" class="secondary" onClick=${onCancel}>Keep it</button>
      </div>
    </form>`;
}

function CorrectionPage({ id }) {
  const { data, error, loading, reload } = useLoad(`/api/prescriptions/${id}`);
  if (loading) return html`<${Loading} />`;
  if (error) return html`<${LoadProblem} error=${error} reload=${reload} />`;
  if (data.prescription.voided) return html`<${Alert}>This prescription was voided, so it can't be changed.<//><p><a href=${`#/prescriptions/${id}`}>Back to the prescription</a></p>`;
  return html`<${Editor} existing=${data.prescription} existingPatient=${data.patient} />`;
}

const storedFiles = (rx) => rx.files.map((f) => ({ ...f, url: `/api/files/${f.id}` }));

// Used for a new upload, and for correcting a saved prescription ("existing").
function Editor({ patientId, existing, existingPatient }) {
  const [files, setFiles] = useState(() => (existing ? storedFiles(existing) : []));
  const [patient, setPatient] = useState(existingPatient ?? null);
  const [form, setForm] = useState(() => Object.fromEntries(DETAIL_FIELDS.map((key) => [key, existing?.[key] ?? ''])));
  const [medicines, setMedicines] = useState(() => existing?.medicines.map((m) => ({ ...emptyMedicine(), ...m })) ?? [emptyMedicine()]);
  const [autoRead, setAutoRead] = useState(false);
  const [why, setWhy] = useState('');
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const urls = useRef([]);
  const [reading, setReading] = useState({ status: existing ? 'none' : 'starting' });
  const readingNow = useRef(null);

  useEffect(() => {
    if (patientId) api('GET', `/api/patients/${patientId}`).then((d) => setPatient(d.patient), setError);
  }, [patientId]);
  useEffect(() => () => { unsaved = false; readingNow.current?.abort(); urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  useEffect(() => window.scrollTo(0, 0), [checking]);

  const addFiles = (chosen) => {
    const bad = chosen.find((f) => !ACCEPTED.split(',').includes(f.type));
    const big = chosen.find((f) => f.size > 10 * 1024 * 1024);
    const message = bad
      ? `${bad.name} can't be used. Add a JPEG, PNG, WebP or PDF. If it's an iPhone HEIC photo, save it as JPEG first.`
      : big ? `${big.name} is larger than 10 MB.`
      : files.length + chosen.length > 5 ? 'Add up to 5 files per prescription.' : null;
    if (message) return setError({ message, fields: {} });
    setError(null);
    setFiles([...files, ...chosen.map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { file, url, name: file.name, type: file.type };
    })]);
  };

  // The medicines are read once there is both a file and a patient. The patient
  // comes first so their name can be taken out of the text that is sent.
  const read = async () => {
    if (!medicines.every(isBlank) && !confirm('Replace the medicines below with a new reading?')) return;
    readingNow.current?.abort();
    const mine = (readingNow.current = new AbortController());
    setReading({ status: 'reading' });
    setError(null);
    try {
      const body = new FormData();
      body.set('data', JSON.stringify({ patientId: patient.id }));
      files.forEach(({ file }) => body.append('files', file));
      const found = await api('POST', '/api/read-medicines', body, mine.signal);
      if (mine.signal.aborted) return;
      setMedicines(found.medicines.map((m) => ({ ...emptyMedicine(), ...m })));
      setReading({ status: 'done' });
      setAutoRead(true);
    } catch (err) {
      if (!mine.signal.aborted) setReading({ status: 'failed', message: err.message });
    }
  };
  const stopReading = () => { readingNow.current?.abort(); setReading({ status: 'ready' }); };
  const removeFiles = () => {
    readingNow.current?.abort();
    // Medicines read from a file must not stay behind when that file is removed.
    if (autoRead) setMedicines([emptyMedicine()]);
    setAutoRead(false);
    setReading({ status: 'starting' });
    setFiles([]);
  };
  useEffect(() => {
    if (existing || !files.length) return;
    if (!patient) readingNow.current?.abort();
    let current = true;
    api('GET', '/api/reading').then(({ ready }) => {
      if (!current) return;
      if (!ready) setReading({ status: 'off' });
      else if (!medicines.every(isBlank)) setReading({ status: 'ready' });
      else if (!patient) setReading({ status: 'waiting' });
      else read();
    }, (err) => current && setReading({ status: 'failed', message: err.message }));
    return () => { current = false; };
  }, [files, Boolean(patient)]);

  const bind = (key) => ({ value: form[key], onInput: (e) => setForm({ ...form, [key]: e.target.value }), error: error?.fields[key] });
  const setMedicine = (key, field, value) => setMedicines(medicines.map((m) => (m.key === key ? { ...m, [field]: value, unsure: { ...m.unsure, [field]: undefined } } : m)));
  const filled = medicines.filter((m) => !isBlank(m));
  const unclear = filled.flatMap((m) => {
    const labels = MEDICINE_FIELDS.filter(([key]) => m.unsure?.[key]).map(([, label]) => label.toLowerCase());
    return labels.length ? [`${m.name} (${labels.join(', ')})`] : [];
  });
  const entered = snapshot({ ...form, patientId: patient?.id, medicines: filled });
  const saved = existing && snapshot(existing);
  const changed = existing ? !same(entered, saved) : files.length > 0;
  useEffect(() => { unsaved = changed; }, [changed]);
  const back = existing ? `#/prescriptions/${existing.id}` : patientId ? `#/patients/${patientId}` : '#/';

  const check = (e) => {
    e.preventDefault();
    const fields = {};
    if (!patient) fields.patientId = 'Choose a patient';
    if (!form.prescribedOn) fields.prescribedOn = 'Enter the date on the prescription';
    else if (form.prescribedOn > today()) fields.prescribedOn = "The date can't be in the future";
    else if (patient && form.prescribedOn < patient.dateOfBirth) fields.prescribedOn = "This is before the patient's date of birth";
    if (!filled.length) fields[`medicine-${medicines[0].key}`] = 'Enter at least one medicine';
    for (const m of filled) if (!m.name.trim()) fields[`medicine-${m.key}`] = 'Enter the medicine name';
    // Reading found something here, so an empty row must not be dropped silently.
    for (const m of medicines) if (isBlank(m) && m.unsure?.name) fields[`medicine-${m.key}`] = medicines.length > 1 ? 'Enter this medicine, or remove it' : 'Enter this medicine';
    if (Object.keys(fields).length) return setError({ message: `Fix ${plural(Object.keys(fields).length, 'thing')} before you continue.`, fields });
    if (!changed) return setError({ message: 'Nothing has changed yet. Correct something first, or cancel.', fields });
    setError(null);
    setChecking(true);
  };

  const save = async (allowDuplicateFile = false) => {
    setBusy(true);
    setError(null);
    try {
      if (existing) {
        await api('PUT', `/api/prescriptions/${existing.id}`, { ...entered, revision: existing.revision, why });
        unsaved = false;
        location.hash = `#/prescriptions/${existing.id}/corrected`;
        return;
      }
      const body = new FormData();
      body.set('data', JSON.stringify({ ...entered, autoRead, requestId: requestId.current, allowDuplicateFile }));
      files.forEach(({ file }) => body.append('files', file));
      const { id } = await api('POST', '/api/prescriptions', body);
      unsaved = false;
      location.hash = `#/prescriptions/${id}/saved`;
    } catch (err) {
      setError(err);
      setBusy(false);
      if (Object.keys(err.fields).some((key) => key !== 'why')) setChecking(false);
    }
  };

  if (!files.length) {
    return html`
      <p class="back"><a href=${back}>Cancel</a></p>
      <h1>Upload prescription</h1>
      ${patient && html`<p>For <${Identity} patient=${patient} /></p>`}
      ${error && html`<${Alert}>${error.message}<//>`}
      <${FilePicker} onFiles=${addFiles} />`;
  }

  return html`
    <p class="back"><a href=${back}>Cancel</a></p>
    <h1>${checking ? 'Check before saving' : existing ? 'Correct prescription' : 'Enter the details'}</h1>
    <div class="split">
      <div class="original">
        <${Viewer} files=${files} />
        ${!checking && !existing && html`
          <div class="actions">
            ${files.length < 5 && html`<${FilePicker} compact onFiles=${addFiles} />`}
            <button type="button" class="secondary" onClick=${removeFiles}>Remove ${files.length > 1 ? 'files' : 'file'}</button>
          </div>`}
      </div>
      ${checking
        ? html`
          <div class="card">
            ${error && html`
              <${Alert} kind=${error.code === 'duplicate_file' ? 'warning' : 'error'}>
                <p>${error.fields.why ?? error.message}</p>
                ${error.code === 'duplicate_file' && html`
                  <ul class="list">${error.matches.map((m) => html`<li key=${m.id} class="row"><${Identity} patient=${m.patient} /><a href=${`#/prescriptions/${m.id}`} target="_blank" rel="noopener">Open ${formatDate(m.prescribedOn)}${m.voided ? ' (voided)' : ''}</a></li>`)}</ul>
                  <button class="secondary" disabled=${busy} onClick=${() => save(true)}>Save it again anyway</button>`}
              <//>`}
            <p>${existing ? 'Compare this with the original. The earlier version stays in the history.' : 'Compare this with the original. You can correct it later, and every change is kept in its history.'}</p>
            ${existing && patient.id !== existingPatient.id && html`<div class="alert warning"><p>This moves the prescription to a different patient. Check that both are right.</p></div>`}
            ${existing && html`
              <h2>What you're changing</h2>
              <${Changes} before=${saved} after=${entered} patients=${{ [patient.id]: patient, [existingPatient.id]: existingPatient }} />
              <h2>The corrected prescription</h2>`}
            <div class="picked big"><${Identity} patient=${patient} /></div>
            <${Allergies} patient=${patient} />
            <${Details} rx=${form} />
            ${autoRead && html`
              <div class="alert warning"><p><strong>The medicines were filled in automatically.</strong> Compare every name, strength and dose with the original.</p>
                ${unclear.length > 0 && html`<p>Still marked as unclear: ${unclear.join('; ')}.</p>`}</div>`}
            <${Medicines} medicines=${filled} />
            ${existing && html`<${Field} label="Why are you correcting it?" value=${why} onInput=${(e) => setWhy(e.target.value)} error=${error?.fields.why} />`}
            <div class="actions">
              <button class="primary" disabled=${busy} onClick=${() => save()}>${busy ? 'Saving…' : existing ? 'Save correction' : 'Save prescription'}</button>
              <button class="secondary" disabled=${busy} onClick=${() => { setError(null); setChecking(false); }}>Go back and edit</button>
            </div>
          </div>`
        : html`
          <div class="card">
            ${error && html`<${Alert}>${error.message}<//>`}
            <h2>Patient</h2>
            <${PatientPicker} patient=${patient} onPick=${setPatient} error=${error?.fields.patientId} />
            <form novalidate onSubmit=${check}>
              <h2>Prescription</h2>
              <div class="grid">
                <${Field} label="Date prescribed" type="date" max=${today()} ...${bind('prescribedOn')} />
                <${Field} label="Prescriber (optional)" ...${bind('prescriber')} />
                <${Field} label="Clinic or hospital (optional)" ...${bind('clinic')} />
                <${Field} label="Reason (optional)" ...${bind('reason')} />
              </div>
              <h2>Medicines</h2>
              <${ReadingStatus} reading=${reading} autoRead=${autoRead} onRead=${read} onStop=${stopReading} />
              ${reading.status !== 'reading' && html`<p class="hint">Copy what's written. Leave anything you can't read empty.</p>`}
              ${reading.status !== 'reading' && medicines.map((m, i) => html`
                <fieldset key=${m.key} class="medicine">
                  <legend>Medicine ${i + 1}</legend>
                  <div class="grid three">
                    ${MEDICINE_FIELDS.map(([key, label, example]) => html`
                      <${Field} key=${key} label=${label} placeholder=${`e.g. ${example}`} value=${m[key]} onInput=${(e) => setMedicine(m.key, key, e.target.value)} mark=${MARKS[m.unsure?.[key]]} error=${key === 'name' ? error?.fields[`medicine-${m.key}`] : undefined} />`)}
                  </div>
                  ${medicines.length > 1 && html`<button type="button" class="link" onClick=${() => setMedicines(medicines.filter((x) => x.key !== m.key))}>Remove medicine ${i + 1}</button>`}
                </fieldset>`)}
              ${reading.status !== 'reading' && html`<button type="button" class="secondary" onClick=${() => setMedicines([...medicines, emptyMedicine()])}>Add another medicine</button>`}
              <${Field} wide as="textarea" rows="2" label="Notes (optional)" ...${bind('notes')} />
              <div class="actions"><button class="primary" disabled=${reading.status === 'reading'}>Check details</button></div>
            </form>
          </div>`}
    </div>`;
}

const NOTICES = { saved: 'Prescription saved.', corrected: 'Correction saved. The earlier version is in the history below.' };

function PrescriptionPage({ id, notice }) {
  const { data, error, loading, reload } = useLoad(`/api/prescriptions/${id}`);
  const [voiding, setVoiding] = useState(false);
  if (loading) return html`<${Loading} />`;
  if (error) return html`<${LoadProblem} error=${error} reload=${reload} />`;
  const { prescription: rx, patient, patients } = data;
  const lastChange = rx.history.at(-1);
  return html`
    <p class="back"><a href=${`#/patients/${patient.id}`}>All prescriptions for ${patient.fullName}</a></p>
    ${NOTICES[notice] && !rx.voided && html`<div class="alert success" role="status">${NOTICES[notice]} ${notice === 'saved' && html`<a href=${`#/upload/${patient.id}`}>Upload another for this patient</a>`}</div>`}
    ${rx.voided && html`<div class="alert error"><p><strong>Voided. Don't use this prescription.</strong></p><p>${lastChange.by}, ${formatTime(lastChange.at)}. Reason: ${lastChange.why}</p></div>`}
    <div class="page-head">
      <h1>Prescription, ${formatDate(rx.prescribedOn)}</h1>
      ${!rx.voided && !voiding && html`
        <div class="actions">
          <a class="button secondary" href=${`#/prescriptions/${rx.id}/correct`}>Correct a mistake</a>
          <button class="secondary" onClick=${() => setVoiding(true)}>Void</button>
        </div>`}
    </div>
    ${voiding && !rx.voided && html`<${VoidForm} rx=${rx} onCancel=${() => setVoiding(false)} onDone=${reload} />`}
    <div class="split">
      <div class="original"><${Viewer} files=${storedFiles(rx)} /></div>
      <div class="card">
        <div class="picked big"><${Identity} patient=${patient} /></div>
        <${Allergies} patient=${patient} />
        <${Details} rx=${rx} />
        <${Medicines} medicines=${rx.medicines} />
      </div>
    </div>
    <${History} rx=${rx} patients=${patients} />`;
}

// ---------- App ----------
function Page({ hash }) {
  const [section, id, extra] = hash.replace(/^#\/?/, '').split('/');
  if (!section) return html`<${Home} />`;
  if (section === 'patients' && id === 'new') return html`<${NewPatient} />`;
  if (section === 'patients' && id) return html`<${PatientPage} key=${id} id=${id} />`;
  if (section === 'prescriptions' && extra === 'correct') return html`<${CorrectionPage} key=${id} id=${id} />`;
  if (section === 'prescriptions' && id) return html`<${PrescriptionPage} key=${id} id=${id} notice=${extra} />`;
  if (section === 'upload') return html`<${Editor} key=${id ?? 'new'} patientId=${id} />`;
  return html`<h1>Page not found</h1><p><a href="#/">Back to search</a></p>`;
}

function App() {
  const [account, setAccount] = useState(null);
  const [started, setStarted] = useState(false);
  const [locked, setLocked] = useState(false);
  const [problem, setProblem] = useState(null);
  const [hash, setHash] = useState(location.hash);
  const shown = useRef(location.hash);

  useEffect(() => {
    api('GET', '/api/status').then((s) => { setAccount(s); setStarted(s.loggedIn); }, setProblem);
    onLoggedOut = () => setLocked(true);

    const onHash = () => {
      if (location.hash === shown.current) return;
      if (unsaved && !confirm('Leave without saving this prescription?')) {
        history.pushState(null, '', shown.current || '#/');
        return;
      }
      shown.current = location.hash;
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    const onLeave = (e) => { if (unsaved) e.preventDefault(); };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', onLeave);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('beforeunload', onLeave); };
  }, []);

  // Keep the session alive while the doctor is active, and lock when they stop.
  useEffect(() => {
    if (!started || locked) return;
    let lastActive = Date.now();
    let lastPing = Date.now();
    const lock = () => { setLocked(true); api('POST', '/api/logout').catch(() => {}); };
    const onActivity = () => {
      if (Date.now() - lastActive > IDLE_MS) return lock();
      lastActive = Date.now();
      if (lastActive - lastPing > 60_000) { lastPing = lastActive; api('GET', '/api/ping').catch(() => {}); }
    };
    const timer = setInterval(() => { if (Date.now() - lastActive > IDLE_MS) lock(); }, 5_000);
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'];
    events.forEach((name) => window.addEventListener(name, onActivity, { passive: true }));
    return () => { clearInterval(timer); events.forEach((name) => window.removeEventListener(name, onActivity)); };
  }, [started, locked]);

  if (problem) return html`<main class="login"><${Alert}>${problem.message}<//><button class="primary" onClick=${() => location.reload()}>Try again</button></main>`;
  if (!account) return html`<main class="login"><${Loading} /></main>`;

  const logOut = async () => {
    if (unsaved && !confirm('Log out without saving this prescription?')) return;
    unsaved = false;
    await api('POST', '/api/logout').catch(() => {});
    location.hash = '#/';
    location.reload();
  };
  const loggedIn = (name) => { setAccount({ needsSetup: false, name }); setStarted(true); setLocked(false); };

  // While locked, the page stays loaded but hidden, so a half-filled form survives.
  return html`
    ${(!started || locked) && html`<${Login} setup=${account.needsSetup} setupCode=${account.needsSetupCode} locked=${started && locked} onDone=${loggedIn} />`}
    ${started && html`
      <div hidden=${locked}>
        <header class="top"><a class="brand" href="#/">Prescription Manager</a>
          <span class="tag">Made-up patients only</span>
          <span class="who">${account.name} <button class="link" onClick=${logOut}>Log out</button></span></header>
        <main><${Page} hash=${hash} /></main>
      </div>`}`;
}

render(html`<${App} />`, document.getElementById('app'));
