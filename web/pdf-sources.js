import { sentenceSpans } from "./review-core.js";

const MAX_PAGES = 50;
const MAX_PASSAGES = 6000;
const assets = new URL("./vendor/pdfjs/", import.meta.url);

function collectLines(items, styles, viewport, transform) {
  const lines = [];
  let line;
  for (const item of items) {
    if (!item.str?.trim()) {
      if (line && item.hasEOL) line.ended = true;
      continue;
    }
    const matrix = transform(viewport.transform, item.transform);
    const height = Math.hypot(matrix[2], matrix[3]);
    const width = item.width * viewport.scale;
    // The browser review indexes horizontal prose in its display orientation.
    if (!height || !width || matrix[0] <= 0 || Math.abs(matrix[1]) > height * .2) continue;
    const [x, y] = matrix.slice(4);
    const ascent = styles[item.fontName]?.ascent ?? .8;
    const join = line && !line.ended && Math.abs(line.y - y) < Math.max(line.height, height) * .4
      && x >= line.right - height * .5 && x <= line.right + height * 2;
    if (!join) {
      line = {left: x, right: x, y, height, runs: [], ended: false};
      lines.push(line);
    }
    line.runs.push({text: item.str.trim(), rect: [x, y - height * ascent, x + width, y + height * .25]});
    line.right = x + width;
    line.ended = item.hasEOL;
  }
  return lines;
}

function groupLines(lines) {
  const paragraphs = [];
  let previous;
  for (const line of lines) {
    const gap = previous ? line.y - previous.y : 0;
    const flows = previous && gap > 0 && gap <= previous.height * 1.8
      && Math.abs(line.left - previous.left) < previous.height * 3;
    if (!flows) paragraphs.push([]);
    paragraphs.at(-1).push(line);
    previous = line;
  }
  return paragraphs;
}

function citeParagraph(lines, viewport, info) {
  let text = "";
  const spans = [];
  for (const [lineNo, line] of lines.entries()) {
    for (const {text: run, rect} of line.runs) {
      if (text) text += " ";
      spans.push({start: text.length, end: text.length + run.length, rect, lineNo});
      text += run;
    }
  }
  const clamp = value => Math.max(0, Math.min(1, value));
  const cited = [];
  for (const [start, end] of sentenceSpans(text)) {
    const quote = text.slice(start, end).trim();
    const count = quote.split(/\s+/).length;
    if (count < 3 || count > 100 || !/[a-z]/i.test(quote)) continue;
    const boxes = new Map();
    for (const span of spans) {
      const from = Math.max(start, span.start);
      const to = Math.min(end, span.end);
      if (from >= to) continue;
      const [left, top, right, bottom] = span.rect;
      const unit = (right - left) / (span.end - span.start);
      const x1 = left + unit * (from - span.start);
      const x2 = left + unit * (to - span.start);
      const prior = boxes.get(span.lineNo);
      boxes.set(span.lineNo, prior
        ? [Math.min(prior[0], x1), Math.min(prior[1], top), Math.max(prior[2], x2), Math.max(prior[3], bottom)]
        : [x1, top, x2, bottom]);
    }
    const normalized = [...boxes.values()].map(([left, top, right, bottom]) =>
      [left / viewport.width, top / viewport.height, right / viewport.width, bottom / viewport.height].map(clamp)
    ).filter(([x1, y1, x2, y2]) => x1 < x2 && y1 < y2);
    if (normalized.length) cited.push({...info, quote, boxes: normalized});
  }
  return cited;
}

export function createSourcePack(files) {
  const documents = new Map();
  const previews = new Map();
  // A replaced pack must not retain PDF bytes, workers, or rendered pages.
  let disposed = false;
  const dispose = () => {
    disposed = true;
    for (const url of previews.values()) url.then(value => URL.revokeObjectURL(value), () => {});
    previews.clear();
    for (const doc of documents.values()) doc.destroy().catch(() => {});
    documents.clear();
  };
  const read = async progress => {
    const pdfjs = await import("./vendor/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.min.mjs", assets).href;
    const passages = [];
    let pages = 0;
    for (const [i, file] of files.entries()) {
      const title = file.name;
      const source = String(i + 1);
      progress(`Reading PDF ${i + 1} of ${files.length}…`);
      const data = new Uint8Array(await file.arrayBuffer());
      if (!new TextDecoder().decode(data.subarray(0, 1024)).includes("%PDF-")) {
        throw new Error(`${title} is not a PDF.`);
      }
      const task = pdfjs.getDocument({
        data, enableXfa: false, isEvalSupported: false,
        cMapUrl: new URL("cmaps/", assets).href, cMapPacked: true,
        standardFontDataUrl: new URL("standard_fonts/", assets).href,
        wasmUrl: new URL("wasm/", assets).href,
        maxImageSize: 16_000_000,
      });
      documents.set(source, task);
      let passwordRequired = false;
      task.onPassword = () => {
        passwordRequired = true;
        task.destroy().catch(() => {});
      };
      let doc;
      try {
        doc = await task.promise;
      } catch (error) {
        if (passwordRequired || error.name === "PasswordException") {
          throw new Error(`${title} is password protected.`);
        }
        throw new Error(`${title} could not be read as a PDF.`);
      }
      pages += doc.numPages;
      if (pages > MAX_PAGES) throw new Error(`Use up to ${MAX_PAGES} pages across your PDFs.`);
      const initial = passages.length;
      for (let number = 1; number <= doc.numPages; number += 1) {
        const page = await doc.getPage(number);
        const viewport = page.getViewport({scale: 1});
        const {items, styles} = await page.getTextContent();
        const lines = collectLines(items, styles, viewport, pdfjs.Util.transform);
        for (const paragraph of groupLines(lines)) {
          passages.push(...citeParagraph(paragraph, viewport, {source, title, page: number}));
          if (passages.length > MAX_PASSAGES) throw new Error("This source pack contains too much text. Try a shorter excerpt.");
        }
        page.cleanup();
      }
      if (passages.length === initial) {
        throw new Error(`${title} has no usable text. Choose a searchable PDF with running prose.`);
      }
    }
    return passages;
  };

  const render = async (source, number) => {
    const task = documents.get(source);
    if (!task || disposed) throw new Error("Source is no longer available.");
    const doc = await task.promise;
    const page = await doc.getPage(number);
    const full = page.getViewport({scale: 1});
    const viewport = page.getViewport({scale: Math.min(1360 / Math.max(full.width, full.height), 2)});
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    try {
      await page.render({canvas, viewport, annotationMode: 0}).promise;
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      if (!blob || disposed) throw new Error("Source page could not be rendered.");
      return URL.createObjectURL(blob);
    } finally {
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  };

  const preview = (source, number) => {
    const key = `${source}/${number}`;
    if (!previews.has(key)) {
      if (previews.size >= 8) {
        const oldest = previews.keys().next().value;
        previews.get(oldest).then(url => URL.revokeObjectURL(url), () => {});
        previews.delete(oldest);
      }
      previews.set(key, render(source, number).catch(error => {
        previews.delete(key);
        throw error;
      }));
    }
    return previews.get(key);
  };

  return {read, preview, dispose};
}
