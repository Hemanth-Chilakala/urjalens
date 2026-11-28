import { passport } from "./index";
/** Small, valid development PDF. This module is eliminated from the real-API build. */
export function downloadFixturePassport(period: string, product: string) {
  const carbon = passport(product, period);
  const f = (v: number | null | undefined) => (v == null ? "-" : v.toFixed(3));
  const lines = [
    "UrjaLens - Illustrative supplier emissions worksheet",
    "SIMULATED - UNVERIFIED - DEVELOPMENT FIXTURE",
    carbon.installation,
    `Product: ${carbon.product}`,
    `Period: ${carbon.period_start} to ${carbon.period_end} (${period})`,
    "",
    `Direct: ${f(carbon.direct_t_co2_per_t)} t CO2 / t good`,
    `Precursor (pig iron): ${f(carbon.precursor_t_co2_per_t)} t CO2 / t good`,
    `CBAM embedded (direct + precursor): ${f(carbon.cbam_embedded_t_co2_per_t)}`,
    `Other upstream (FeSi/FeSiMg): ${f(carbon.other_upstream_t_co2_per_t)}`,
    `Indirect electricity: ${f(carbon.indirect_t_co2_per_t)} t CO2 / t good`,
    `Total footprint: ${f(carbon.total_t_co2_per_t)} t CO2 / t good`,
    "",
    "Electricity is reported separately for buyer Scope 3.",
    "CN heading match is illustrative. Provenance: simulated.",
  ];
  const escape = (s: string) =>
    s.replace(/[^\x20-\x7e]/g, "-").replace(/[()\\]/g, "\\$&");
  const stream = `BT /F1 12 Tf 48 790 Td 20 TL ${lines.map((s, i) => `${i ? "T* " : ""}(${escape(s)}) Tj`).join("\n")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `UrjaLens_Emissions_Worksheet_${product}_${period}_FIXTURE.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
