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
export const pageUrl = (_session, source, page) => asset(`pages/${encodeURIComponent(source)}-${Number(page)}.png`);

let worker;
export function reviewDraft(draft, _files, progress) {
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
    current.postMessage(draft);
  });
}
