# Verification record

- Ten unit and integration checks cover sentence boundaries, numeric units, retrieval, abstention on conflicting evidence, missed claims, benchmark anchors, and source-coordinate rendering.
- The benchmark was run with the pinned ONNX model. The result file records the selected thresholds, document split, case-level scores, and timing.
- Chrome desktop at 1440 × 960 and touch emulation at 390 × 844 exercised the review interface. The desktop pass included a cold live check, opening and dismissing a highlighted source, focus restoration, the false-support filter, JSON export, invalid-file recovery, and a valid PDF upload. The touch pass opened a claim and its source page without horizontal page overflow.
- Visual review caught a weak citation on the default sample claim. The review now opens on a correctly cited case. The weak citation remains accessible as benchmark case C044. The narrow layout was adjusted to give the claim a full text column.
- Browser checks used Chromium on Windows. GitHub Actions defines a separate Linux check.
