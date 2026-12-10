# Finding watermarked passages after editing and PDF conversion

**Proposed CPU pilot for the 2–3 day minor-project deadline.** This plan extends the [VNext paper proposal](VNEXT_RESEARCH_PLAN.md) with a runnable-sized experiment. The project already generates and detects keyed watermarks and has a PDF/OCR pilot. The work below is proposed, with results to be collected during implementation.

See the [demo guide](LOCALIZATION_DEMO.md) for the implemented workflow and reproduction commands.

## What someone would see

Imagine a 30-page report written by a team. On page 17, the team inserts a passage from our watermarked generator, rephrases a few sentences, then exports the report or scans a printed copy. They pass the PDF to our tool. The tool checks the recovered text and reports the strongest location, for example **“Page 17, paragraphs 2–3. Evidence of our watermark.”** A demo with an entirely unmarked report shows how the tool handles a control.

The verdict concerns the configured watermark and key. A result with too little evidence remains inconclusive about human or AI authorship. A location points to a region with surviving statistical evidence. It does not attribute every word in that region.

## What we want to learn

1. **What does editing destroy?** Compare the source passage with versions that have particular words changed, independent sentences reordered, or content shortened before putting them into a document.
2. **What does the document workflow destroy?** Compare the same passage in text form, in a digital PDF, and after OCR on a subset. Check how much text and reading order survive.
3. **Can a local detector recover a small marked passage inside a long report?** Compare scoring the whole document with scoring a fixed set of sections. Check both whether the detector flags the report and whether it points to the right part.
4. **How often does it point to the wrong place?** Use wholly unmarked reports and track incorrect locations inside mixed reports separately.

Prior work already tests paraphrasing, mixing marked text into longer documents, and localization. WaterPark and Mark My Words supply robustness evaluation precedents. SwordStamp studies rewording, reordering, and resegmentation. WaterSeeker and TextSeal already locate marked segments. Our specific study asks where the evidence goes when **editing and document conversion occur together**, using known source spans, the same inputs across detectors, and document-level false-alarm accounting. [Reliability study](https://arxiv.org/abs/2306.04634) · [WaterPark](https://aclanthology.org/2025.findings-emnlp.1148/) · [Mark My Words](https://github.com/wagner-group/MarkMyWords) · [SwordStamp](https://arxiv.org/abs/2608.27666) · [WaterSeeker](https://aclanthology.org/2025.findings-naacl.156/) · [TextSeal](https://arxiv.org/abs/2605.12456)

## Build a paired evaluation set

### Source passages and controls

- **Development.** Use our existing Qwen generations and controlled PDFs to get the pipeline working and choose window sizes, layout rules, and error handling. These files already informed the design.
- **Held-out positives.** Aim for 24 fresh marked source passages from independent prompts across three simple domains, such as explanations, instructions, and report prose. Generate with the existing Qwen generator and known test key. Keep one marked passage in each mixed document initially.
- **Held-out negatives.** Aim for 48 independent unmarked source passages. Include 24 normal AI outputs from the same prompts and 24 human passages with clear source provenance. Use these to build wholly unmarked documents with the same layouts and target-position distribution. Negative controls should have similar lengths and background text to positives.
- **Splits.** Assign original prompts or source documents to development or test before making variants. Put every version of an original in its assigned split. If several documents share a prompt family or filler template, track that relationship. Reusing a source across edits creates paired observations, not extra independent samples. The long demo is a known example outside the test totals.

If fresh generation or sourcing takes longer than planned, report the smaller held-out set with its exact denominators. Existing development samples can still demonstrate the pipeline. They cannot stand in for independent evidence.

### Edit families

Apply the same family and intensity policy to marked and unmarked target text. Save the seed and the actual change history. Use a fixed, key-independent edit procedure and keep variants that lose the watermark within the predefined rules. When an edit changes the meaning or makes the text incoherent, record that using a review rule that never looks at detector scores.

| Edit | Pilot version | What to record |
| --- | --- | --- |
| None | Keep the original passage. | Clean reference score and length. |
| Local rewording | Replace a small, fixed share of eligible words with suitable synonyms, or make light sentence edits using a fixed procedure. | Number of eligible and changed words, actual edit rate, and examples checked for meaning. |
| Sentence movement | Swap a pair of self-contained sentences or move one within the target passage. | Original and new order. Keep edits that preserve the passage’s intended meaning. |
| Shortening | Remove a small amount of optional text and leave a substantial target span. | Retained length and where the deletions occurred. |
| Paraphrase subset | Use one fixed human or existing paraphrasing procedure on a small, prespecified set of positive and negative pairs. | Source, procedure, semantic spot check, and before/after length. Label the result as a subgroup. |
| Stretch conditions | Later test sentence splitting and merging, insertion, repeated boilerplate, stronger rewrites, or translation and back. | Keep each condition and severity separate. A long chain of edits is a separate stress test. |

Use one predeclared intensity per core edit for the first run. Save exact realized edit rates so the paper can later add stronger edits without changing what the pilot tested. For the demo, vary the target location so it can appear early, in the middle, or near the end of a report.

### Four versions of the same source answer different questions

| Version | Question it answers |
| --- | --- |
| Original text | Is enough evidence present before any transformation? |
| Edited text | How much evidence did the edit alone change? |
| Original text exported to PDF | What did the layout and extraction do on their own? |
| Edited text exported to the same PDF layout | What happens when the edit and extraction occur together? |

Repeat this comparison on a fixed raster/OCR subset if runtime allows. Reuse exactly the same assigned target and background in each pair. Keep PDF export, PDF rasterization and physical scanning labeled as separate conditions. The pilot runs on short documents for throughput, plus one 30-page end-to-end example. A real scan, if available on the third day, is a separate demo rather than part of a general real-scan claim.

## Proposed pipeline

1. **Prepare document fixtures and a manifest.** Record source ID and split, label, edit family and seed, layout, expected target page and span, parser and versions, and source-to-output links. Keep target annotations in the evaluator. The detector receives only the PDF and configured scheme/key.
2. **Extract or recognize text page by page.** Use existing `pypdf` logic on text-layer pages and reuse Poppler and Windows English OCR on image-only pages. Preserve page and block positions when available. Record blank pages, parse failures and low-coverage pages explicitly. [Existing extraction and OCR stack](DOCUMENT_ROUNDTRIP.md)
3. **Define the search before looking at scores.** Use a small fixed family of sections or token windows with minimum lengths and known page/block offsets. Start with page bounded spans so the demo can point to a page reliably. Evaluate a simple fixed-window baseline. A structure-aware variant can skip untrustworthy joins or respect paragraph boundaries. Freeze candidate lengths, stride, and any join rules using development examples.
4. **Score with the known V0 key.** Compare the same detector on the whole recovered document and on the local candidates. Use the existing repeat-aware machinery. A report with many candidates gets more opportunities for chance hits. Give the local search a single document-level false-alarm budget. Under the existing ideal random-mask assumptions, start with a conservative Bonferroni correction over the declared candidates. Shared-mask randomization is a follow-up if it fits the schedule. Highlight the leading region after a document hit and label it as the strongest evidence, with any location-specific uncertainty retained.
5. **Produce a report.** Return the page and strongest recorded region, score, threshold, number of candidates checked, extraction route and any unreadable pages. Use coordinates for highlighting when they are trustworthy. A page number and text excerpt make a viable demo when exact PDF highlighting is unavailable. Export per-document and per-condition tables from the same recorded results.

Reuse [the watermark generator](generate.py), [the calibrated scorer](calibrated.py), [the shared-null scorer](roundtrip_detect.py), and [the round-trip evaluation harness](evaluate_roundtrip.py). No model training is required. A first run with fresh outputs can use the existing small Qwen model on CPU, and document scoring uses its tokenizer. There is no required T4 job in this version.

## What to report

| Metric | How to read it |
| --- | --- |
| Document detection | How many documents containing a marked source passage were flagged, out of all eligible positives. |
| Localization | How many flagged positives pointed to the right page or overlapped the known target span. Also report correct locations out of all positives so missed documents remain visible. |
| False alarms | How many wholly unmarked PDFs produced any hit, out of all eligible unmarked PDFs. Split human and unmarked AI counts, and record incorrect highlights on mixed positives. |
| Evidence and extraction | Report the score change from the original, retained source text where alignment permits, recognized text coverage, parse failures and runtime. |

Compare whole-document and section scoring on the same cases. Report the nominal document threshold and each method’s observed false-alarm count. Keep the threshold locked on the test set. A small control cohort gives wide uncertainty, so the first report should avoid claiming that the empirical false-positive rate is exactly 1% or that two methods have the same true false-positive rate. Show per-edit counts and paired changes with independent source counts. If intervals are calculated across variants, cluster by original source. Record misses and parser failures instead of dropping them from the end-to-end evaluation.

## What to finish in 2–3 days

| When | Deliverable |
| --- | --- |
| Day 1 | Reuse the PDF/OCR stack, produce fixtures and the source manifest, and make one marked and one completely unmarked report run end to end. |
| Day 2 | Finish the fixed section search, freeze its settings, run the held-out comparisons, and export results with exact denominators. Show one success, one miss, and the all-unmarked check in the presentation if those outcomes occur. |
| Day 3 if available | Verify the 30-page demo on the presentation machine, time the OCR path, and run the small paraphrase or physical scan subset if ready. Prepare one example page and one results table for the slides. |

The minimum deliverable is a reproducible CPU demo and an honest pilot table. The acceptance checks are that the command can process a digital PDF, report a known marked region at page level on a working example, run on a wholly unmarked control, and save audit records for both. Scanned input and broader robustness figures depend on the corresponding end-to-end tests.

## How this feeds a paper and the next watermark

- **Improve detection first.** Freeze the existing generator and change only how we recover or score the text. A meaningful win finds more correct locations without a material increase in false alarms on independent documents. Compare with a fixed-window local baseline and a strong single parser before claiming a contribution.
- **Compare embedding methods second.** If the pilot shows that particular edits erase the signal, use the same prompts, transformations, and evaluation protocol to compare the existing token watermark with a published semantic or robust baseline. Show clean detection, writing quality, runtime, and post-edit recovery together. An increase in detection alone could come from a stronger initial watermark or worse output quality. [WaterBench matched-strength evaluation](https://aclanthology.org/2024.acl-long.83/)
- **Scale beyond the demo before making conference claims.** Add more independent human and unmarked AI negatives, a modern parser, real captures, fresh layouts and additional keys or generators. The useful paper result is a reproducible account of which edits and document errors erase the signal, when a simple parser is enough, and whether localization improves under a comparable false-alarm budget. [Full held-out study plan](VNEXT_RESEARCH_PLAN.md)
