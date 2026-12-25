// Adds made-up patients and prescriptions. Does nothing if there are patients already.
import { randomUUID } from 'node:crypto';
import { samplePdf } from './sample-pdf.js';
import { DEFAULT_DATA_DIR, openStore } from './store.js';

const PATIENTS = [
  ['Maria Santos', '1984-03-12', 'listed', 'Penicillin (rash)'],
  ['Maria Santos', '1959-11-30', 'none_known', ''],
  ['Zoë Müller', '1991-07-04', 'not_asked', ''],
  ['Omar Khan', '1972-01-22', 'none_known', ''],
  ['Priya Nair', '2001-09-15', 'listed', 'Ibuprofen (wheezing)'],
  ['Tom Barker', '1948-05-08', 'none_known', ''],
  ['Chloé Dubois', '1996-12-19', 'not_asked', ''],
  ['Samuel Osei', '1965-08-27', 'listed', 'Latex (swelling)'],
  ['Hana Suzuki', '2015-04-02', 'none_known', ''],
  ['Jakub Nowak', '1979-10-11', 'not_asked', ''],
  ['Leila Haddad', '1988-06-25', 'none_known', ''],
  ['Peter Lindqvist', '1953-02-14', 'listed', 'Codeine (vomiting)'],
  ['Grace Mwangi', '1999-01-06', 'none_known', ''],
  ['Daniel Rossi', '1983-09-29', 'not_asked', ''],
  ['Aisha Bello', '1976-03-17', 'none_known', ''],
  ["Siobhán O'Neill", '1968-12-01', 'listed', 'Aspirin (hives)'],
  ['Mateo García', '2009-07-21', 'none_known', ''],
  ['Ingrid Hansen', '1945-10-05', 'none_known', ''],
  ['Wei Chen', '1993-05-13', 'not_asked', ''],
  ['Ruth Cohen', '1961-04-24', 'none_known', ''],
];
const MEDICINES = [
  ['Seasonal allergy', ['Cetirizine', '10 mg', '1 tablet', 'once a day', '30 days', 'Can be taken with or without food']],
  ['Dry skin', ['Emollient cream', '', 'Thin layer', 'twice a day', '28 days', 'Apply after washing']],
  ['Low vitamin D', ['Vitamin D3', '1000 IU', '1 capsule', 'once a day', '90 days', 'Take with a meal']],
  ['Heartburn', ['Omeprazole', '20 mg', '1 capsule', 'once a day', '28 days', 'Before breakfast']],
  ['Low iron', ['Ferrous sulfate', '200 mg', '1 tablet', 'once a day', '60 days', 'May darken stools']],
  ['Dry eyes', ['Hypromellose eye drops', '0.3%', '1 drop each eye', '4 times a day', '30 days', 'Remove contact lenses first']],
];
const PRESCRIBERS = ['Dr E. Sample', 'Dr J. Example', 'Dr K. Placeholder'];
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

try {
  const store = await openStore(process.env.DATA_DIR ?? DEFAULT_DATA_DIR);
  try {
    if ((await store.listPatients()).length) {
      console.log('There are patients already, so nothing was added.');
    } else {
      const patients = [];
      for (const [i, [fullName, dateOfBirth, allergyStatus, allergies]] of PATIENTS.entries()) {
        patients.push(await store.createPatient({ fullName, dateOfBirth, phone: `01632 960${String(100 + i * 7)}`, notes: 'SAMPLE: made-up patient', allergyStatus, allergies }));
      }
      for (let i = 0; i < 40; i++) {
        const patient = patients[(i * 7) % patients.length];
        const picks = i % 3 ? [MEDICINES[i % 6]] : [MEDICINES[i % 6], MEDICINES[(i + 1) % 6]];
        const rx = {
          prescribedOn: daysAgo(5 + i * 9),
          prescriber: PRESCRIBERS[i % 3],
          clinic: 'Sample Street Clinic',
          reason: picks.map(([reason]) => reason).join('; '),
          medicines: picks.map(([, [name, strength, dose, frequency, duration, instructions]]) => ({ name, strength, dose, frequency, duration, instructions })),
        };
        const buffer = samplePdf({ ...rx, patientName: patient.fullName, dateOfBirth: patient.dateOfBirth });
        await store.createPrescription(
          { ...rx, requestId: randomUUID(), patientId: patient.id, notes: 'SAMPLE: made-up prescription', savedBy: 'Sample data' },
          [{ name: `sample-${i + 1}.pdf`, type: 'application/pdf', buffer }],
        );
      }
      console.log(`Added ${patients.length} made-up patients and 40 prescriptions to ${store.dir}`);
    }
  } finally {
    store.close();
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
