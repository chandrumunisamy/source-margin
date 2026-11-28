export const hostMode = false;
export const clearUploads = () => {};

async function request(url, options) {
  const response = await fetch(url, options);
  const type = response.headers.get("content-type") || "";
  const body = type.includes("json") ? await response.json() : await response.text();
  if (!response.ok) {
    const message = typeof body === "string" ? body : body.detail;
    throw new Error(typeof message === "string" && message ? message : "The server could not complete the request.");
  }
  return body;
}

export const getDemo = () => request("/api/demo");
export const getEvaluation = () => request("/api/evaluation");
export const sourceUrl = source => `/api/source/${encodeURIComponent(source)}`;
export const pageUrl = (...segments) => `/api/page/${segments.map(encodeURIComponent).join("/")}`;

export function reviewDraft(draft, files) {
  const form = new FormData();
  form.append("draft", draft);
  files.forEach(file => form.append("sources", file));
  return request("/api/review", {method: "POST", body: form});
}
