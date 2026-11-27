import unittest

from source_margin.collection import corpus, source_pdf
from source_margin.evaluate import is_gold, load_cases, summarize
from source_margin.review import Candidate, LexicalIndex, Policy, decide, numbers
from source_margin.sources import Passage, draft_claims, extract_pdf, render_page


def candidate(text, support, contradiction, *, number_check=True):
    passage = Passage("A", "Example", 1, text, ((.1, .1, .8, .2),))
    return Candidate(passage, 1.0, {
        "supported": support, "contradicted": contradiction, "insufficient": 1 - support - contradiction,
    }, number_check)


class ReviewTests(unittest.TestCase):
    def test_split_keeps_unfinished_text_and_decimals(self):
        self.assertEqual(draft_claims("The U.S. rate was 2.6%. It fell.\nA fragment"), [
            "The U.S. rate was 2.6%.", "It fell.", "A fragment",
        ])

    def test_numbers_distinguish_scale_and_units(self):
        self.assertEqual(numbers("$2 million"), numbers("$2,000,000"))
        self.assertEqual(numbers("3.0 percent"), numbers("3%"))
        self.assertNotEqual(numbers("3 percentage points"), numbers("3%"))
        self.assertNotEqual(numbers("2.6 million"), numbers("2.6 billion"))

    def test_support_selects_sourced_evidence(self):
        passage = candidate("Median income was $5 in 2024.", .99, .003)
        verdict = decide("Median income was $5 in 2024.", [passage], Policy())
        self.assertEqual(verdict["verdict"], "supported")
        self.assertEqual(verdict["evidence"]["quote"], passage.passage.quote)

    def test_wrong_numeric_unit_blocks_support(self):
        passage = candidate("Revenue was $2 million.", .99, .004, number_check=False)
        verdict = decide("Revenue was $2 billion.", [passage], Policy())
        self.assertEqual(verdict["verdict"], "insufficient")
        self.assertIsNone(verdict["evidence"])
        self.assertEqual(decide("Revenue was $2 billion.", [passage], Policy(number_gate=False))["verdict"], "supported")

    def test_conflicting_candidate_signals_trigger_abstention(self):
        found = [candidate("Revenue grew in 2024.", .99, .004),
                 candidate("Revenue fell in 2024.", .003, .99)]
        verdict = decide("Revenue grew in 2024.", found, Policy())
        self.assertEqual(verdict["verdict"], "insufficient")
        self.assertIn("opposite directions", verdict["reason"])
        self.assertEqual(len(verdict["candidates"]), 2)

    def test_top_six_baseline_ignores_irrelevant_neutral_peaks(self):
        found = [candidate("Revenue grew in 2024.", .83, .04),
                 candidate("Staff can park free.", .002, .003)]
        self.assertEqual(decide("Revenue grew.", found, Policy(), "top6")["verdict"], "supported")

    def test_lexical_search_is_deduplicated_and_ordered(self):
        found = [candidate(q, .8, .01).passage for q in (
            "Yearly household income trends.", "Poverty fell in the report.",
            "Poverty fell in the report.", "Reported poverty trends and poverty counts.",
        )]
        ranked = LexicalIndex(found).rank("poverty")
        self.assertEqual(len(ranked), 2)
        self.assertEqual(ranked[0][0], found[-1])

    def test_gold_anchors_are_present_in_the_index(self):
        for case in load_cases():
            if case["expected"] != "insufficient":
                with self.subTest(case=case["id"]):
                    self.assertTrue(any(is_gold(case, p.public()) for p in corpus(case["split"]).passages))

    def test_document_quote_maps_to_a_rendered_page(self):
        blob = source_pdf("286").read_bytes()
        passages = extract_pdf(blob, "286", "Income", [6])
        selected = next(p for p in passages if "Median household income was $83,730" in p.quote)
        self.assertEqual(selected.page, 7)
        self.assertTrue(selected.boxes)
        for x1, y1, x2, y2 in selected.boxes:
            self.assertTrue(0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1)
        self.assertTrue(render_page(blob, 7).startswith(b"\x89PNG\r\n\x1a\n"))

    def test_missed_claims_cannot_count_as_correct_abstentions(self):
        row = {"expected": "insufficient", "recovered": False,
               "systems": {"guarded": {"verdict": "insufficient", "gold_citation": False}}}
        m = summarize([row], "guarded")
        self.assertEqual(m["right"], 0)
        self.assertEqual(m["confusion"]["insufficient"]["missed"], 1)


if __name__ == "__main__":
    unittest.main()
