export const hostMode = true;

const asset = path => new URL("../" + path, import.meta.url).href;
async function json(path) {
  const response = await fetch(asset(path));
  if (!response.ok) throw new Error("Demo data could not be loaded. Refresh and try again.");
  return response.json();
}

export const getDemo = () => json("demo.json");
export const getEvaluation = () => json("evaluation.json");
export const sourceUrl = source => asset(`sources/p60-${encodeURIComponent(source)}.pdf`);
let activeUpload;
export function clearUploads() {
  activeUpload?.pack.dispose();
  activeUpload = undefined;
}
export function pageUrl(session, source, page) {
  if (session === "demo") return asset(`pages/${encodeURIComponent(source)}-${Number(page)}.png`);
  if (!activeUpload) throw new Error("Source is no longer available.");
  return activeUpload.pack.preview(source, page);
}

let worker;
function infer(draft, passages, progress) {
  return new Promise((resolve, reject) => {
    worker ??= new Worker(new URL("./review-worker.js", import.meta.url), {type: "module"});
    const current = worker;
    const fail = message => {
      clearTimeout(timer);
      current.terminate();
      worker = undefined;
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail("The browser check timed out. Try a shorter draft or retry on a desktop browser."), 180_000);
    current.onerror = () => fail("The browser could not start the model. Try again in a recent desktop browser.");
    current.onmessage = ({data}) => {
      if (data.progress) {
        progress(data.progress);
      } else if (data.error) {
        fail(data.error);
      } else {
        clearTimeout(timer);
        resolve(data.result);
      }
    };
    current.postMessage({draft, passages});
  });
}

export async function reviewDraft(draft, files, progress) {
  const start = performance.now();
  if (!files.length) {
    const result = await infer(draft, undefined, progress);
    clearUploads();
    return result;
  }
  const reuse = activeUpload?.files.length === files.length && activeUpload.files.every((file, i) => file === files[i]);
  const {createSourcePack} = await import("./pdf-sources.js");
  const pack = reuse ? activeUpload.pack : createSourcePack(files);
  try {
    const passages = reuse ? activeUpload.passages : await pack.read(progress);
    progress("Preparing browser inference. The first check downloads about 120 MB.");
    const result = await infer(draft, passages, progress);
    if (!reuse) {
      clearUploads();
      activeUpload = {pack, passages, files: files.slice()};
    }
    return {...result, session: "uploads", elapsed_ms: Math.round(performance.now() - start)};
  } catch (error) {
    if (!reuse) pack.dispose();
    throw error;
  }
}
