# Document watermark generation and detection demo

Watermark Inspector locally scans PDF and DOCX files for the configured V0 text watermark. Its result is evidence for that watermark. The demo includes two 30-page PDFs with the same layout. A known marked development passage is on page 17 of the mixed report. The unmarked report replaces it with ordinary Qwen text. The examples are separate from the pilot.

## Run the demo

For branch checkout and a fresh Windows environment, follow the [README quick start](README.md#run-the-document-demo). From the repository root with your Python environment active, install both dependency files for the live demo.

```powershell
python -m pip install -r requirements-demo.txt -r requirements.txt
python demo_server.py
```

For scan-only use, install just `requirements-demo.txt`. Open [Watermark Inspector](http://127.0.0.1:8765). Select **Mixed report** or **Unmarked report**, or upload a PDF or DOCX. The app highlights a region of recovered text after the document passes the threshold. Use the evidence chart or page picker to inspect the result. Files and OCR processing stay local. The Qwen tokenizer and configuration download from Hugging Face on first use if they are absent from the local cache.

Expand **How this result was calculated** to see the extraction counts, regions tested, observed and expected green pairs, multiple-testing correction, and threshold decision for the current scan. Each evidence bar represents the best adjusted p-value on its page. The dashed line marks the decision cutoff.

Uploaded documents use the project settings, including `WATERMARK_SECRET_KEY` from the environment or local `.env`. The built-in examples always use the public V0 demonstration key and tokenizer revision. The server binds to localhost and accepts up to 100 pages or Word sections and 25 MB. Word inspection uses main-body text and Heading 1 boundaries for logical sections. It does not lay out the document into print pages. For image-only PDF pages, install Poppler's `pdftoppm`, Windows PowerShell 5.1, and the Windows English (United States) OCR language pack. Image-only page failures appear in the result with their page numbers.

## Generate and inspect a new Word document

Install `requirements.txt` along with the demo dependencies. Open **Generate**, enter a prompt, and choose **Generate DOCX**. The existing V0 sampling loop adds the watermark as Qwen writes the response. Use **Download DOCX** to save the file or **Scan generated DOCX** to send the same file to the detector. The server loads the model on the first generation and keeps it in memory for the next prompt. Model inference can run on CPU or CUDA. The documentation and prepared DOCX example under **Embedding** are available with the lighter scanner dependencies.

The downloadable library-donations example records the actual prompt, model, sampling settings, and seed. Its title was added at export and the incomplete final sentence was omitted. The **Embedding** flowchart also explains how the green-list method differs from alternative watermarking techniques.

## Scan from the command line

```powershell
python localize_pdf.py "input.pdf" --output "scan.json"
python localize_pdf.py "input.pdf" --no-ocr
```

The detector tests each eligible page, paragraphs with enough recovered text, and overlapping 128- and 256-token windows. It uses the fixed-size-mask tail on distinct context–token pairs and adjusts the minimum regional p-value by the number of tested regions. A document hit uses the adjusted p-value and a nominal threshold of 0.01. The demo highlights the shortest significant region on the strongest page. The whole-document comparator tests one score using the same page-separated pairs. The nominal calculation assumes independent ideal masks across contexts. Actual false alarms with a fixed key are empirical.

## CPU pilot results

The held-out run used 24 fresh Qwen prompt pairs and 24 released C4 human-reference passages. The benchmark placed target passages inside three-page reading packets. Each digital PDF condition had 24 marked cases and 48 wholly unmarked controls. The app's **Held-out pilot results** chart switches between PDF, original-text, and OCR inputs and shows detections, correct locations, or false flags. **View exact counts** opens the underlying table. [Saved scores and counts](experiments/localization_pilot.json)

| Digital PDF condition | Whole-document hits | Section scan hits | Correct page | Section scan false flags |
| --- | ---: | ---: | ---: | ---: |
| Original wording | 21/24 | 23/24 | 23/24 | 0/48 |
| Lexical substitutions | 20/24 | 23/24 | 23/24 | 0/48 |
| Sentence reordering | 20/24 | 23/24 | 23/24 | 0/48 |
| Shortening | 18/24 | 23/24 | 23/24 | 0/48 |

Reordering and shortening each changed 23 marked passages. The fixed lexical rules changed only 8 marked passages, so the lexical row covers a mixed changed/unchanged group. The same source groups recur across the four conditions. The OCR subset used two marked passages and four controls per condition, with two correct locations and zero false flags in each. Image-only PDFs came from controlled rasterization. The small control sets and limited edits do not establish rare-error rates or robustness to full paraphrasing.

## Reproduce the pilot

Install the base requirements as well if you need fresh Qwen generations. The generation run can use CPU or CUDA and fits the existing watermark setup without training or fine-tuning.

```powershell
python -m pip install -r requirements.txt
python generate_pilot_sources.py --batch-size 6 --output .roundtrip-work/localization/fresh-sources.json
python evaluate_localization.py --sources .roundtrip-work/localization/fresh-sources.json --work-dir .roundtrip-work/localization/fixtures --output experiments/localization_pilot.json
```

To include the reference human controls, install `datasets` and point `--human-dataset` to the official SemStamp data repository's `original-c4-texts` Arrow directory. For a fixed OCR subset, add `--ocr-groups 2` to evaluate two paired Qwen source groups and two reference controls. An optional `--paraphrases` JSON file maps source IDs to edited text. Preserve the same procedure and intensity for both marked and unmarked groups. The evaluator saves source IDs, edit seeds, scores and summary counts. The local fixture directory holds the raw editable inputs and edit history. [Pinned SemStamp data](https://github.com/abehou/semstamp-data/tree/bd6e948de2a6fc30f7670dfad347c2b79e252687)

The automated edits are lexical substitutions, sentence swaps, and sentence deletion. Certain passages have too few eligible edits, so the summary includes how often each edit changed its source. An embedding-strength comparison can use `generate_pilot_sources.py --delta` with the same prompts, seed, and batch size, writing a separate corpus for each setting. Printed scans, arbitrary layouts, stronger rewriting, and rare false-positive rates need a larger evaluation. The app shows the strongest detector window, which can include surrounding unmarked words or only part of the inserted passage.
