# Source Margin

Review a draft against a set of PDFs. Select a claim to read the passage behind its verdict and see where it appears on the original page. The evaluation tab exposes every held-out prediction, including false approvals and correct verdicts with weak citations.

[**Open the live demo**](https://chandrumunisamy.github.io/source-margin/) · [Five-minute reviewer guide](REVIEW.md)

The hosted demo opens on a saved Census sample. Choose **Add PDFs** to check a draft against your own sources, or edit the sample draft and run it against the bundled reports. PDF parsing and draft inference run in your browser. The first live check downloads about 120 MB of runtime and model files. Use up to five searchable English-language PDFs, 8 MB per file, 20 MB combined, and 50 pages total. **Restore sample** clears the active files and returns to the bundled example.

![Source Margin showing a draft claim, its verdict, and highlighted Census evidence](assets/review.png)

## Run locally

Use Python 3.12 and an x86-64 CPU with AVX2. The commands below assume the virtual environment is active.

```sh
python -m pip install -r requirements.txt
python -m uvicorn source_margin.app:app --host 127.0.0.1 --port 8768
```

Open [localhost port 8768](http://127.0.0.1:8768). The sample view loads from the bundled evaluation. **Check draft** runs live inference. The first live run downloads about 96 MB of model files from Hugging Face into `.cache/model`. You can run `python -m source_margin.model` to download them ahead of time or point `SOURCE_MARGIN_MODEL_DIR` at a prepared cache. Inference makes no API calls.

**Add PDFs** replaces the sample source pack for the next check. Upload up to five searchable English-language PDFs and enter up to 24 self-contained claims. The review displays one result per detected sentence. Uploaded source views are temporary and expire after 30 minutes or when six newer upload runs replace them.

## How a verdict is made

1. **Extract.** PyMuPDF reads words and coordinates. The parser groups words into candidate sentences, preserves page numbers and normalizes discretionary line breaks.
2. **Retrieve.** An in-memory BM25 index returns up to six distinct passages per sentence.
3. **Score.** A pinned [DeBERTa v3 cross-encoder](https://huggingface.co/cross-encoder/nli-deberta-v3-xsmall/tree/a150876415327c80daeff35ca6f68f5ed8cf5c24) scores entailment, contradiction and neutrality. The CPU path uses ONNX Runtime.
4. **Decide.** Support requires a score of at least 0.90 and the presence of every explicit draft number with its unit type. Contradiction requires 0.98. Conflicting decisive signals or inadequate evidence produce an abstention. Scores are uncalibrated.
5. **Cite.** The UI shows the selected extracted passage with page highlights. All retrieved candidates are available for inspection, including on abstentions.

## Held-out results

Thresholds were selected on 36 claims tied to the 2023 Census reports. The fixed policy was applied to 60 claims tied to the 2024 reports. Each split indexes PDF pages 7–10 from three Census reports. The claim set was authored for this project and lacks independent annotation. Adjacent editions share subject matter and phrasing.

| System | False support | Correct support | Abstained | Correct verdicts |
| --- | ---: | ---: | ---: | ---: |
| Same model, top lexical passage | 2/16 | 14/21 | 28/60 | 46/60 |
| Same model, strongest decisive prediction in top six | 2/17 | 15/21 | 12/60 | 43/60 |
| Thresholds only | 2/16 | 14/21 | 27/60 | 44/60 |
| Source Margin | **1/15** | 14/21 | 28/60 | 44/60 |

False support counts contradicted or insufficient-evidence gold claims among predictions labeled supported. Correct support counts supported verdicts on gold-supported claims. The numeric gate prevented one false approval at the chosen thresholds and preserved the 14 correct approvals. The top-one baseline led on total correct verdicts.

- The annotated passage was in the top six for **38/42** checkable claims. The classifier was correct on **34/42** when given the annotated passage directly. Verdict and reference citation matched on **21/42**. A reference match measures overlap with annotated evidence. Some different passages may also be valid.
- **C046** gives Asian households the 5.5% gain reported for Hispanic households. The selected passage includes both numbers, defeating the number-presence check.
- **C044** challenges the wrong national income figure using a statistic for householders age 25 or older. The correct label conceals a citation error.

```sh
python -m unittest discover -s tests -v
python -m source_margin.evaluate --output rerun.json
```

The rerun recomputes development thresholds, holdout predictions, candidate scores, confusion matrices, and warm per-claim serving time. Latency includes retrieval and batched top-six inference after loading the model and indexing the PDFs. Timing will vary by machine. See [the data notes](data/README.md), [claim labels](data/claims.txt), and [bundled results](data/evaluation.json).

## Hosted demo build

GitHub Actions generates a static site from the same interface, saved evaluation, and Python-extracted passages and page images. The hosted version uses a browser worker and ONNX Runtime Web to run the pinned DeBERTa graph. A parity test checks the browser retrieval and decision rules against the Python evaluation on all 60 holdout claims.

For uploaded sources, PDF.js extracts horizontal text and renders cited pages on demand. Highlights are based on extracted text coordinates. Files remain in the browser tab. Page images and the parsed source pack are released when the sample is restored or a successful check replaces the pack.

The Evaluation tab shows the saved Python benchmark. In a Chromium run of all 60 claims, live browser inference changed two verdicts and selected a different citation for one other claim. Check the passage before relying on a verdict. Evidence that shares terms with a claim can still be irrelevant.

```sh
npm ci --prefix web --ignore-scripts
python -m web.build _site
node --test web/review.test.js
python -m http.server 8768 --bind 127.0.0.1 --directory _site
```

## Limits

The system checks one extracted sentence against individual passages, so long compound assertions, ambiguous references, conflicting source versions, and evidence spread across pages are weak cases. Scans and table-derived evidence are outside the supported scope. The number check verifies presence, scale, and recognized unit types. It does not bind values to the corresponding population or time period. Source Margin is a local, single-user prototype.

## Licenses

Project code is available under [AGPL-3.0](LICENSE). PyMuPDF is distributed under its own AGPL or commercial terms. PDF.js and the upstream model use Apache 2.0, and the included fonts carry their SIL Open Font licenses. The U.S. Census Bureau is credited for the reports listed in the [data notes](data/README.md).
