# Review Source Margin in five minutes

[Open the demo](https://chandrumunisamy.github.io/source-margin/) in a recent desktop browser. Use a fresh browser window to see what a recruiter sees. The evidence and evaluation open right away. The first live check downloads about 120 MB, so it can take longer on a slow connection.

## Check the citation

1. Select the sample claim that says the official poverty rate in 2024 was **12.9 percent**. The saved verdict is **Contradicted**.
2. Click **View page**. The highlighted Census text should say the **official** rate fell to **10.6 percent**. Check the year and the word “official.” A match on the number alone cannot establish whether the citation supports the claim.
3. Close the page, select the remote-work claim, and expand **Retrieved passages**. Its verdict should be **Insufficient evidence**. Look for evidence that links remote work to the income change. A sentence reporting the change alone leaves the cause unresolved.

## Test the live path

1. Click **Edit draft**. Replace the draft with these three lines.

   ~~~text
   Private insurance was more common than public insurance in 2024.
   The official poverty rate in 2024 was 12.9 percent.
   Neptune has fourteen moons.
   ~~~

2. Click **Check draft**. Expect three fresh results, in order **Supported**, **Contradicted**, and **Insufficient evidence**. The last sentence is a deliberate out-of-domain test outside the saved evaluation.
3. Confirm that the verdicts show the new text and the status shows **Checked in …**. Open the insurance citation and confirm that the source compares private and public coverage for the same year.
4. Use **Restore sample** to return to the original draft. On a phone, also check that you can tap a claim, reach its evidence, and dismiss the PDF viewer.

## Try your own PDF

1. Choose **Add PDFs** and pick a short, searchable English PDF containing a statement you can verify by eye.
2. In **Edit draft**, paste that statement and add a separate claim about the same subject with a changed number. Click **Check draft**.
3. Open the cited page and check the text around the highlight. The file name and PDF page should match the document you chose. A high score can still select a quotation about the wrong population or period.
4. Select **Restore sample** and confirm that the Census reports and the six saved claims return.

If a verdict changes after adding a second document, inspect **Retrieved passages**. The model can mistake an unrelated passage for conflicting evidence and abstain. Rerunning with one PDF helps isolate that failure.

## Read a failure

1. Open **Evaluation** and choose **False support** in the **Show** menu. Expand the claim that assigns **5.5 percent** income growth to Asian households.
2. Read the reference and the selected citation. Both figures appear in the same source sentence. The report assigns **5.1 percent** to Asian households and **5.5 percent** to Hispanic households. The number check finds 5.5. It does not bind it to the correct group.
3. Choose **Correct verdict, different citation** and inspect the **$837,300** household-income claim. The selected citation is for householders aged 25 or older. A correct verdict can still have inadequate evidence.
4. Confirm that **Download results** gives you JSON with 60 holdout cases.

Treat a broken link, missing text, a highlight on the wrong line, a stale result after editing, or failure to complete the live check on a supported source as a demo defect. The two specific errors under Evaluation should be visible. They are documented benchmark findings. The public upload accepts searchable English-language prose. Scans, password-protected PDFs, and source packs over 50 pages are outside its scope.

Evaluation shows the saved Python run. Live browser inference can score a passage differently. For example, the saved run incorrectly approved C046, while the browser abstained when I reran the same sentence.

## Explain it in an interview

“Source Margin checks whether a sentence in a draft is supported by a particular set of PDFs. It finds up to six candidate passages with BM25, a keyword-ranking method. A pretrained DeBERTa model compares each passage with the claim. A separate rule checks that any number used to support the claim is present with the right unit. The system can abstain when it cannot make a clear call, and every decisive result shows the source passage.”

“I evaluated false approvals and source citations separately. On 60 held-out claims, the numeric check prevented one false approval and preserved all 14 correct approvals from the thresholds-only version. The simple top-one baseline got 46 verdicts right overall and the guarded version got 44. One remaining false approval used a number from the right sentence but assigned it to the wrong group. That is the limitation I would address first.”

Use first person for the work and decisions you can explain from your own review. Be ready to distinguish text retrieval from model scoring, and model scoring from the final verdict rules. The benchmark is small and uses project-authored labels. The source pack limits what the app can verify.
