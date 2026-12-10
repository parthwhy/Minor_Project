import re

import pytest

pytest.importorskip("pypdf")

from config import WatermarkConfig
from detect import WatermarkDetector
from localize_pdf import Page, PdfWatermarkScanner, section_windows, windows
from watermark import context_seed, get_green_list


class NumberTokenizer:
    def __call__(self, text, **_kwargs):
        matches = list(re.finditer(r"\d+", text))
        return {
            "input_ids": [int(match.group()) for match in matches],
            "offset_mapping": [match.span() for match in matches],
        }


def scanner():
    return PdfWatermarkScanner(WatermarkDetector(
        NumberTokenizer(), 64, WatermarkConfig(secret_key="test-key", context_width=4)
    ))


def marked_text(detector):
    ids = [1, 2, 3, 4]
    for _ in range(160):
        seed = context_seed(ids[-4:], detector.cfg.secret_key)
        green = get_green_list(detector.vocab_size, seed, detector.cfg.green_fraction)
        ids.append(int(green[0]))
    return " ".join(map(str, ids))


def test_localization_reports_page_and_adjusts_over_every_region():
    detector = scanner()
    text = marked_text(detector)
    result = detector.scan_pages([Page("", "Unavailable"), Page(text, "Text layer")])
    assert result["verdict"] == "detected"
    best = result["best_region"]
    assert best["page"] == 2
    assert text[best["start"]:best["end"]]
    assert result["candidate_count"] == len(windows(164))
    assert result["document_p"] == pytest.approx(best["p_value"] * result["candidate_count"])
    assert result["analysis"]["context_width"] == 4
    assert result["analysis"]["expected_green_fraction"] == 0.5


def test_page_boundaries_never_create_new_contexts():
    result = scanner().scan_pages([Page("1 2 3 4", "Text layer"), Page("5 6 7 8", "Text layer")])
    assert result["verdict"] == "insufficient_text"
    assert result["whole_document"]["unique_pairs"] == 0
    assert result["candidate_count"] == 0


def test_windows_are_unique_and_cover_the_page_tail():
    spans = windows(351)
    assert len(spans) == len(set(spans))
    assert (223, 351) in spans
    assert (95, 351) in spans


def test_recovered_paragraph_is_a_candidate_without_crossing_line_breaks():
    text = "1 2\n\n" + " ".join(["7"] * 85) + "\n\n1 2"
    offsets = NumberTokenizer()(text)["offset_mapping"]
    assert (2, 87) in section_windows(text, offsets)


def test_word_scan_preserves_body_text_and_reports_a_section(tmp_path):
    pytest.importorskip("docx")
    from watermark_docx import export_docx, read_sections

    detector = scanner()
    path = tmp_path / "sample.docx"
    text = marked_text(detector)
    path.write_bytes(export_docx("Test passage", text))
    assert read_sections(path) == ["Test passage\n\n" + text]
    result = detector.scan_docx(path)
    assert result["location_unit"] == "section"
    assert result["verdict"] == "detected"
    assert result["best_region"]["page"] == 1
