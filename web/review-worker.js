import { draftClaims, makeIndex, verdict } from "./review-core.js";

let setupPromise;
async function setup() {
  const response = await fetch(new URL("../corpus.json", import.meta.url));
  if (!response.ok) throw new Error("Corpus failed to load");
  const data = await response.json();
  return {sampleSearch: makeIndex(data.passages), policy: data.policy};
}

let modelPromise;
async function load() {
  const { AutoTokenizer, AutoModelForSequenceClassification, env } = await import("./vendor/transformers.min.js");
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = new URL("../models/", import.meta.url).href;
  env.backends.onnx.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
  env.backends.onnx.wasm.numThreads = 1;
  const modelId = "deberta";
  const model = await AutoModelForSequenceClassification.from_pretrained(modelId, {
    device: "wasm", dtype: "fp32", model_file_name: "model_quint8_avx2",
  });
  const tokenizer = await AutoTokenizer.from_pretrained(modelId);
  return {model, tokenizer};
}

async function score(model, tokenizer, claim, ranked) {
  if (!ranked.length) return [];
  const premises = ranked.map(row => row.passage.quote);
  const inputs = tokenizer(premises, {
    text_pair: premises.map(() => claim), padding: true, truncation: true, max_length: 384,
  });
  const {logits} = await model(inputs);
  const names = {entailment: "supported", contradiction: "contradicted", neutral: "insufficient"};
  return logits.tolist().map(row => {
    const max = Math.max(...row);
    const exp = row.map(value => Math.exp(value - max));
    const sum = exp.reduce((a, b) => a + b);
    return Object.fromEntries(exp.map((value, i) => [names[model.config.id2label[i]], value / sum]));
  });
}

self.onmessage = async ({data: {draft, passages}}) => {
  const claims = draftClaims(draft);
  if (!claims.length || claims.length > 24 || claims.some(c => c.length > 420)) {
    self.postMessage({error: "Enter 1–24 claims of at most 420 characters each."});
    return;
  }
  try {
    const start = performance.now();
    setupPromise ??= setup();
    const {sampleSearch, policy} = await setupPromise;
    const search = passages ? makeIndex(passages) : sampleSearch;
    const batches = claims.map(search);
    if (batches.some(rows => rows.length)) modelPromise ??= load();
    const loaded = await modelPromise;
    const results = [];
    for (const [i, claim] of claims.entries()) {
      self.postMessage({progress: `Checking claim ${i + 1} of ${claims.length}…`});
      const ranked = batches[i];
      const scores = ranked.length ? await score(loaded.model, loaded.tokenizer, claim, ranked) : [];
      results.push(verdict(claim, ranked, scores, policy));
    }
    self.postMessage({result: {results, session: "demo", elapsed_ms: Math.round(performance.now() - start)}});
  } catch (err) {
    console.error("Browser inference error", err);
    self.postMessage({error: "The browser could not complete the check. Reload to retry. The sample and saved evaluation are available immediately."});
  }
};
