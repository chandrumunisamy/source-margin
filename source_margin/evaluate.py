from __future__ import annotations

import argparse
from collections import Counter
import json
import platform
from statistics import median, quantiles
from time import perf_counter

from .collection import corpus, manifest
from .model import LABELS, REPO, REVISION, get_model
from .review import Policy, candidates, decide
from .sources import DATA, draft_claims


SYSTEMS = {"top1": "Top 1 · same model", "top6": "Top 6 · same model", "threshold": "Thresholds only", "guarded": "Source Margin"}


def load_cases():
    cases = []
    for line in (DATA / "claims.txt").read_text("utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        doc, verdict, category, claim, anchor = line.split("|")
        cases.append({"id": f"C{len(cases) + 1:03}", "split": manifest()[doc]["split"],
                      "source": doc, "expected": verdict, "category": category,
                      "claim": claim, "anchor": anchor})
    return cases


def is_gold(case, passage):
    return bool(passage and case["anchor"] and passage["source"] == case["source"]
                and case["anchor"].casefold() in passage["quote"].casefold())


def collect(split, cases, model):
    index = corpus(split)
    included = [case for case in cases if case["split"] == split]
    inventory = Counter(draft_claims("\n".join(case["claim"] for case in included)))
    observations = []
    for case in included:
        gold = [p for p in index.passages if is_gold(case, p.public())]
        if case["expected"] != "insufficient" and not gold:
            raise ValueError(f'{case["id"]}: missing gold passage: {case["anchor"]}')
        start = perf_counter()
        recovered = inventory[case["claim"]] > 0
        if recovered:
            inventory[case["claim"]] -= 1
        found = candidates(model, index, case["claim"]) if recovered else []
        elapsed = (perf_counter() - start) * 1000
        observations.append((case, found, elapsed, recovered, gold[0].public() if gold else None))
    return observations


def summarize(rows, system):
    confusion = {a: {b: 0 for b in (*LABELS, "missed")} for a in LABELS}
    false_support = 0
    gold_citation = 0
    for row in rows:
        expected = row["expected"]
        verdict = row["systems"][system]["verdict"] if row["recovered"] else "missed"
        confusion[expected][verdict] += 1
        false_support += verdict == "supported" and expected != "supported"
        gold_citation += verdict == expected != "insufficient" and row["systems"][system]["gold_citation"]
    accepted = sum(x["supported"] for x in confusion.values())
    abstained = sum(x["insufficient"] for x in confusion.values())
    checkable = sum(sum(confusion[label].values()) for label in ("supported", "contradicted"))
    return {"right": sum(confusion[a][a] for a in LABELS), "accepted": accepted, "abstained": abstained,
            "false_support": false_support, "false_support_rate": false_support / accepted if accepted else None,
            "correct_support": confusion["supported"]["supported"], "gold_support": sum(confusion["supported"].values()),
            "gold_citation": gold_citation, "checkable": checkable, "n": len(rows), "confusion": confusion}


def pick_policy(development):
    leaderboard = []
    # Objective fixed before scoring the separate holdout. Penalize false support 5× an abstention on a checkable case.
    for support in (.70, .80, .90, .95, .98, .99):
        for contradict in (.80, .90, .95, .98):
            cost = 0
            confirmed = 0
            for case, found, *_ in development:
                verdict = decide(case["claim"], found, Policy(support, contradict))["verdict"]
                gold = case["expected"]
                cost += (5 if verdict == "supported" else 2 if verdict == "contradicted" else 1) if verdict != gold else 0
                confirmed += verdict == gold and verdict != "insufficient"
            leaderboard.append(((cost, -confirmed, -support, -contradict), Policy(support, contradict)))
    return min(leaderboard, key=lambda entry: entry[0])[1]


def format_rows(observations, policy):
    rows = []
    for case, found, elapsed, recovered, gold in observations:
        common = {"case": case, "found": found, "elapsed": elapsed, "recovered": recovered, "gold": gold}
        systems = {}
        for mode in SYSTEMS:
            active = Policy(policy.support, policy.contradict, False) if mode == "threshold" else policy
            result = decide(case["claim"], found, active, "guarded" if mode == "threshold" else mode)
            systems[mode] = {"verdict": result["verdict"], "reason": result["reason"],
                             "evidence": result["evidence"], "gold_citation": is_gold(case, result["evidence"])}
        rows.append({**common["case"], "elapsed_ms": round(common["elapsed"], 2), "recovered": common["recovered"],
                     "gold": common["gold"], "retrieved_gold": any(is_gold(case, c.passage.public()) for c in common["found"]),
                     "candidates": [c.public() for c in found], "systems": systems})
    return rows


def main():
    parser = argparse.ArgumentParser(description="Run the Source Margin census benchmark.")
    parser.add_argument("--output", default=str(DATA / "evaluation.json"))
    args = parser.parse_args()
    model = get_model()
    cases = load_cases()
    development = collect("development", cases, model)
    policy = pick_policy(development)
    print("Development policy:", policy, flush=True)
    holdout = collect("holdout", cases, model)
    rows = format_rows(holdout, policy)
    timings = [row["elapsed_ms"] for row in rows if row["recovered"]]
    gold_rows = [row for row in rows if row["gold"]]
    predictions = model.score([(row["gold"]["quote"], row["claim"]) for row in gold_rows])
    payload = {"model": REPO, "revision": REVISION, "policy": vars(policy), "development_count": len(development),
               "platform": platform.platform(), "systems": SYSTEMS,
               "metrics": {mode: summarize(rows, mode) for mode in SYSTEMS}, "rows": rows,
               "gold_given_correct": sum(max(p, key=p.get) == row["expected"] for p, row in zip(predictions, gold_rows, strict=True)),
               "gold_count": len(gold_rows), "retrieved_gold": sum(row["retrieved_gold"] for row in gold_rows),
               "missed_claims": sum(not row["recovered"] for row in rows),
               "latency_ms": {"p50": round(median(timings)), "p95": round(quantiles(timings, n=100, method="inclusive")[94])}}
    from pathlib import Path
    Path(args.output).write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for mode, metrics in payload["metrics"].items():
        print(f'{mode:10} false support {metrics["false_support"]}/{metrics["accepted"]}  '
              f'abstained {metrics["abstained"]}/{metrics["n"]}  correct {metrics["right"]}/{metrics["n"]}')


if __name__ == "__main__":
    main()
