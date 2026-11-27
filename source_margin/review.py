from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
import math
import re
import unicodedata

from .sources import Passage


TOP_K = 6
STOP = set("a an the of for to on from in with by and or but as at is was were are be been that this it has have did do does their than between its there which when during per had".split())
NUMBER = re.compile(r"(?<!\w)(\$\s*)?([+-]?\d[\d,]*(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion|percent(?:age)?\s+points?|percent|per cent|%)(?![a-z]))?", re.I)
MULTIPLIERS = {"thousand": 10**3, "million": 10**6, "billion": 10**9, "trillion": 10**12}


def tokens(text: str) -> list[str]:
    words = re.findall(r"[a-z]+|\d[\d,.]*", unicodedata.normalize("NFKC", text).lower())
    return [w.rstrip(".,").removesuffix("s") if len(w) > 4 and w.isalpha() else w.rstrip(".,")
            for w in words if w not in STOP]


def numbers(text: str) -> set[tuple[Decimal, str]]:
    values = set()
    for match in NUMBER.finditer(text):
        currency, digits, unit = match.groups()
        unit = (unit or "").lower()
        value = Decimal(digits.replace(",", "")) * MULTIPLIERS.get(unit, 1)
        kind = "dollars" if currency else "points" if "point" in unit else "percent" if unit in {"percent", "per cent", "%"} else "plain"
        values.add((value, kind))
    return values


class LexicalIndex:
    def __init__(self, passages: list[Passage]):
        self.passages = passages
        self.freq = [Counter(tokens(p.quote)) for p in passages]
        self.lengths = [sum(freq.values()) for freq in self.freq]
        mean = sum(self.lengths) / max(len(passages), 1) or 1
        docs = Counter(word for freq in self.freq for word in freq)
        self.idf = {word: math.log1p((len(passages) - df + .5) / (df + .5)) for word, df in docs.items()}
        self.norm = [1.2 * (.25 + .75 * length / mean) for length in self.lengths]

    def rank(self, claim: str, limit: int = TOP_K) -> list[tuple[Passage, float]]:
        query = set(tokens(claim))
        ranked = []
        for passage, freq, norm in zip(self.passages, self.freq, self.norm):
            terms = sorted(query & freq.keys())
            if terms:
                score = sum(self.idf[word] * 2.2 * freq[word] / (freq[word] + norm) for word in terms)
                ranked.append((passage, score))
        ranked.sort(key=lambda pair: -pair[1])
        seen = set()
        out = []
        for passage, score in ranked:
            signature = passage.quote.casefold()
            if signature in seen:
                continue
            out.append((passage, score))
            seen.add(signature)
            if len(out) == limit:
                break
        return out


@dataclass(frozen=True)
class Candidate:
    passage: Passage
    lexical: float
    nli: dict[str, float]
    numbers_match: bool

    def public(self) -> dict:
        return {**self.passage.public(), "retrieval_score": round(self.lexical, 3),
                "scores": {k: round(v, 4) for k, v in self.nli.items()},
                "numbers_match": self.numbers_match}


@dataclass(frozen=True)
class Policy:
    support: float = .92
    contradict: float = .92
    number_gate: bool = True


def candidates(model, index: LexicalIndex, claim: str) -> list[Candidate]:
    retrieved = index.rank(claim)
    labels = model.score([(p.quote, claim) for p, _ in retrieved])
    required = numbers(claim)
    return [Candidate(p, rank, nli, required <= numbers(p.quote))
            for (p, rank), nli in zip(retrieved, labels, strict=True)]


def decide(claim: str, found: list[Candidate], policy: Policy, system: str = "guarded") -> dict:
    def result(label, reason, picked=None):
        return {"claim": claim, "verdict": label, "reason": reason,
                "evidence": picked.passage.public() if picked else None,
                "candidates": [item.public() for item in found]}

    if not found:
        return result("insufficient", "No passages matched the claim’s terms.")
    support = max(found, key=lambda x: x.nli["supported"])
    contradiction = max(found, key=lambda x: x.nli["contradicted"])
    if system == "top1":
        picked = found[0]
        label = max(picked.nli, key=picked.nli.get)
        return result(label, "Highest-scoring relation on the top lexical match.",
                      picked if label != "insufficient" else None)
    if system == "top6":
        decisive = [(max(item.nli, key=item.nli.get), item) for item in found]
        options = [(label, item) for label, item in decisive if label != "insufficient"]
        if not options:
            return result("insufficient", "The model classified all retrieved passages as neutral.")
        label, picked = max(options, key=lambda pair: pair[1].nli[pair[0]])
        return result(label, "Highest-scoring non-neutral prediction among the retrieved passages.", picked)
    eligible = [item for item in found if item.numbers_match or not policy.number_gate]
    best = max(eligible, key=lambda x: x.nli["supported"], default=None)
    supports = best is not None and best.nli["supported"] >= policy.support
    contradicts = contradiction.nli["contradicted"] >= policy.contradict
    if supports and contradicts:
        return result("insufficient", "Retrieved passages point in opposite directions. Review both before accepting the claim.")
    if supports:
        reason = "A passage cleared the support threshold."
        if policy.number_gate and numbers(claim):
            reason += " The passage contains the stated numbers and units."
        return result("supported", reason, best)
    if contradicts:
        return result("contradicted", "A retrieved passage received a strong contradiction score. Check its scope in the source.", contradiction)
    if policy.number_gate and support.nli["supported"] >= policy.support and not support.numbers_match:
        return result("insufficient", "The best supporting passage does not contain every stated number with its unit.")
    return result("insufficient", "The retrieved passages did not clear the evidence thresholds.")
