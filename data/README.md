# Census claim benchmark

Each split combines an income report, a poverty report, and a health insurance report. The corpus uses physical PDF pages 7–10, counting the cover as page 1. Reference anchors in `claims.txt` must resolve to a candidate sentence in that split. The repository keeps the full issued PDFs so reviewers can inspect adjoining text and the original page numbering.

| Split | Reports |
| --- | --- |
| Development | [Income 2023](https://www2.census.gov/library/publications/2024/demo/p60-282.pdf), [Poverty 2023](https://www2.census.gov/library/publications/2024/demo/p60-283.pdf), [Coverage 2023](https://www2.census.gov/library/publications/2024/demo/p60-284.pdf) |
| Holdout | [Income 2024](https://www2.census.gov/library/publications/2025/demo/p60-286.pdf), [Poverty 2024](https://www2.census.gov/library/publications/2025/demo/p60-287.pdf), [Coverage 2024](https://www2.census.gov/library/publications/2025/demo/p60-288.pdf) |

Each claim row gives the anchor report, expected verdict, error or construction category, draft sentence, and reference anchor. An insufficient-evidence claim has an empty reference anchor. It asks for support from the indexed excerpts. The labeled claims include supported paraphrases and constructed errors involving numeric magnitude, units, scope, significance, and causal inference. Labels were authored alongside the benchmark and have no independent human annotation. The observed results are specific to these reports and this distribution of claims.

The holdout data never selects thresholds. The evaluator searches a fixed grid on development observations. Each false supported verdict costs 5, each false contradicted verdict costs 2, and each incorrect abstention costs 1. It breaks ties by correct decisive verdicts, then by more conservative thresholds. Source Margin and the thresholds-only ablation share the selected thresholds. Every comparator uses the same classifier and source text.

The evaluation reads a pre-inventoried list as draft sentences and counts missing sentences against the denominator. Claims in the inventory are already self-contained, so the splitter check says little about compound or implicit claims in naturally written drafts.
