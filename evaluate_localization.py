"""Run paired text, PDF and raster localization tests with reserved source groups."""

import argparse
from collections import defaultdict
from difflib import SequenceMatcher
import hashlib
import json
from pathlib import Path
import platform
import random
import re
from importlib.metadata import version

from config import WatermarkConfig
from localization_fixtures import (
    EDITS, apply_edit, benchmark_pages, development_rows, document_pdf, rasterize_pdf,
)
from localize_pdf import ALPHA, MIN_TOKENS, WINDOW_WIDTHS, Page, load_scanner


def digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def load_human(path: Path, limit: int, seed: int) -> list[dict]:
    from datasets import load_from_disk

    data = load_from_disk(str(path))
    indices = random.Random(seed).sample(range(len(data)), len(data))
    rows = []
    for index in indices:
        text = " ".join(str(data[index]["text"]).split())
        if 100 <= len(text.split()) <= 200:
            rows.append({"id": f"c4-{index}", "group": f"c4-{index}", "label": "human_reference",
                         "domain": "C4", "text": text})
        if len(rows) == limit:
            break
    return rows


def target_span(expected_blocks: list[str], recovered: str) -> dict:
    expected = [block.split() for block in expected_blocks]
    first = len(expected[0])
    end = first + len(expected[1])
    recovered_words = list(re.finditer(r"\S+", recovered))
    original = [word.casefold() for block in expected for word in block]
    observed = [word.group().casefold() for word in recovered_words]
    matcher = SequenceMatcher(None, original, observed, autojunk=False)
    matches = []
    for a, b, n in matcher.get_matching_blocks():
        for i in range(max(a, first), min(a + n, end)):
            matches.append(recovered_words[b + i - a])
    coverage = len(matches) / max(1, end - first)
    return {
        "coverage": coverage,
        "span": (matches[0].start(), matches[-1].end()) if matches and coverage >= 0.65 else None,
    }


def summarize(records: list[dict]) -> dict:
    groups = defaultdict(list)
    for item in records:
        groups[(item["route"], item["edit"])].append(item)
    summary = {}
    for (route, edit), rows in groups.items():
        condition = {}
        for label in ("marked", "unmarked_ai", "human_reference"):
            subset = [r for r in rows if r["label"] == label]
            condition[label] = {
                "n": len(subset),
                "edit_applied": sum(r["edit_applied"] for r in subset),
                "local_hits": sum(r["local_detected"] for r in subset),
                "whole_hits": sum(r["whole_detected"] for r in subset),
                "right_page": sum(r["right_page"] for r in subset),
                "right_region": sum(r["right_region"] for r in subset),
                "wrong_page": sum(r["local_detected"] and not r["right_page"] for r in subset)
                if label == "marked" else None,
                "fully_scored": sum(r["pages_scored"] == r["page_count"] for r in subset),
            }
        summary[f"{route}/{edit}"] = condition
    return summary


def evaluate(args) -> dict:
    data = json.loads(args.sources.read_text(encoding="utf-8"))
    sources = data["records"]
    key_cfg = WatermarkConfig(
        green_fraction=data["watermark"]["green_fraction"],
        context_width=data["watermark"]["context_width"],
    )
    if args.human_dataset:
        sources = sources + load_human(args.human_dataset, args.human_limit, args.seed)
    rewrites = json.loads(args.paraphrases.read_text(encoding="utf-8")) if args.paraphrases else {}
    scanner = load_scanner(data["model"], key_cfg, data["revision"])
    args.work_dir.mkdir(parents=True, exist_ok=True)
    background_pool = [
        row["generated_text"] for row in development_rows() if row["condition"] == "normal"
    ]
    outcomes, edit_log = [], []
    eligible_ocr = dict.fromkeys(r["group"] for r in sources if r["label"] != "human_reference")
    ocr_groups = set(list(eligible_ocr)[:args.ocr_groups])
    human_ocr = dict.fromkeys(r["group"] for r in sources if r["label"] == "human_reference")
    ocr_groups.update(list(human_ocr)[:args.ocr_groups])
    known_ids = {source["id"] for source in sources}
    if set(rewrites) - known_ids:
        raise ValueError("The paraphrase mapping contains unknown source IDs.")
    for index, source in enumerate(sources):
        source_id = source["id"]
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", source_id):
            raise ValueError("Source IDs must contain only letters, digits, underscores or hyphens.")
        group_seed = int(digest(f"{args.seed}:{source['group']}")[:12], 16)
        rng = random.Random(group_seed)
        slot = rng.randrange(3)
        background = [" ".join(text.split()[:92]) for text in rng.sample(background_pool, 3)]
        edit_names = (*EDITS, "paraphrase") if source_id in rewrites else EDITS
        for edit in edit_names:
            if edit == "paraphrase":
                modified = " ".join(rewrites[source_id].split())
                changes = [{"procedure": "external paraphrase"}] if modified != " ".join(source["text"].split()) else []
            else:
                modified, changes = apply_edit(source["text"], edit, group_seed)
            blocks = benchmark_pages(background, modified, slot)
            text_pages = [Page("\n\n".join(group), "Source text") for group in blocks]
            pdf_path = args.work_dir / f"{source_id}-{edit}.pdf"
            pdf_path.write_bytes(document_pdf(blocks, "Research reading packet"))
            reports = [("text", scanner.scan_pages(text_pages)), ("pdf", scanner.scan_pdf(pdf_path, ocr=False))]
            if source["group"] in ocr_groups:
                scan = pdf_path.with_name(f"{pdf_path.stem}-scan.pdf")
                rasterize_pdf(pdf_path, scan)
                reports.append(("ocr", scanner.scan_pdf(scan)))
            edit_log.append({"id": source_id, "edit": edit, "seed": group_seed,
                             "changes": changes, "target_page": slot + 1})
            for route, report in reports:
                positive = source["label"] == "marked"
                best = report["highlight_region"] or report["best_region"]
                hit = report["verdict"] == "detected"
                right_page = bool(positive and hit and best["page"] == slot + 1)
                alignment = target_span(blocks[slot], report["pages"][slot]["text"])
                region = alignment["span"]
                overlap = 0.0
                if right_page and region:
                    lo, hi = region
                    intersection = max(0, min(hi, best["end"]) - max(lo, best["start"]))
                    overlap = intersection / max(1, max(hi, best["end"]) - min(lo, best["start"]))
                outcomes.append({
                    "id": source_id, "group": source["group"], "label": source["label"],
                    "domain": source["domain"], "edit": edit, "edit_applied": bool(changes),
                    "edit_operations": len(changes), "route": route, "source_hash": digest(source["text"]),
                    "target_words": len(modified.split()), "true_page": slot + 1 if positive else None,
                    "selected_page": best["page"] if best else None,
                    "marked_span_alignment": round(alignment["coverage"], 4) if positive else None,
                    "intersection_over_union": round(overlap, 4) if positive else None,
                    "right_page": right_page, "right_region": right_page and overlap >= 0.25,
                    "local_detected": hit, "whole_detected": report["whole_document"]["detected"],
                    "document_p": report["document_p"], "whole_p": report["whole_document"]["p_value"],
                    "pages_scored": report["pages_scored"], "page_count": len(report["pages"]),
                    "candidate_count": report["candidate_count"], "seconds": report.get("seconds"),
                })
        print(f"Evaluated {index + 1}/{len(sources)} source passages.", flush=True)
    (args.work_dir / "edit-manifest.json").write_text(json.dumps(edit_log, indent=2, ensure_ascii=False),
                                                     encoding="utf-8")
    return {
        "alpha": ALPHA, "window_widths": WINDOW_WIDTHS, "min_tokens": MIN_TOKENS,
        "regions": "whole pages, token windows and recovered paragraphs",
        "generation_model": data["model"], "generation_revision": data["revision"],
        "generation": data["generation"], "watermark": data["watermark"], "seed": args.seed,
        "human_reference": "SemStamp released original-c4-texts" if args.human_dataset else None,
        "runtime": {"python": platform.python_version(),
                    **{name: version(name) for name in ("numpy", "scipy", "pypdf", "reportlab", "tokenizers")}},
        "summary": summarize(outcomes), "records": outcomes,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, required=True)
    parser.add_argument("--human-dataset", type=Path, help="SemStamp original-c4-texts Arrow directory")
    parser.add_argument("--human-limit", type=int, default=24)
    parser.add_argument("--seed", type=int, default=7194)
    parser.add_argument("--ocr-groups", type=int, default=0, help="Leading paired prompt groups and separate human controls")
    parser.add_argument("--paraphrases", type=Path, help="Optional JSON object mapping source IDs to rewritten text")
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.human_limit < 1 or args.ocr_groups < 0:
        parser.error("Human limit must be positive and OCR group count nonnegative.")
    report = evaluate(args)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
