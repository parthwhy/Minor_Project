"""Serve the local watermark inspection demo."""

from argparse import ArgumentParser
from base64 import b64encode
from functools import lru_cache
from io import BytesIO
import json
from pathlib import Path
from secrets import randbits
from tempfile import TemporaryDirectory
from threading import Lock
from time import perf_counter

from flask import Flask, abort, jsonify, request, send_file
from pypdf.errors import PdfReadError

from config import MODEL_NAME, PROJECT_ROOT, GenerationConfig, WatermarkConfig
from demo_pipeline import EDIT_ORDER, MAX_SOURCE_CHARS, build_packet, edit_passage
from localization_fixtures import demo_pdf
from localize_pdf import PdfWatermarkScanner, load_scanner
from watermark_docx import export_docx, read_sections

app = Flask(__name__, static_folder="demo", static_url_path="/assets")
app.config.update(MAX_CONTENT_LENGTH=25 * 1024 * 1024, TRUSTED_HOSTS=["localhost", "127.0.0.1", "[::1]"])
SAMPLES = {"marked": "mixed-report.pdf", "clean": "unmarked-report.pdf", "docx": "library-donations-watermarked.docx"}
WORD_MEDIA = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
RUN_LOCK = Lock()
REPORT = PROJECT_ROOT / "experiments" / "localization_pilot.json"
GENERATION_EXAMPLE = PROJECT_ROOT / "demo" / "generation-example.json"
DEMO_MODEL = "Qwen/Qwen2.5-0.5B-Instruct"
DEMO_REVISION = "7ae557604adf67be50417f59c2c2f167def9a775"
LIVE_TOKEN_LIMIT = 500


@lru_cache(maxsize=3)
def sample_bytes(sample: str) -> bytes:
    if sample == "docx":
        source = example_data()
        return export_docx(source["title"], source["text"])
    return demo_pdf(marked=sample == "marked")


def example_data() -> dict:
    return json.loads(GENERATION_EXAMPLE.read_text(encoding="utf-8"))


@lru_cache(maxsize=2)
def scanner_for(demo: bool) -> PdfWatermarkScanner:
    if demo:
        cfg = WatermarkConfig(secret_key="CHANGE_THIS_KEY")
        return load_scanner(DEMO_MODEL, cfg, DEMO_REVISION)
    return load_scanner()


@lru_cache(maxsize=1)
def generator_model():
    from generate import load_model

    return load_model()


@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.get("/api/samples/<sample>")
def sample_document(sample: str):
    if sample not in SAMPLES:
        abort(404)
    is_docx = sample == "docx"
    return send_file(BytesIO(sample_bytes(sample)), mimetype=WORD_MEDIA if is_docx else "application/pdf",
                     download_name=SAMPLES[sample], as_attachment=is_docx)


@app.get("/api/generation-example")
def generation_example():
    return jsonify(example_data())


@app.post("/api/generate")
def generate_document():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(error="Enter a text prompt."), 400
    prompt = payload.get("prompt")
    marked = payload.get("marked", True)
    if type(marked) is not bool:
        return jsonify(error="Choose a marked or unmarked response."), 400
    default_title = "Watermarked model response" if marked else "Unmarked model response"
    title = payload.get("title") or default_title
    if not isinstance(prompt, str) or not 1 <= len(prompt.strip()) <= 2000:
        return jsonify(error="Enter a prompt between 1 and 2,000 characters."), 400
    if not isinstance(title, str) or len(title) > 100 or any(ord(char) < 32 for char in title):
        return jsonify(error="Choose a one-line title up to 100 characters."), 400
    if not RUN_LOCK.acquire(blocking=False):
        return jsonify(error="A scan or generation is running. Try again after it finishes."), 409
    try:
        from generate import generate_texts

        started = perf_counter()
        model, tokenizer = generator_model()
        watermark = WatermarkConfig(delta=2.5) if marked else None
        generation = GenerationConfig(max_new_tokens=LIVE_TOKEN_LIMIT)
        seed = randbits(32)
        output = generate_texts(model, tokenizer, [prompt.strip()], watermark, generation, seed=seed)[0]
        text = output["text"].strip()
        if not text:
            return jsonify(error="The model returned no text. Try asking for a short article or report."), 422
        document = export_docx(title.strip() or default_title, text)
        return jsonify({
            "filename": "generated-watermarked.docx" if marked else "generated-unmarked.docx",
            "text": text, "model": MODEL_NAME, "marked": marked, "token_limit": LIVE_TOKEN_LIMIT,
            "device": next(model.parameters()).device.type, "tokens": len(output["token_ids"]),
            "seconds": round(perf_counter() - started, 1), "seed": seed,
            "docx": b64encode(document).decode("ascii"),
        })
    except ImportError:
        app.logger.exception("Generator dependencies are missing")
        return jsonify(error="Install the model dependencies with python -m pip install -r requirements.txt."), 503
    except (OSError, RuntimeError, MemoryError):
        app.logger.exception("Could not generate the Word document")
        return jsonify(error="The local model could not generate a response. Check the model cache and available memory."), 503
    finally:
        RUN_LOCK.release()


@app.get("/api/pipeline/example/<mode>")
def pipeline_example(mode: str):
    documents = {"marked": "document-b.docx", "control": "document-a.docx"}
    if mode not in documents:
        abort(404)
    folder = PROJECT_ROOT / "demo" / "spotify"
    title, _, passage = read_sections(folder / documents[mode])[0].partition("\n\n")
    example = json.loads((folder / "example.json").read_text(encoding="utf-8"))
    return jsonify(text=passage, title=title, marked=mode == "marked", model=example["model"])


@app.post("/api/pipeline/<stage>")
def pipeline_stage(stage: str):
    if stage not in ("edit", "assemble"):
        abort(404)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(error="Choose a passage first."), 400
    text = payload.get("text")
    edits = payload.get("edits", [])
    seed = payload.get("seed")
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= MAX_SOURCE_CHARS:
        return jsonify(error=f"Choose a passage between 1 and {MAX_SOURCE_CHARS:,} characters."), 400
    if not isinstance(edits, list) or any(name not in EDIT_ORDER for name in edits):
        return jsonify(error="Choose supported text edits."), 400
    if seed is None and stage == "edit":
        seed = randbits(32)
    if type(seed) is not int or not 0 <= seed < 2**32:
        return jsonify(error="Preview the edited passage before assembling the PDF."), 400
    if stage == "edit":
        return jsonify(edit_passage(text, edits, seed))
    pages = payload.get("pages")
    if type(pages) is not int or not 20 <= pages <= 30:
        return jsonify(error="Choose between 20 and 30 pages."), 400
    try:
        pdf, truth = build_packet(text, edits, seed, pages)
    except ValueError:
        return jsonify(error="The edited passage did not fit on one page. Try shortening it."), 400
    return jsonify(pdf=b64encode(pdf).decode("ascii"), truth=truth)


@app.get("/api/benchmark")
def benchmark():
    if not REPORT.is_file():
        return jsonify({"summary": {}})
    report = json.loads(REPORT.read_text(encoding="utf-8"))
    return jsonify({"summary": report["summary"], "alpha": report["alpha"]})


@app.post("/api/scan")
def scan():
    file = request.files.get("document", request.files.get("pdf"))
    sample = request.form.get("sample")
    if (file is None) == (sample is None) or (sample is not None and sample not in SAMPLES):
        return jsonify(error="Choose an example or upload one PDF or DOCX."), 400
    if not RUN_LOCK.acquire(blocking=False):
        return jsonify(error="A scan or generation is running. Try again after it finishes."), 409
    try:
        with TemporaryDirectory(prefix="watermark-demo-") as directory:
            filename = SAMPLES[sample] if sample else Path((file.filename or "").replace("\\", "/")).name
            extension = Path(filename).suffix.lower()
            if extension not in {".pdf", ".docx"}:
                return jsonify(error="Choose a PDF or DOCX file."), 400
            path = Path(directory) / f"input{extension}"
            if sample:
                path.write_bytes(sample_bytes(sample))
            else:
                file.save(path)
            if not path.stat().st_size:
                return jsonify(error="The uploaded file is empty."), 400
            scanner = scanner_for(bool(sample))
            if extension == ".docx":
                result = scanner.scan_docx(path, max_sections=100)
            else:
                result = scanner.scan_pdf(path, ocr=request.form.get("ocr") != "0", max_pages=100)
            result.update({"filename": filename, "sample": sample})
            return jsonify(result)
    except (PdfReadError, ValueError) as error:
        return jsonify(error=str(error) if isinstance(error, ValueError) else "The PDF could not be read."), 400
    except OSError:
        app.logger.exception("Could not prepare a document scan")
        return jsonify(error="The scan could not start. Check the tokenizer cache and local dependencies."), 503
    finally:
        RUN_LOCK.release()


@app.errorhandler(413)
def file_too_large(_error):
    return jsonify(error="Choose a document smaller than 25 MB."), 413


def main() -> None:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    app.run(host="127.0.0.1", port=args.port, threaded=True)


if __name__ == "__main__":
    main()
