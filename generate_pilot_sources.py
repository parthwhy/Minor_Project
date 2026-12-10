"""Generate fresh marked and unmarked Qwen passages for the localization pilot."""

import argparse
from dataclasses import asdict
import json
import math
from pathlib import Path

import torch

import config
from config import GenerationConfig, WatermarkConfig
from generate import generate_texts, load_model

TOPICS = {
    "explanation": (
        "how tides change during a month", "why a metal spoon feels colder than wood",
        "how a municipal water tower maintains pressure", "how a sundial tracks time",
        "why the same sound echoes differently indoors and outdoors",
        "how a bicycle freewheel lets riders coast", "how roots respond to gravity",
        "why rain can form a widespread fog over hills",
    ),
    "instructions": (
        "prepare an inventory of boxes for a move", "reorganize a small book exchange",
        "measure shadows to estimate the height of a tree", "set up a neighborhood repair event",
        "document the defects in a wooden chair", "make a rain gauge from a reused container",
        "label and index photos from a school field trip", "prepare a quiet room for a remote interview",
    ),
    "report": (
        "results from a weekend library survey", "an observation of a salt marsh at low tide",
        "a proposed timetable for a community bus", "a visit to a small historical archive",
        "usage of a shared laundry room over one month", "a comparison of two school garden beds",
        "an inspection of a riverside walking trail", "participation in a neighborhood chess club",
    ),
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--pairs", type=int, default=24)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--seed", type=int, default=12471)
    parser.add_argument("--delta", type=float, default=2.0, help="Watermark strength for marked runs")
    args = parser.parse_args()
    if not 1 <= args.pairs <= sum(map(len, TOPICS.values())) or args.batch_size < 1:
        parser.error("Choose 1–24 pairs and a positive batch size.")
    if not math.isfinite(args.delta) or args.delta <= 0:
        parser.error("Choose a finite, positive watermark strength.")
    if args.output.exists():
        parser.error("Choose a new output path to preserve the earlier corpus.")

    # Interleave domains so a smaller smoke run still covers the three categories.
    cases = [(kind, topics[i]) for i in range(8) for kind, topics in TOPICS.items()][:args.pairs]
    prompts = [
        f"Write an English {kind} about {topic}. Write about 140 words in two plain prose "
        "paragraphs with complete sentences. Do not use headings, bullets, or Markdown."
        for kind, topic in cases
    ]
    model, tokenizer = load_model()
    gen_cfg = GenerationConfig(max_new_tokens=200)
    wm_cfg = WatermarkConfig(delta=args.delta)
    records = []
    for start in range(0, len(prompts), args.batch_size):
        batch = prompts[start:start + args.batch_size]
        seed = args.seed + start
        marked = generate_texts(model, tokenizer, batch, wm_cfg, gen_cfg, seed=seed)
        plain = generate_texts(model, tokenizer, batch, None, gen_cfg, seed=seed)
        for index, (positive, negative) in enumerate(zip(marked, plain), start):
            for label, row in (("marked", positive), ("unmarked_ai", negative)):
                records.append({
                    "id": f"qwen-{index + 1:02d}-{label}", "group": f"qwen-{index + 1:02d}",
                    "label": label, "domain": cases[index][0], "prompt": prompts[index],
                    "seed": seed, "text": row["text"],
                })
        print(f"Generated {min(start + len(batch), len(prompts))}/{len(prompts)} prompt pairs.", flush=True)
    result = {
        "model": config.MODEL_NAME, "revision": model.config._commit_hash,
        "generation": asdict(gen_cfg), "watermark": wm_cfg.public_dict(), "records": records,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
