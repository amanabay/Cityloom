/**
 * Minimal single-page PDF from a canvas image.
 * No external PDF library — embeds a JPEG of the composed plan page.
 */

function toJpegBytes(
  canvas: HTMLCanvasElement,
  quality = 0.9
): { bytes: Uint8Array; width: number; height: number } {
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const base64 = dataUrl.split(",")[1] ?? "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, width: canvas.width, height: canvas.height };
}

/**
 * Build a one-page A4 PDF with the canvas image centered and aspect-preserved.
 */
export function canvasToPdfBlob(canvas: HTMLCanvasElement): Blob {
  const { bytes: jpeg, width, height } = toJpegBytes(canvas);

  const pageW = 595.28; // A4 width in points
  const pageH = 841.89; // A4 height
  const scale = Math.min(pageW / width, pageH / height);
  const imgW = width * scale;
  const imgH = height * scale;
  const ox = (pageW - imgW) / 2;
  const oy = (pageH - imgH) / 2;

  const parts: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let offset = 0;
  const write = (s: string | Uint8Array) => {
    const chunk = typeof s === "string" ? encoder.encode(s) : s;
    parts.push(chunk);
    offset += chunk.length;
  };

  write("%PDF-1.4\n");
  const objOffsets: number[] = [0];

  const writeObj = (n: number, content: string) => {
    objOffsets[n] = offset;
    write(`${n} 0 obj\n${content}\nendobj\n`);
  };

  writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  writeObj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  writeObj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>`
  );

  const stream = `q\n${imgW.toFixed(2)} 0 0 ${imgH.toFixed(2)} ${ox.toFixed(2)} ${oy.toFixed(2)} cm\n/Im1 Do\nQ\n`;
  writeObj(
    4,
    `<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}endstream`
  );

  // Image XObject with binary JPEG
  objOffsets[5] = offset;
  const imgDict = `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`;
  write("5 0 obj\n");
  write(imgDict);
  write(jpeg);
  write("\nendstream\nendobj\n");

  const xrefStart = offset;
  write(`xref\n0 6\n`);
  write("0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    write(`${String(objOffsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  write(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );

  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return new Blob([out], { type: "application/pdf" });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function planPdfFilename(title: string): string {
  const slug =
    (title || "plan")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "plan";
  return `cityloom-plan-${slug}.pdf`;
}
