function escapePdf(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Minimal one-page PDF writer so receipts export without extra packages. */
export function buildSimplePdf(title: string, lines: string[]): Uint8Array {
  const contentLines = [
    "BT",
    "/F1 16 Tf",
    "50 780 Td",
    `(${escapePdf(title)}) Tj`,
    "/F1 10 Tf",
    "0 -24 Td",
    ...lines.flatMap((line, index) => [
      index === 0 ? "" : "0 -14 Td",
      `(${escapePdf(line).slice(0, 110)}) Tj`,
    ]),
    "ET",
  ].filter(Boolean);
  const stream = contentLines.join("\n");
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let offset = 9;
  const offsets = [0];
  let body = "%PDF-1.4\n";
  for (const obj of objects) {
    offsets.push(offset);
    body += obj;
    offset += obj.length;
  }
  const xrefStart = body.length;
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return new TextEncoder().encode(body);
}
