# Watermark Inspector

Watermark Inspector generates watermarked Word documents with a local language model and finds evidence of the same watermark in PDF and DOCX files. It highlights the strongest matching page or section and shows the token counts and statistical test behind each verdict. The research studies what happens to the mark when text is edited, mixed into a longer document, or recovered through OCR.

A **text watermark** is a small statistical bias added while a model writes. Our generator can add it to Qwen output without retraining the model. The detector uses the same key and tokenizer to look for evidence of that bias. Its verdict applies to the watermark being tested. The repository also evaluates **SemStamp**, an existing method that embeds a signal across sentences.

[Quick start](#run-the-document-demo) · [Demo walkthrough](#demo-walkthrough) · [How it works](#how-the-document-pipeline-works) · [Pilot results](#section-localization-pilot) · [Earlier experiments](#what-we-did) · [Reproduction](#what-to-run) · [Research roadmap](#what-is-left-to-do)

![Watermark Inspector showing a completed local DOCX generation, its prompt, generated text, runtime metrics, and download and scan controls](docs/screenshots/live-docx.png)

## Run the document demo

Use the `research/document-watermark-vnext` branch. The commands below use Python 3.10 on Windows, which is the setup used to test the complete demo.

```powershell
git clone --branch research/document-watermark-vnext --single-branch https://github.com/parthwhy/Minor_Project.git
cd Minor_Project
py -3.10 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-demo.txt -r requirements.txt
.\.venv\Scripts\python.exe demo_server.py
```

If you already have the repo, run `git fetch origin`, switch to `research/document-watermark-vnext`, and run `git pull --ff-only` before installing the dependencies. If the branch is only on the remote, use `git switch --track origin/research/document-watermark-vnext`. Keep the terminal open while using the demo.

Open [Watermark Inspector](http://127.0.0.1:8765). Live generation runs on CPU with the default Qwen2.5-0.5B-Instruct model and can also use CUDA when available. The first generation downloads about 1 GB of model weights and may take longer. The model stays in memory for subsequent prompts. The first scan may download the Qwen tokenizer and configuration from Hugging Face. The app processes prompts, documents, and OCR locally.

| Setup | What to install |
| --- | --- |
| Full demo with live generation | Both requirements files from the quick start. CPU is sufficient. |
| Scan-only demo with built-in PDF and DOCX examples | `requirements-demo.txt` provides the detector, tokenizer, and document tools. |
| Image-only PDF pages | Poppler's `pdftoppm` on `PATH`, Windows PowerShell 5.1, and the Windows English (United States) OCR language pack. |

The browser demo accepts document uploads up to 25 MB and scans up to 100 PDF pages or Word sections. Digital PDFs and DOCX files work without OCR. For scan settings, key configuration, and the command-line workflow, see the [demo guide](LOCALIZATION_DEMO.md).

<details>
<summary>Troubleshooting</summary>

- **The browser cannot connect.** Keep `demo_server.py` running in the terminal. If port 8765 is busy, start the server with `--port 8766` and open `http://127.0.0.1:8766`.
- **Live generation is unavailable.** Install both requirements files in the Python environment running the server. If the model has yet to download, check connectivity to Hugging Face and available disk space. Use the prepared DOCX in **Embedding** to demonstrate scanning without the model weights.
- **Image-only PDF pages are unscored.** Leave the OCR option enabled, check that `Get-Command pdftoppm` finds Poppler, and confirm the Windows English (United States) OCR language pack is installed. The result lists the pages with extraction issues.
- **A compatible file returns no match.** Check that generation and detection use the same key, tokenizer, context width and green fraction. Try the built-in example first, then a longer live-generated response. The built-in examples use the public demonstration key regardless of your local settings.

</details>

## Demo walkthrough

For a presentation, open **Embedding** and step through **Follow one token**. The animation uses real token IDs and green-list membership, with simplified probabilities for teaching. Then try **Pipeline** to test whether the detector finds a passage after editing it and placing it in a longer PDF.

### Present the edit-and-detect pipeline

1. In **Pipeline**, load the prepared Spotify-style passage or generate a fresh one locally. You can also send a response from **Generate** with **Edit in Pipeline**. Live generation allows up to **500 new tokens**. The prepared pair uses the public demo key and default tokenizer and makes it possible to present without waiting for model inference. If you set a different key or model, generate a fresh passage with those settings.
2. Apply sentence swaps, phrase replacements, or sentence removal. Compare the before and after text. The edit log records changes and rules that could not apply.
3. Build a **20–30-page** PDF. The same random seed determines the edit choices and page placement. Download the PDF or reveal where the passage landed.
4. Scan the PDF through the normal detection route. It receives the PDF bytes and no placement information. The result compares the predicted page with the planted page and shows the planted passage's share of body words, adjusted p-value, whole-document p-value, and number of regions tested.
5. Repeat with **Prepared unmarked control** or generate an unmarked passage with the same prompt. Treat each run as a demonstration. The saved pilot provides the benchmark across many passages and controls.

For a shorter comparison, open **Spotify A/B comparison** in **Detection**. Ask someone to pick either document first, scan both, and reveal which run used the watermark. The pair uses the same hypothetical system design prompt, model, sampling seed, and Word title.

The pipeline follows the evaluation setup of editing marked text and mixing it with longer unmarked documents. It uses the tested Qwen2.5-0.5B-Instruct configuration from the saved pilot. Qwen3-0.6B is a follow-up candidate. A fair comparison would use non-thinking mode, each model’s own tokenizer for generation and detection, and the same edit and placement protocol. [Watermark reliability study](https://proceedings.iclr.cc/paper_files/paper/2024/hash/d78e9e4316e1714fbb0f20be66f8044c-Abstract-Conference.html) · [Qwen3 model card](https://huggingface.co/Qwen/Qwen3-0.6B)

1. **Generate a Word document.** Open **Generate** and try the default library book donation prompt. Enter a title and click **Generate DOCX**. The result shows the response and the recorded model, device, token count, duration, and seed for that run.
2. **Scan the same file.** Click **Scan generated DOCX** or download the file and upload it under **Detection**. Word results use logical sections based on Heading 1 boundaries. Expand **How this result was calculated** to see extraction, candidate regions, observed and expected green pairs, and the threshold decision.
3. **Compare the two 30-page PDFs.** In **Detection**, choose **Mixed report** to find the known marked passage on page 17. Then run **Unmarked report**, which uses the same layout and replaces the marked passage with an unwatermarked Qwen passage. Click a bar or use the page picker to inspect recovered text, and use **Download JSON** to save the scores.
4. **Explore the saved benchmark.** In **Pilot results**, choose digital PDFs, original text, or raster OCR. Switch the metric between detected documents, correct pages, and false flags. Open **View exact counts** to see the denominators behind the chart.

![Detection tab showing a marked DOCX, the step-by-step statistical explanation, and the highlighted text in section 1](docs/screenshots/docx-detection.png)

### Reading the verdict

| Verdict | What it means |
| --- | --- |
| Watermark evidence found | At least one eligible region passed the adjusted threshold for the configured watermark. The highlight shows a region to inspect. |
| No matching watermark | The scan found eligible text and the adjusted p-value exceeded the threshold. |
| Insufficient readable text | The scanner could not find an eligible region after extraction. Check page-level extraction or OCR issues and try a longer passage. |

The p-value describes how surprising the observed green-pair count is under the detector's chance model. The verdict applies to the configured watermark and cannot establish who wrote the text. A missed watermark can result from short text, strong rewriting, extraction errors, or mismatched settings. Treat the highlighted range as an estimate of the strongest local evidence.

## How the document pipeline works

```mermaid
flowchart LR
    A[Prompt and title] --> B[Qwen generates with keyed token bias]
    B --> C[Export ordinary Word text]
    C --> E[Extract and tokenize text]
    D[Uploaded PDF or DOCX] --> E
    E --> F[Score pages, sections and token windows]
    F --> G[Adjust for all candidates]
    G --> H[Verdict, evidence chart and highlighted text]
```

### Embedding during generation

For each new token, the model provides a score for each candidate continuation. The watermark combines a key with the preceding four tokens to seed a list that favors half the vocabulary. It adds a score bonus of `δ = 2.5` to those tokens in the live demo and then samples using temperature and top-p. Each new context can produce a different list. Over a long enough passage, the selected tokens tend to hit these lists more often than expected by chance. The DOCX exporter writes the title and generated paragraphs as ordinary Word text. The statistical signal lives in those token choices and survives a Word export when the words and reading order are preserved.

![Embedding tab showing how the model uses a key and recent tokens to bias sampling](docs/screenshots/embedding.png)

### Detection and localization

1. **Recover text.** The scanner extracts the PDF text layer with pypdf's layout mode and falls back to plain extraction. For image-only pages it can rasterize with Poppler and read the image with Windows OCR. For DOCX, it reads main-body paragraphs and uses Heading 1 boundaries to separate logical sections.
2. **Construct candidates.** Use the matching tokenizer on each page or section. Test regions with at least 48 usable tokens, including the full page or section, eligible paragraphs, and overlapping 128- and 256-token windows. Contexts stay inside region boundaries.
3. **Score the watermark.** Reconstruct the green lists and count distinct context–next-token pairs within each region. The detector calculates a one-sided tail probability under a fixed-size green list and accounts for tokens that share the same context. Repeating an identical pair does not count as new evidence.
4. **Correct and report.** Multiply each region's raw p-value by the number of regions tested and cap it at 1 (Bonferroni correction). Flag the document when the smallest adjusted p-value is at most `0.01`. Highlight the shortest significant region on the strongest page or section. The whole-document baseline scores one pooled set of pairs and also keeps contexts from crossing page boundaries.

In the 30-page example, most pages contain unmarked text. A pooled test can dilute the local signal with earlier and later pages. Scanning regions gives the detector a way to find the passage on page 17 while the correction accounts for the number of places it looked.

![Page evidence chart for the 30-page mixed report, showing the strongest watermark evidence on page 17](docs/screenshots/mixed-report.png)

## Section localization pilot

We inserted target passages into three-page reading packets with unmarked background text. The pilot used 24 held-out Qwen prompt pairs (one marked and one unmarked response per prompt) and 24 human reference passages. A seeded procedure selected the insertion page and applied the same edit rules to marked and control inputs. We scored each digital PDF with both detectors at a nominal threshold of 1% and checked the reported page against the known insertion page.

| Digital PDF condition | Whole-document hits | Section hits | Correct page | Section false flags |
| --- | ---: | ---: | ---: | ---: |
| Original wording | 21/24 | 23/24 | 23/24 | 0/48 |
| Lexical substitutions | 20/24 | 23/24 | 23/24 | 0/48 |
| Sentence reordering | 20/24 | 23/24 | 23/24 | 0/48 |
| Shortening | 18/24 | 23/24 | 23/24 | 0/48 |

Shortening showed the largest gain over whole-document scoring, with five additional hits. The same sources recur across edit conditions. Sentence reordering and shortening changed 23 of 24 marked passages each, while the lexical rules changed 8 of 24. The OCR subset comprised two marked cases and four controls per condition. The observed `0/48` false flags per digital condition leave uncertainty about rare false alarms. Full paraphrasing, printed scans, and more varied document layouts still need validation. [Method and reproduction](LOCALIZATION_DEMO.md#reproduce-the-pilot) · [Saved case-level results](experiments/localization_pilot.json)

![Pilot results chart comparing section and whole-document detection for four digital PDF conditions](docs/screenshots/pilot-results.png)

## What we did

### 1. Built and measured the original token watermark

The V0 generator looks at the previous four tokens and uses them with a secret key to create a list of favored tokens, called the **green list**. It adds a small bonus to those tokens before sampling the next one. For example, if half of the vocabulary is green, ordinary text should hit the list about half the time under the detector's chance model. Watermarked text should hit it more often. The detector rebuilds each list from the text and key, counts the hits, and reports a **z-score** that measures how far the count is above chance. The original detector flags text at `z ≥ 4`.

We generated normal and watermarked text with Qwen2.5-0.5B-Instruct and varied the strength, fraction of favored tokens, and output length. The strength sweep used 30 marked samples at each setting, with passages around 190 tokens. **Perplexity** measures how predictable the output is to the model and serves as a proxy for fluency.

| Strength (δ) | Mean z-score | Watermarked samples detected | Mean perplexity |
| --- | ---: | ---: | ---: |
| 0.5 | 1.45 | 0/30 | 2.17 |
| 1.0 | 3.35 | 8/30 | 2.23 |
| 1.5 | 4.43 | 22/30 | 2.47 |
| 2.0 | 6.02 | 28/30 | 2.59 |
| 2.5 | 6.98 | 29/30 | 2.90 |

The unwatermarked group in this sweep had mean perplexity **2.06** and **0/30** false flags. Stronger bias made the mark easier to detect and raised perplexity. In the length sweep at δ = 1.0, detection rose from **0% at a 25-token limit** to **70% at a 400-token limit**. Favoring 25% or 50% of the vocabulary gave similar mean z-scores, and both scored higher than favoring 75%. The separate 100-pair baseline at δ = 1.0 detected **19/100** marked passages and flagged **0/100** controls. These small control sets give observed counts for each run. Estimating a rare false-positive rate requires a larger control set. [Method walkthrough](HOW_IT_WORKS.md) · [Strength sweep](experiments/delta_summary.csv) · [Length sweep](experiments/length_summary.csv) · [Green-fraction sweep](experiments/gamma_summary.csv) · [Plots](experiments/plots/)

### 2. Reviewed prior work and chose what to build first

We ranked ten ideas by implementation effort and time, covering repeat-aware detection, document recovery, finding marked spans in mixed text, streaming detection, adaptive watermark strength, keyless AI-text detection, and semantic or hybrid marks. The first two candidates had low setup cost and could reuse the saved Qwen samples. We also inspected existing implementations such as Three Bricks and MarkLLM, and used the SemStamp authors' released data and encoder for the semantic experiment. [Ranked literature review](LITERATURE_REVIEW.md#ranked-candidates) · [SemStamp implementation plan review](SEMANTIC_PLAN_REVIEW.md)

### 3. Tested what happens when text repeats

Suppose a document repeats the same sentence 25 times. When the same next token follows the same four-token context, its green status is identical each time. The original z-score treats those hits like separate evidence and can become overconfident. We added an optional `calibrated` detector that groups identical context and next-token pairs, accounts for different tokens sharing the same green list, and adjusts for trying several ways to weight repeats.

| Test at the original nominal cutoff | Original V0 | Count each pair once | Calibrated combination |
| --- | ---: | ---: | ---: |
| False flags on a periodic unmarked stress test | 14,485/100,000 | 0/100,000 | 0/100,000 |
| False flags on normal Qwen text repeated four times | 4/100 | 0/100 | 0/100 |
| Detections on original marked Qwen text | 19/100 | 17/100 | 17/100 |
| Detections on marked Qwen text repeated four times | 81/100 | 16/100 | 16/100 |

The synthetic test reuses one fixed text under many simulated random green lists. The Qwen test reuses saved model outputs under one key. The strong result is that repetition can inflate V0's apparent evidence. The combined detector showed little gain over simple deduplication in this pilot, so deduplication remains an important baseline. [Calibration method and setup](LITERATURE_REVIEW.md#first-candidate-and-hypothesis) · [Saved calibration results](experiments/calibrated_pilot.json)

### 4. Tested DOCX, PDF, and OCR and recovered reading order

We took the same **100 marked and 100 unmarked Qwen passages**, put them through controlled document conversions, and scored the recovered text. A two-column PDF can look correct on screen while its extraction alternates left and right lines. That changes which tokens appear together and can break the watermark detector. We compared raw extraction, whitespace reflow, a fixed rule that uses coordinates to read the left column before the right, and a joint test that considers multiple reconstructions with one document-level threshold. The coordinate rule uses extracted text and positions. It requires neither the original text nor the watermark key to rebuild the reading order.

Each table entry is **detections among 100 marked passages / false flags among 100 controls** at a 1% nominal threshold.

| Input | Raw extraction | Whitespace reflow | Fixed layout | Joint test |
| --- | ---: | ---: | ---: | ---: |
| Original text | 67 / 1 | 67 / 1 | 67 / 1 | 67 / 1 |
| DOCX | 67 / 1 | 63 / 0 | 67 / 1 | 66 / 1 |
| Single-column PDF | 38 / 1 | 62 / 2 | 64 / 0 | 63 / 2 |
| Two-column PDF | 8 / 2 | 25 / 0 | 64 / 0 | 59 / 0 |
| OCR from two-column PDF at 150 DPI | 11 / 0 | 55 / 0 | 59 / 0 | 56 / 0 |

The DOCX extractor preserved all 200 original passages exactly. In two-column PDFs, fixed layout preserved **97.8%** of distinct watermark token pairs, up from **42.8%** with raw extraction. On those same fixtures, OpenDataLoader PDF and PyMuPDF4LLM detected **19/100** and **14/100** marked texts respectively, and adding both as options to the joint test yielded **55/100**. We also reran OCR at 96 DPI on a paired subset of 25 marked passages and 25 controls. Fixed layout detected **12/25** at 150 DPI and **11/25** at 96 DPI. These figures describe the tested parser settings, controlled page layouts, and clean rasterizations. [Document methodology and commands](DOCUMENT_ROUNDTRIP.md) · [Full pilot](experiments/roundtrip_pilot.json) · [Parser comparison](experiments/roundtrip_pdf_parsers.json) · [Paired DPI check](experiments/roundtrip_96dpi.json)

### 5. Reproduced SemStamp on CPU and tested OCR sentence boundaries

SemStamp uses a sentence encoder to group similar sentences, then looks for a keyed pattern in transitions between those groups. We reused the authors' encoder and released C4 data and adapted the detector to run on CPU by reconstructing the eight fixed masks used by the original CUDA setup. We scored **1,000 clean marked passages**, their **1,000 Pegasus paraphrases**, and **1,000 human controls**. At thresholds with up to **1% observed false positives** on those controls, detection was **94.7%** for clean marked text and **83.9%** for paraphrased text.

For the OCR pilot, we used **8 marked and 8 human passages** at **150 and 96 DPI**. We scored the same OCR transcript twice, once with automatic sentence splits and once with reviewed splits aligned to the released segmentation. Words and punctuation were identical between the two runs, so any score difference came from where the text was split. Reviewed splits raised the mean marked z-score from **4.11 to 4.26** at 150 DPI and from **3.93 to 4.14** at 96 DPI. Both splitting methods detected **7/8** marked passages and flagged **0/8** human passages at each resolution. The boundary comparison used its own fixed threshold and a small cohort. [SemStamp methodology and commands](SEMSTAMP_REPRODUCTION.md) · [Released C4 baseline scores](experiments/semstamp_c4_baseline.json) · [OCR scores](experiments/semstamp_ocr.json) · [Reviewed boundaries](experiments/semstamp_boundary_review.json)

## What to run

The result files are already committed, so you can review the findings directly on GitHub. Run the tests to check the local setup, the one-prompt demo to see how generation and detection fit together, or an experiment to regenerate the reported results.

### Set up and run the tests

Use Python 3.10 or newer. The default Qwen model is about 1 GB on disk and downloads on the first generation run. The test suite runs without downloading model weights.

```powershell
.\.venv\Scripts\python.exe -m pytest -q tests
```

Run this from the repository root after the [quick start](#run-the-document-demo). On macOS or Linux, use `python3 -m venv .venv` and `.venv/bin/python` in place of the Windows launcher and interpreter paths.

### Generate and check one passage

The demo uses the built-in placeholder key by default. To use your own key, add `WATERMARK_SECRET_KEY=your-private-key` to a local `.env` file. Use the same key, model tokenizer, green fraction, and context width for generation and detection.

```powershell
python generate.py --prompt "Explain how GPS works." --delta 2.0 --output wm.json
python -c "import json; from pathlib import Path; Path('wm.txt').write_text(json.loads(Path('wm.json').read_text(encoding='utf-8'))['text'], encoding='utf-8')"
python detect.py --file wm.txt
python detect.py --file wm.txt --method calibrated --alpha 0.001
```

The V0 output shows how many tokens were checked, how many matched the green lists, and the z-score, p-value, and verdict. The calibrated output shows the repeat-aware scores and combined p-value. A single passage can miss the threshold even when it was generated with the watermark. Use `--no-watermark` on the generator to produce a control.

### Reproduce a saved experiment

| Run | What you need | Commands and results |
| --- | --- | --- |
| Original V0 sweeps | Project dependencies and Qwen model weights | [V0 commands below](#v0-experiment-commands) · [saved V0 results](experiments/) |
| Repeat-aware detector | Saved Qwen CSVs and the matching Qwen tokenizer | [Calibration commands](LITERATURE_REVIEW.md#pilot-reproduction) · [saved results](experiments/calibrated_pilot.json) |
| DOCX, PDF, and OCR | Windows OCR and Poppler for the raster path, the document libraries, and the saved Qwen tokenizer. External parser comparison also uses Java. | [Document commands](DOCUMENT_ROUNDTRIP.md#reproduction) · [saved results](experiments/roundtrip_pilot.json) |
| Section localization | Fresh paired Qwen generations, the released human references for the full control set, and OCR tooling for the raster subset | [Localization commands](LOCALIZATION_DEMO.md#reproduce-the-pilot) · [saved results](experiments/localization_pilot.json) |
| SemStamp and OCR boundaries | Released SemStamp data and encoder, additional Python packages, and the document tooling for the OCR run | [SemStamp commands](SEMSTAMP_REPRODUCTION.md#reproduction-commands) · [saved scores](experiments/semstamp_ocr.json) |

#### V0 experiment commands

```bash
python evaluate.py baseline --num-prompts 20 --seeds 5
python evaluate.py delta --num-prompts 10 --seeds 3
python evaluate.py gamma --num-prompts 10 --seeds 3
python evaluate.py length --num-prompts 10 --seeds 3
```

These runs write sample-level CSVs, summaries, metadata, and plots to [experiments/](experiments/). The original runs took roughly 22–35 minutes each on CPU. For a smaller smoke run, use `python evaluate.py baseline --num-prompts 4 --seeds 1 --max-new-tokens 60 --delta 2`. The smoke run writes to the same baseline output paths. Run it in a separate clone if you want to keep the checked-out results intact.

## What is left to do

**Expand the held-out benchmark to real documents.** Build a corpus with real Word-to-PDF exports, printed and scanned pages, tables, and varied column widths. Keep versions of each source document together in the same split, and choose parser settings and detection thresholds before scoring the test split. Compare raw extraction, fixed-layout recovery, and section scoring on the same documents. Use more controls to estimate false-positive rates with uncertainty and compare true detections at matched false-positive rates.

**Test stronger edits and more sources.** Apply full paraphrases and sequences of edits to marked and unmarked passages under the same protocol. Record how much each edit changed the text and report uncertainty across independent sources. Repeat the measurements with additional keys and models. Check whether section localization survives with naturally recurring text, and measure OCR character errors and reading-order recovery separately.

See the [short CPU experiment plan](VNEXT_ROBUSTNESS_LOCALIZATION_PLAN.md), the [December 2026 literature review](VNEXT_LITERATURE_REVIEW.md), and the [full paper plan](VNEXT_RESEARCH_PLAN.md) for the proposed baselines and optional T4 runs.

## What we can build next

The paper candidate is section localization paired with document recovery. A larger benchmark could test whether better recovery preserves local watermark evidence after document conversion or editing, and whether that improvement holds at the same empirical false-positive rate. A follow-up can compare token- and sentence-level watermarks under matched document conditions and controls. Streaming detection and keyless detection are separate ideas in the [ranked literature review](LITERATURE_REVIEW.md#ranked-candidates).

## Where the code and results live

| Area | Main files |
| --- | --- |
| Browser interface and demo service | [demo/](demo/), [demo_server.py](demo_server.py), [LOCALIZATION_DEMO.md](LOCALIZATION_DEMO.md) |
| DOCX export and document localization | [watermark_docx.py](watermark_docx.py), [localize_pdf.py](localize_pdf.py), [localization_fixtures.py](localization_fixtures.py) |
| Localization pilot | [generate_pilot_sources.py](generate_pilot_sources.py), [evaluate_localization.py](evaluate_localization.py), [experiments/localization_pilot.json](experiments/localization_pilot.json) |
| Original watermark and quality experiments | [watermark.py](watermark.py), [generate.py](generate.py), [detect.py](detect.py), [quality.py](quality.py), [evaluate.py](evaluate.py) |
| Repeat-aware detection | [calibrated.py](calibrated.py), [evaluate_calibrated.py](evaluate_calibrated.py) |
| Document conversion, OCR, and recovery | [prepare_roundtrip.py](prepare_roundtrip.py), [recognize_pages.ps1](experiments/recognize_pages.ps1), [prepare_pdf_baselines.py](prepare_pdf_baselines.py), [roundtrip_detect.py](roundtrip_detect.py), [evaluate_roundtrip.py](evaluate_roundtrip.py) |
| SemStamp experiments | [evaluate_semstamp.py](evaluate_semstamp.py), [prepare_semstamp_ocr.py](prepare_semstamp_ocr.py) |
| Verification and saved outputs | [tests/](tests/), [experiments/](experiments/) |
