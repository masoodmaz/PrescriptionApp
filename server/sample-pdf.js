// Writes a one-page text PDF, so made-up prescriptions have an original to look at.
const escape = (text) => text.replace(/[\\()]/g, '\\$&');

export function samplePdf({ clinic, patientName, dateOfBirth, prescribedOn, prescriber, reason, medicines }) {
  const lines = [
    [20, 'SAMPLE - NOT A REAL PRESCRIPTION'],
    [16, clinic],
    [12, `Date: ${prescribedOn}`],
    [12, `Patient: ${patientName}`],
    [12, `Date of birth: ${dateOfBirth}`],
    [12, `Reason: ${reason}`],
    [16, 'Rx'],
    ...medicines.flatMap((m, i) => [
      [14, `${i + 1}. ${m.name} ${m.strength}`],
      [12, `     ${m.dose}, ${m.frequency}, ${m.duration}. ${m.instructions}`],
    ]),
    [12, `Prescriber: ${prescriber}`],
  ];
  let y = 790;
  const content = lines.map(([size, text]) => `BT /F1 ${size} Tf 50 ${(y -= size + 16)} Td (${escape(text)}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
