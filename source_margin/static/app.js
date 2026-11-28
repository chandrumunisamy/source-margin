import { hostMode, getDemo, getEvaluation, reviewDraft, sourceUrl, pageUrl, clearUploads } from "./transport.js";

const $ = id => document.getElementById(id);
const labels = {
  supported: ["Supported", "✓"],
  contradicted: ["Contradicted", "×"],
  insufficient: ["Insufficient evidence", "–"],
};
const state = {sample: null, files: [], results: [], selected: 0, session: "demo", busy: false,
  tab: "claims", dirty: false, report: null, evalFilter: "all", evalCase: null};
let cropObserver;
let lastPageTrigger;

function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function pill(verdict) {
  const [label, symbol] = labels[verdict];
  return `<span class="pill ${verdict}"><span aria-hidden="true">${symbol}</span> ${label}</span>`;
}

function message(text = "", error = false) {
  $("notice").classList.toggle("error", error);
  $("notice").textContent = text;
}

function changeTab(tab, focus = false) {
  state.tab = tab;
  $("tab-claims").setAttribute("aria-pressed", String(tab === "claims"));
  $("tab-draft").setAttribute("aria-pressed", String(tab === "draft"));
  $("claim-list").hidden = tab !== "claims";
  $("draft-form").hidden = tab !== "draft";
  if (focus && tab === "draft") $("draft").focus();
}

function setBusy(busy) {
  state.busy = busy;
  const input = $("draft");
  input.readOnly = busy;
  $("run").disabled = busy || !state.sample || !input.value.trim();
  $("run").textContent = busy ? "Checking draft…" : "Check draft";
  $("add-pdf").disabled = busy;
  $("restore").disabled = busy;
  $("source-list").querySelectorAll("button").forEach(button => { button.disabled = busy; });
}

function renderSources() {
  const files = state.files;
  const count = files.length || state.sample?.sources.length || 0;
  $("source-count").textContent = String(count);
  $("source-list").innerHTML = files.length
    ? files.map((file, index) => `<span class="source-chip">${escape(file.name)} <button class="remove" data-remove="${index}" aria-label="Remove ${escape(file.name)}">×</button></span>`).join("")
    : (state.sample?.sources || []).map(source => `<a class="source-chip" href="${sourceUrl(source.id)}" target="_blank" rel="noopener">${escape(source.title)}</a>`).join("");
  $("restore").hidden = !state.sample || (!state.dirty && !files.length && $("draft").value === state.sample.draft && $("run-meta").textContent === "Sample check");
}

function markChanged() {
  state.dirty = true;
  $("run-meta").textContent = state.results.length ? "Previous check · changes pending" : "";
  renderSources();
  setBusy(false);
}

function restore() {
  if (!state.sample || state.busy) return;
  clearUploads();
  state.files = [];
  state.results = state.sample.results;
  state.session = state.sample.session;
  state.selected = 0;
  state.dirty = false;
  $("draft").value = state.sample.draft;
  $("run-meta").textContent = "Sample check";
  message();
  renderSources();
  renderClaims();
  renderEvidence();
  changeTab("claims");
  setBusy(false);
}

function renderClaims() {
  $("claim-count").textContent = String(state.results.length);
  $("claim-list").innerHTML = state.results.length ? state.results.map((result, index) =>
    `<button type="button" class="claim-row" data-claim="${index}" aria-pressed="${index === state.selected}">
      <span class="row-number" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
      <span class="claim-text">${escape(result.claim)}</span>${pill(result.verdict)}
    </button>`).join("") : '<p class="empty">Run a check to see the claims in your draft.</p>';
}

function pageMarkup(evidence) {
  return `<div class="paper-image">
    <img alt="PDF page ${Number(evidence.page)} with the cited words highlighted" hidden>
    <div class="page-loading" role="status">Loading source page…</div>
    ${evidence.boxes.map(([x1, y1, x2, y2]) => `<span class="box" aria-hidden="true" style="left:${100 * x1}%;top:${100 * y1}%;width:${100 * (x2 - x1)}%;height:${100 * (y2 - y1)}%"></span>`).join("")}
  </div>`;
}

async function loadPage(container, evidence, session, ready) {
  const img = container.querySelector("img");
  function fail() {
    if (img.isConnected) container.innerHTML = '<p class="image-error">This page could not be loaded. Retry the check or open the original public PDF where available.</p>';
  }
  try {
    const url = await pageUrl(session, evidence.source, evidence.page);
    if (!img.isConnected) return;
    img.addEventListener("load", () => {
      if (!img.isConnected) return;
      img.parentElement.querySelector(".page-loading").remove();
      img.hidden = false;
      ready?.(img);
    }, {once: true});
    img.addEventListener("error", fail, {once: true});
    img.src = url;
  } catch {
    fail();
  }
}

function cropEvidence(container, evidence) {
  const paper = container.querySelector(".paper-image");
  cropObserver = new ResizeObserver(() => {
    const top = evidence.boxes[0]?.[1] ?? 0;
    const bottom = evidence.boxes.at(-1)?.[3] ?? top;
    const desired = (top + bottom) * paper.clientHeight / 2 - container.clientHeight / 2;
    const offset = Math.min(Math.max(desired, 0), Math.max(0, paper.clientHeight - container.clientHeight));
    paper.style.top = `-${offset}px`;
  });
  cropObserver.observe(paper);
}

function openPage(evidence, session, trigger) {
  const dialog = $("page-dialog");
  $("dialog-title").textContent = `${evidence.title} · PDF page ${evidence.page}`;
  $("original").hidden = session !== "demo";
  if (session === "demo") $("original").href = `${sourceUrl(evidence.source)}#page=${Number(evidence.page)}`;
  else $("original").removeAttribute("href");
  $("page-content").innerHTML = pageMarkup(evidence);
  lastPageTrigger = trigger;
  dialog.showModal();
  dialog.scrollTop = 0;
  loadPage($("page-content"), evidence, session, img => {
    if (!dialog.open) return;
    dialog.scrollTop = Math.max(0, img.clientHeight * (evidence.boxes[0]?.[1] ?? 0) - 130);
  });
}

function candidatesMarkup(items, attr) {
  if (!items.length) return "";
  return `<details class="candidates"><summary>Retrieved passages (${items.length})</summary>
    ${items.map((item, index) => `<article class="candidate">
      <p>${escape(item.quote)}</p>
      <small>${escape(item.title)} · PDF page ${item.page}</small>
      <small class="score-line">Support ${item.scores.supported.toFixed(3)} · Contradiction ${item.scores.contradicted.toFixed(3)} · Neutral ${item.scores.insufficient.toFixed(3)}${item.numbers_match ? "" : " · Stated numbers absent"}</small>
      <button class="secondary" ${attr}="${index}">View page</button>
    </article>`).join("")}</details>`;
}

function renderEvidence() {
  cropObserver?.disconnect();
  const result = state.results[state.selected];
  const pane = $("evidence");
  $("evidence-index").textContent = result ? `Claim ${state.selected + 1} of ${state.results.length}` : "";
  if (!result) {
    pane.innerHTML = "<p class=\"empty\">Select a checked claim to inspect its evidence.</p>";
    return;
  }
  const evidence = result.evidence;
  pane.innerHTML = `${pill(result.verdict)}<p class="reason">${escape(result.reason)}</p>
    ${evidence ? `<blockquote class="quote">${escape(evidence.quote)}</blockquote>
      <div class="citation"><span><strong>${escape(evidence.title)}</strong> · PDF page ${evidence.page}</span>
        <button class="secondary" data-current-page>View page</button></div>
      <div class="excerpt">${pageMarkup(evidence)}</div>`
    : result.candidates.length ? '<p class="empty">Read the retrieved passages to see what the system considered.</p>' : ""}
    ${candidatesMarkup(result.candidates, "data-candidate")}`;
  if (evidence) {
    const excerpt = pane.querySelector(".excerpt");
    cropEvidence(excerpt, evidence);
    loadPage(excerpt, evidence, state.session);
  }
}

async function check() {
  if (state.busy || !$("draft").value.trim()) return;
  setBusy(true);
  message(hostMode ? "Preparing browser inference. The first check downloads about 120 MB."
    : "Checking the draft against the source pack. The first run may download the local model.");
  try {
    const result = await reviewDraft($("draft").value, state.files, message);
    state.results = result.results;
    state.session = result.session;
    state.selected = 0;
    state.dirty = false;
    $("run-meta").textContent = `Checked in ${(result.elapsed_ms / 1000).toFixed(1)} s`;
    renderClaims();
    renderEvidence();
    renderSources();
    changeTab("claims");
    message();
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
}

function metric(title, value, detail) {
  return `<article class="metric-card"><h2>${title}</h2><strong>${value}</strong><p>${detail}</p></article>`;
}

function isFalseSupport(row, key = "guarded") {
  return row.expected !== "supported" && row.systems[key].verdict === "supported";
}

function renderReport() {
  const report = state.report;
  const foot = report.metrics.guarded;
  $("evaluation-content").innerHTML = `
    <div class="metrics">
      ${metric("False support", `${foot.false_support}/${foot.accepted}`, "Wrong among supported verdicts")}
      ${metric("Abstained", `${foot.abstained}/${foot.n}`, "All insufficient-evidence verdicts")}
      ${metric("Evidence retrieved", `${report.retrieved_gold}/${report.gold_count}`, "Annotated passage in the top six")}
      ${metric("Verdict + reference citation", `${foot.gold_citation}/${foot.checkable}`, "Both correct on cases with evidence")}
    </div>
    <section class="report-panel" aria-labelledby="comparison-title">
      <h2 id="comparison-title">System comparison</h2>
      <div class="table-wrap"><table>
        <thead><tr><th scope="col">System</th><th scope="col">False support</th><th scope="col">Correct support</th><th scope="col">Abstained</th><th scope="col">Correct verdicts</th></tr></thead>
        <tbody>${Object.entries(report.systems).map(([key, label]) => {
          const m = report.metrics[key];
          return `<tr class="system-${key}"><th scope="row">${escape(label)}</th><td>${m.false_support}/${m.accepted || "0"}</td><td>${m.correct_support}/${m.gold_support}</td><td>${m.abstained}/${m.n}</td><td>${m.right}/${m.n}</td></tr>`;
        }).join("")}</tbody>
      </table></div>
      <details class="details-method"><summary>Method and limits</summary>
        ${hostMode ? "<p>This view shows the saved Python benchmark. Live browser inference can produce different scores and verdicts.</p>" : ""}
        <p>${report.development_count} curated claims from the 2023 reports selected the thresholds. The 60 holdout claims use the 2024 editions. Both index PDF pages 7–10 of three reports. Labels were authored for this benchmark and lack independent annotation.</p>
        <p>Support cutoff ${report.policy.support.toFixed(2)} · contradiction cutoff ${report.policy.contradict.toFixed(2)}. The numeric gate checks whether a number and its unit occur in the passage. It can miss wrong entity or period assignments. Model scores are uncalibrated.</p>
        <p>Given the annotated passage, the model matched ${report.gold_given_correct}/${report.gold_count} labels. The splitter recovered ${foot.n - report.missed_claims}/${foot.n} self-contained claims. Warm CPU review time was ${report.latency_ms.p50} ms p50 and ${report.latency_ms.p95} ms p95 per claim after parsing and model startup. All inference runs locally.</p>
      </details>
    </section>
    <section class="report-panel" aria-labelledby="case-title">
      <div class="case-top"><h2 id="case-title">Inspect cases</h2>
        <label class="filter-label" for="case-filter">Show
          <select id="case-filter">
            <option value="all">All cases</option><option value="false">False support</option><option value="errors">Wrong verdicts</option><option value="citation">Correct verdict, different citation</option><option value="abstained">Abstentions</option>
          </select>
        </label>
      </div>
      <p id="case-count" class="eval-count"></p>
      <div class="table-wrap"><table class="cases">
        <thead><tr><th scope="col">Claim</th><th scope="col">Reference</th><th scope="col">Source Margin</th><th scope="col">Top 1</th></tr></thead>
        <tbody id="case-rows"></tbody>
      </table></div>
    </section>`;
  $("case-filter").value = state.evalFilter;
  renderCases();
  $("case-filter").addEventListener("change", event => {
    state.evalFilter = event.target.value;
    state.evalCase = null;
    renderCases();
  });
}

function renderCases() {
  const cases = state.report.rows.filter(row =>
    state.evalFilter === "all" ||
    (state.evalFilter === "false" && isFalseSupport(row)) ||
    (state.evalFilter === "errors" && row.systems.guarded.verdict !== row.expected) ||
    (state.evalFilter === "citation" && row.expected !== "insufficient" &&
      row.systems.guarded.verdict === row.expected && !row.systems.guarded.gold_citation) ||
    (state.evalFilter === "abstained" && row.systems.guarded.verdict === "insufficient")
  );
  $("case-count").textContent = `${cases.length} of ${state.report.rows.length} claims`;
  $("case-rows").innerHTML = cases.map(row => {
    const opened = state.evalCase === row.id;
    const model = row.systems.guarded;
    const evidence = item => item
      ? `<p>${escape(item.quote)}</p><button class="secondary" data-eval-page="${item === row.gold ? "gold" : "model"}">View PDF page ${item.page}</button>`
      : '<p>No passage cited.</p>';
    const notes = {
      C044: ["Correct verdict, wrong citation", "The selected passage describes householders aged 25 or older. The national estimate appears in the reference passage."],
      C046: ["Wrong subgroup", "Both 5.1 and 5.5 percent appear in the same sentence. The model assigned the Hispanic household figure to Asian households. The number check verifies presence and misses the assignment."],
    };
    const note = notes[row.id] ? `<div class="example"><strong>${notes[row.id][0]}</strong><p>${notes[row.id][1]}</p></div>` : "";
    return `<tr><td><button class="case-button" data-case="${row.id}" aria-expanded="${opened}">${escape(row.claim)}</button></td>
      <td>${pill(row.expected)}</td><td>${pill(model.verdict)}</td><td>${pill(row.systems.top1.verdict)}</td></tr>
      ${opened ? `<tr><td colspan="4" class="case-detail">
        <p>${row.id} · ${escape(row.category)} · ${escape(model.reason)}</p>${note}
        <div class="side-by-side"><div class="candidate"><strong>Reference passage</strong>${evidence(row.gold)}</div>
        <div class="candidate"><strong>Source Margin citation</strong>${evidence(model.evidence)}</div></div>
        <p>Top 6 baseline: ${labels[row.systems.top6.verdict][0]} · Thresholds only: ${labels[row.systems.threshold.verdict][0]}</p>
        ${candidatesMarkup(row.candidates, "data-eval-candidate")}</td></tr>` : ""}`;
  }).join("") || '<tr><td colspan="4">No cases match this filter.</td></tr>';
}

async function route() {
  if (location.hash === "#main") return;
  const onEvaluation = location.hash === "#evaluation";
  $("review").hidden = onEvaluation;
  $("evaluation").hidden = !onEvaluation;
  $("nav-review").toggleAttribute("aria-current", !onEvaluation);
  $("nav-evaluation").toggleAttribute("aria-current", onEvaluation);
  $(onEvaluation ? "nav-evaluation" : "nav-review").setAttribute("aria-current", "page");
  document.title = `Source Margin — ${onEvaluation ? "Evaluation" : "Draft review"}`;
  if (!onEvaluation || state.report) return;
  $("evaluation-content").textContent = "Loading evaluation…";
  try {
    state.report = await getEvaluation();
    renderReport();
  } catch (error) {
    $("evaluation-content").textContent = error.message;
  }
}

$("run").addEventListener("click", check);
$("tab-claims").addEventListener("click", () => changeTab("claims"));
$("tab-draft").addEventListener("click", () => changeTab("draft", true));
$("draft").addEventListener("input", () => {
  if (!state.dirty) markChanged();
  else setBusy(false);
});
$("restore").addEventListener("click", restore);
$("add-pdf").addEventListener("click", () => $("upload").click());
$("upload").addEventListener("change", event => {
  const incoming = Array.from(event.target.files);
  event.target.value = "";
  if (!incoming.length) return;
  const all = [...state.files, ...incoming];
  const mib = 1024 * 1024;
  if (all.length > 5 || all.some(file => !file.name.toLowerCase().endsWith(".pdf") || file.size > 8 * mib)
    || all.reduce((size, file) => size + file.size, 0) > 20 * mib) {
    message("Choose up to five PDFs, 8 MB each and 20 MB total.", true);
    return;
  }
  state.files = all;
  markChanged();
  message("Your PDFs replace the sample reports for the next check.");
  changeTab("draft");
});
$("source-list").addEventListener("click", event => {
  const button = event.target.closest("[data-remove]");
  if (!button || state.busy) return;
  state.files.splice(Number(button.dataset.remove), 1);
  markChanged();
  message(state.files.length ? "Source pack updated." : "Sample reports will be used for the next check.");
  $("add-pdf").focus();
});
$("claim-list").addEventListener("click", event => {
  const button = event.target.closest("[data-claim]");
  if (!button) return;
  state.selected = Number(button.dataset.claim);
  $("claim-list").querySelectorAll("[data-claim]").forEach(row => row.setAttribute("aria-pressed", String(row === button)));
  renderEvidence();
  if (matchMedia("(max-width: 680px)").matches) $("evidence-title").scrollIntoView({block: "nearest"});
});
$("evidence").addEventListener("click", event => {
  const button = event.target.closest("[data-current-page],[data-candidate]");
  const result = state.results[state.selected];
  if (!button || !result) return;
  const passage = button.hasAttribute("data-current-page") ? result.evidence : result.candidates[Number(button.dataset.candidate)];
  if (passage) openPage(passage, state.session, button);
});
$("evaluation-content").addEventListener("click", event => {
  const button = event.target.closest("[data-case],[data-eval-page],[data-eval-candidate]");
  if (!button || !state.report) return;
  if ("case" in button.dataset) {
    const id = button.dataset.case;
    state.evalCase = state.evalCase === id ? null : id;
    renderCases();
    $("case-rows").querySelector(`[data-case="${id}"]`)?.focus({preventScroll: true});
    return;
  }
  const row = state.report.rows.find(caseRow => caseRow.id === state.evalCase);
  if (!row) return;
  const passage = "evalCandidate" in button.dataset ? row.candidates[Number(button.dataset.evalCandidate)]
    : button.dataset.evalPage === "gold" ? row.gold : row.systems.guarded.evidence;
  if (passage) openPage(passage, "demo", button);
});
$("page-dialog").addEventListener("close", () => {
  $("page-content").replaceChildren();
  lastPageTrigger?.focus();
  lastPageTrigger = null;
});
window.addEventListener("hashchange", route);
if (hostMode) {
  $("host-note").hidden = false;
  $("runtime-label").textContent = "Runs in your browser";
}
route();
try {
  state.sample = await getDemo();
  restore();
} catch (error) {
  message(error.message, true);
}
