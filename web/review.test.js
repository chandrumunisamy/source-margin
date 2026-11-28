import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { draftClaims, makeIndex, verdict } from "./review-core.js";

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf-8"));
const {passages, policy} = json("../_site/corpus.json");
const {rows} = json("../data/evaluation.json");
const rank = makeIndex(passages);

test("browser and Python agree on retrieval and decision rules across the holdout", () => {
  assert.deepEqual(draftClaims(rows.map(row => row.claim).join("\n")), rows.map(row => row.claim));
  for (const row of rows) {
    const ranked = rank(row.claim);
    assert.deepEqual(ranked.map(item => item.passage.quote), row.candidates.map(item => item.quote), row.id);
    const result = verdict(row.claim, ranked, row.candidates.map(item => item.scores), policy);
    assert.deepEqual(result.candidates.map(item => item.numbers_match), row.candidates.map(item => item.numbers_match), row.id);
    assert.equal(result.verdict, row.systems.guarded.verdict, row.id);
    assert.equal(result.evidence?.quote, row.systems.guarded.evidence?.quote, row.id);
  }
});
