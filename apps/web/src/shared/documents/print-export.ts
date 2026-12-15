// A PDF through the browser's own print dialog ("Save as PDF"): it lays out any script, Vietnamese
// included, with the fonts already on the device, and needs no library.
import type { DocumentInput } from "#src/shared/documents/docx-export.ts";
import type { Block, Inline } from "#src/shared/documents/markdown-blocks.ts";

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);

const inlinesHtml = (inlines: readonly Inline[]): string =>
  inlines
    .map((inline) => {
      let html = escapeHtml(inline.text);
      if (inline.code === true) html = `<code>${html}</code>`;
      if (inline.italic === true) html = `<em>${html}</em>`;
      if (inline.bold === true) html = `<strong>${html}</strong>`;
      return html;
    })
    .join("");

function blockHtml(block: Block): string {
  switch (block.kind) {
    case "heading":
      return `<h${String(block.level + 1)}>${inlinesHtml(block.inlines)}</h${String(block.level + 1)}>`;
    case "paragraph":
      return `<p>${inlinesHtml(block.inlines)}</p>`;
    case "list": {
      const tag = block.isOrdered ? "ol" : "ul";
      const items = block.items.map((item) => `<li>${inlinesHtml(item)}</li>`).join("");
      return `<${tag}>${items}</${tag}>`;
    }
    case "table": {
      const head = block.header.map((cell) => `<th>${inlinesHtml(cell)}</th>`).join("");
      const rows = block.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${inlinesHtml(cell)}</td>`).join("")}</tr>`)
        .join("");
      return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    case "code":
      return `<pre>${escapeHtml(block.text)}</pre>`;
    case "rule":
      return "<hr>";
  }
}

/** Every text is escaped: an answer can never add markup or script to the page. */
export function documentHtml(input: DocumentInput): string {
  const subtitle =
    input.subtitle === undefined ? "" : `<p class="subtitle">${escapeHtml(input.subtitle)}</p>`;
  return `<h1>${escapeHtml(input.title)}</h1>${subtitle}${input.blocks.map(blockHtml).join("")}`;
}

const PRINT_CSS = `
@media screen { [data-print-document] { display: none !important; } }
@media print {
  @page { margin: 2cm; }
  html, body { background: #fff !important; }
  body > *:not([data-print-document]) { display: none !important; }
  [data-print-document] { display: block; color: #000; font: 12pt/1.5 "Times New Roman", serif; }
  [data-print-document] h1 { font-size: 22pt; margin: 0 0 4pt; }
  [data-print-document] .subtitle { font-style: italic; margin: 0 0 16pt; }
  [data-print-document] h2 { font-size: 16pt; margin: 16pt 0 6pt; }
  [data-print-document] h3 { font-size: 14pt; margin: 12pt 0 4pt; }
  [data-print-document] h4 { font-size: 12pt; margin: 10pt 0 4pt; }
  [data-print-document] table { border-collapse: collapse; width: 100%; margin: 8pt 0; }
  [data-print-document] th, [data-print-document] td { border: 1px solid #888; padding: 4pt 6pt; text-align: left; vertical-align: top; }
  [data-print-document] th { background: #d9e2f3; }
  [data-print-document] pre { background: #f2f2f2; padding: 6pt; white-space: pre-wrap; font: 10pt "Courier New", monospace; }
  [data-print-document] h2, [data-print-document] h3, [data-print-document] tr { break-inside: avoid; }
}`;

export function printDocument(input: DocumentInput, host: Window = window): void {
  const page = host.document;
  const style = page.createElement("style");
  style.textContent = PRINT_CSS;
  const container = page.createElement("article");
  container.setAttribute("data-print-document", "");
  container.innerHTML = documentHtml(input);
  const previousTitle = page.title;
  // The browser offers the page title as the PDF's file name.
  page.title = input.title;
  page.body.append(style, container);
  const cleanUp = (): void => {
    host.removeEventListener("afterprint", cleanUp);
    container.remove();
    style.remove();
    page.title = previousTitle;
  };
  host.addEventListener("afterprint", cleanUp);
  host.print();
}
