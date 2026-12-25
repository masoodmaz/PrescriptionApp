import { z } from 'zod';

export const today = () => new Date().toLocaleDateString('sv-SE');

const text = (max = 200) => z.string().trim().max(max, `Use ${max} characters or fewer`);

const date = (missing) =>
  z.string({ error: missing }).trim().superRefine((value, ctx) => {
    if (!value) return ctx.addIssue({ code: 'custom', message: missing });
    const parsed = new Date(`${value}T00:00:00Z`);
    const real = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
    if (!real || value < '1900-01-01') return ctx.addIssue({ code: 'custom', message: 'Enter a real date' });
    if (value > today()) ctx.addIssue({ code: 'custom', message: "The date can't be in the future" });
  });

const password = z.string().min(10, 'Use at least 10 characters').max(200);

export const setupSchema = z.object({
  name: text().min(1, 'Enter your name'),
  username: text(60).min(1, 'Choose a username'),
  password,
  setupCode: z.string().max(200).default(''),
});

export const loginSchema = z.object({ username: z.string().max(200), password: z.string().max(200) });

export const patientSchema = z
  .object({
    fullName: text().min(1, "Enter the patient's name"),
    dateOfBirth: date('Enter the date of birth'),
    phone: text(40).default(''),
    notes: text(2000).default(''),
    allergyStatus: z.enum(['not_asked', 'none_known', 'listed']),
    allergies: text(1000).default(''),
  })
  .superRefine((p, ctx) => {
    if (p.allergyStatus === 'listed' && !p.allergies) {
      ctx.addIssue({ code: 'custom', path: ['allergies'], message: 'List the allergies, or choose another option' });
    }
  })
  .transform((p) => (p.allergyStatus === 'listed' ? p : { ...p, allergies: '' }));

const prescriptionFields = {
  patientId: z.string({ error: 'Choose a patient' }).min(1, 'Choose a patient'),
  prescribedOn: date('Enter the date on the prescription'),
  prescriber: text().default(''),
  clinic: text().default(''),
  reason: text(500).default(''),
  notes: text(2000).default(''),
  medicines: z
    .array(
      z.object({
        name: text().min(1, 'Enter the medicine name'),
        strength: text().default(''),
        dose: text().default(''),
        frequency: text().default(''),
        duration: text().default(''),
        instructions: text(500).default(''),
      }),
    )
    .min(1, 'Add at least one medicine')
    .max(50),
};
const why = (missing) => z.string({ error: missing }).trim().min(1, missing).max(500, 'Use 500 characters or fewer');

export const prescriptionSchema = z.object({ requestId: z.uuid(), autoRead: z.boolean().default(false), ...prescriptionFields });
export const correctionSchema = z.object({ ...prescriptionFields, why: why("Say why you're correcting this") });
export const voidSchema = z.object({ why: why("Say why you're voiding this") });

export const searchSchema = z.object({ q: z.string().max(200).default('') });

// Look at the bytes, never the file name or the type the browser claims.
export function fileType(buffer) {
  const ascii = (start, end) => buffer.toString('latin1', start, end);
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (ascii(4, 8) === 'ftyp' && /^(hei|hev|mif1|msf1)/.test(ascii(8, 12))) return 'heic';
  return null;
}
