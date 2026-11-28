const stop = new Set("a an the of for to on from in with by and or but as at is was were are be been that this it has have did do does their than between its there which when during per had".split(" "));

function tokens(text) {
  return (text.normalize("NFKC").toLowerCase().match(/[a-z]+|\d[\d,.]*/g) ?? [])
    .filter(word => !stop.has(word))
    .map(word => (/^[a-z]{5,}$/.test(word) ? word.replace(/s$/, "") : word.replace(/[.,]+$/, "")));
}

export function draftClaims(draft) {
  const claims = [];
  for (const line of draft.split(/\r?\n|\r/)) {
    let start = 0;
    for (const match of line.matchAll(/[.!?](?:["'”’)])?(?=\s+\S|$)/g)) {
      const end = match.index + match[0].length;
      const tail = line.slice(Math.max(start, end - 12), end);
      if (/\b(?:U\.S|U\.K|e\.g|i\.e|Fig|No|Dr|Mr|Ms|vs|et al)\.$/i.test(tail)) continue;
      const sentence = line.slice(start, end).trim();
      if (sentence) claims.push(sentence);
      start = end;
    }
    const rest = line.slice(start).trim();
    if (rest) claims.push(rest);
  }
  return claims;
}

const scale = {thousand: 3, million: 6, billion: 9, trillion: 12};
function numbers(text) {
  return new Set(Array.from(text.matchAll(/(?<![\p{L}\p{N}_])(\$\s*)?([+-]?\d[\d,]*(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion|percent(?:age)?\s+points?|percent|per cent|%)(?![a-z]))?/giu), match => {
    const [, currency, raw, rawUnit = ""] = match;
    const unit = rawUnit.toLowerCase();
    const [whole, fractional = ""] = raw.replaceAll(",", "").split(".");
    let integer = BigInt((whole + fractional).replace(/^\+/, ""));
    let exponent = (scale[unit] || 0) - fractional.length;
    while (integer !== 0n && integer % 10n === 0n) {
      integer /= 10n;
      exponent += 1;
    }
    const kind = currency ? "dollars" : unit.includes("point") ? "points" : ["%", "per cent", "percent"].includes(unit) ? "percent" : "plain";
    return `${kind}:${integer}e${integer === 0n ? 0 : exponent}`;
  }));
}

export function makeIndex(passages) {
  const df = new Map();
  let total = 0;
  const records = passages.map(passage => {
    const words = tokens(passage.quote);
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
    for (const word of counts.keys()) df.set(word, (df.get(word) || 0) + 1);
    total += words.length;
    return {passage, counts, length: words.length};
  });
  const mean = total / records.length || 1;
  return claim => {
    const query = Array.from(new Set(tokens(claim))).sort();
    const ranked = records.map(({passage, counts, length}) => {
      let lexical = 0;
      for (const word of query) {
        if (!counts.has(word)) continue;
        const count = counts.get(word);
        const docs = df.get(word);
        const idf = Math.log1p((records.length - docs + .5) / (docs + .5));
        lexical += idf * 2.2 * count / (count + 1.2 * (.25 + .75 * length / mean));
      }
      return {passage, lexical};
    }).filter(row => row.lexical > 0).sort((a, b) => b.lexical - a.lexical);
    const seen = new Set();
    return ranked.filter(({passage}) => {
      const key = passage.quote.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 6);
  };
}

export function verdict(claim, ranked, scores, policy) {
  const required = [...numbers(claim)];
  const found = ranked.map(({passage, lexical}, index) => {
    const available = numbers(passage.quote);
    return {...passage, retrieval_score: lexical, scores: scores[index],
      numbers_match: required.every(number => available.has(number))};
  });
  const result = (label, reason, evidence = null) => ({
    claim, verdict: label, reason, evidence, candidates: found,
  });
  if (!found.length) return result("insufficient", "No passages matched the claim’s terms.");
  const highest = (items, label) => items.reduce((best, row) => !best || row.scores[label] > best.scores[label] ? row : best, null);
  const support = highest(found, "supported");
  const best = highest(found.filter(row => row.numbers_match || !policy.number_gate), "supported");
  const contradiction = highest(found, "contradicted");
  const supports = best && best.scores.supported >= policy.support;
  const contradicts = contradiction.scores.contradicted >= policy.contradict;
  if (supports && contradicts) return result("insufficient", "Retrieved passages point in opposite directions. Review both before accepting the claim.");
  if (supports) return result("supported", "A passage cleared the support threshold." +
    (policy.number_gate && required.length ? " The passage contains the stated numbers and units." : ""), best);
  if (contradicts) return result("contradicted", "A retrieved passage received a strong contradiction score. Check its scope in the source.", contradiction);
  if (policy.number_gate && support.scores.supported >= policy.support && !support.numbers_match) {
    return result("insufficient", "The best supporting passage does not contain every stated number with its unit.");
  }
  return result("insufficient", "The retrieved passages did not clear the evidence thresholds.");
}
