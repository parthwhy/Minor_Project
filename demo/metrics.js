const ui = (id) => document.getElementById(id);
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const count = new Intl.NumberFormat("en");

export function formatP(value) {
  if (value < 0.0001) return value.toExponential(2);
  return String(Number(value.toPrecision(4)));
}

function evidenceHeight(pValue) {
  return -Math.log10(pValue);
}

export function renderEvidence(data, onPageChange) {
  const graph = ui("page-chart");
  const axis = ui("page-axis");
  graph.replaceChildren();
  axis.replaceChildren();
  ui("evidence-section").hidden = !data.candidate_count;
  if (!data.candidate_count) return;
  const unit = data.location_unit === "section" ? "Section" : "Page";
  ui("evidence-title").textContent = "Evidence by " + unit.toLowerCase();
  ui("evidence-hint").textContent = "Choose a bar to read that " + unit.toLowerCase() + ".";
  graph.setAttribute("aria-label", "Adjusted watermark evidence by " + unit.toLowerCase());
  const threshold = evidenceHeight(data.alpha);
  const scores = data.pages.map((page) => page.best_region ? evidenceHeight(page.best_region.adjusted_p) : 0);
  const upper = Math.max(threshold * 1.2, ...scores);
  const rail = ui("evidence-scroll");
  rail.style.setProperty("--page-count", data.pages.length);
  rail.style.setProperty("--plot-width", (data.pages.length * 18) + "px");
  graph.style.setProperty("--threshold", (100 * (1 - threshold / upper)) + "%");
  ui("chart-cutoff").querySelector("span").textContent = "Cutoff " + formatP(data.alpha);
  const tickEvery = data.pages.length <= 8 ? 1 : Math.max(5, Math.ceil(data.pages.length / 40) * 5);
  for (const [index, page] of data.pages.entries()) {
    const bar = document.createElement("button");
    const p = page.best_region?.adjusted_p;
    bar.type = "button";
    bar.tabIndex = -1;
    bar.className = "page-bar";
    bar.classList.toggle("is-hit", p != null && p <= data.alpha);
    bar.classList.toggle("is-missing", p == null);
    bar.style.setProperty("--bar", (scores[index] / upper * 100) + "%");
    bar.title = unit + " " + page.number + (p == null ? " · unscored" : " · adjusted p = " + formatP(p));
    bar.setAttribute("aria-label", bar.title);
    bar.setAttribute("aria-pressed", "false");
    bar.append(document.createElement("span"));
    bar.addEventListener("click", () => onPageChange(index));
    bar.addEventListener("keydown", (event) => {
      const destination = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: data.pages.length - 1 }[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      const next = Math.max(0, Math.min(destination, data.pages.length - 1));
      onPageChange(next);
      graph.children[next].focus();
    });
    graph.append(bar);
    const tick = document.createElement("span");
    if (index === 0 || index === data.pages.length - 1 || page.number % tickEvery === 0) {
      tick.textContent = page.number;
    }
    axis.append(tick);
  }
}

export function selectEvidencePage(index) {
  const buttons = ui("page-chart").children;
  const selected = buttons[index];
  if (!selected) return;
  for (const [i, button] of Array.from(buttons).entries()) {
    button.setAttribute("aria-pressed", String(i === index));
    button.tabIndex = i === index ? 0 : -1;
  }
  const rail = ui("evidence-scroll");
  const view = rail.getBoundingClientRect();
  const bar = selected.getBoundingClientRect();
  if (bar.left < view.left) rail.scrollLeft += bar.left - view.left - 8;
  if (bar.right > view.right) rail.scrollLeft += bar.right - view.right + 8;
}

export function renderDecision(data) {
  const list = ui("decision-steps");
  list.replaceChildren();
  const details = data.analysis;
  const isWord = data.location_unit === "section";
  const unit = isWord ? "section" : "page";
  const routes = data.pages.reduce((totals, page) => {
    totals[page.source] = (totals[page.source] || 0) + 1;
    return totals;
  }, {});
  const readable = data.pages.filter((page) => page.text).length;
  const extraction = isWord ? readable + (readable === 1 ? " section" : " sections") + " from Word body paragraphs" : [
    (routes["Text layer"] || 0) + " from the PDF text layer",
    (routes["Windows OCR"] || 0) + " from OCR",
    (data.pages.length - readable) + " unavailable",
  ].join(", ");
  const sumTokens = data.pages.reduce((total, page) => total + page.tokens, 0);
  const steps = [
    ["Recover the text", extraction + ". The recovered text contains " + count.format(sumTokens) + " tokens."],
    [
      "Choose regions to test",
      count.format(data.candidate_count) + " regions across " + data.pages_scored + " of " + data.pages.length
        + " " + unit + (data.pages.length === 1 ? "" : "s") + ". Candidates include whole " + unit + "s, recovered paragraphs, and overlapping "
        + details.window_widths.join("- or ") + "-token windows. A candidate needs at least "
        + details.minimum_tokens + " tokens.",
    ],
  ];
  const best = data.best_region;
  if (best) {
    steps.push([
      "Score the strongest region",
      (isWord ? "In section " : "On page ") + best.page + ", " + count.format(best.green_pairs) + " of " + count.format(best.unique_pairs)
        + " distinct pairs were green (" + percent.format(best.green_pairs / best.unique_pairs)
        + "). The configured key decides which tokens are green for each " + details.context_width
        + "-token context. Repeated context and token pairs count once. "
        + "The expected green share under the null model is " + percent.format(details.expected_green_fraction)
        + ". The raw p-value uses the probability of this many green pairs or more under that model.",
      "Raw p = " + formatP(best.p_value),
    ], [
      "Adjust for searching many regions",
      "Testing several regions increases the chance of a coincidental hit. The document-wide correction multiplies the smallest raw p-value by the number of regions, with a cap at 1.",
      "min(1, " + formatP(best.p_value) + " × " + count.format(data.candidate_count) + ") ≈ " + formatP(data.document_p),
    ], [
      "Apply the decision threshold",
      data.verdict === "detected"
        ? "The adjusted p-value meets the cutoff. The reader highlights the shortest region that also passes within the strongest " + unit + "."
        : "The adjusted p-value is above the cutoff. The scan found insufficient evidence for this watermark.",
      formatP(data.document_p) + (data.verdict === "detected" ? " ≤ " : " > ") + formatP(data.alpha),
    ]);
  } else {
    steps.push(["Return an inconclusive result", "No region had enough usable text for a watermark test."]);
  }
  for (const [title, explanation, value] of steps) {
    const item = document.createElement("li");
    const heading = document.createElement("strong");
    const paragraph = document.createElement("p");
    heading.textContent = title;
    paragraph.textContent = explanation;
    item.append(heading, paragraph);
    if (value) {
      const equation = document.createElement("code");
      equation.textContent = value;
      item.append(equation);
    }
    list.append(item);
  }
}

const routeNames = { pdf: "Digital PDFs", text: "Original text", ocr: "Raster OCR" };
const editNames = { unchanged: "Original wording", reword: "Lexical edits", reorder: "Sentence reorder",
  shorten: "Shortening", paraphrase: "Paraphrase" };
const methods = ["Section scan", "Whole document"];

function benchmarkCounts(row) {
  const { marked, unmarked_ai: ai, human_reference: human } = row;
  return {
    detections: [marked.local_hits, marked.whole_hits, marked.n],
    location: [marked.right_page, null, marked.n],
    "false-flags": [ai.local_hits + human.local_hits, ai.whole_hits + human.whole_hits, ai.n + human.n],
  };
}

function drawRate(label, hits, total, seriesIndex) {
  const line = document.createElement("div");
  line.className = "rate-line";
  line.setAttribute("role", "img");
  line.setAttribute("aria-label", label + (total ? ", " + hits + " of " + total + " (" + percent.format(hits / total) + ")" : ", no cases"));
  const track = document.createElement("span");
  track.className = "rate-track";
  const fill = document.createElement("span");
  fill.className = "rate-fill " + (seriesIndex === 0 ? "series-primary" : "series-secondary");
  fill.style.setProperty("--rate", (total ? hits / total * 100 : 0) + "%");
  track.append(fill);
  const value = document.createElement("span");
  value.className = "rate-number";
  value.textContent = total ? hits + "/" + total : "—";
  line.append(track, value);
  return line;
}

function renderBenchmark(entries) {
  const route = ui("benchmark-route").value;
  const mode = ui("benchmark-metric").value;
  const plot = ui("benchmark-chart");
  const table = ui("benchmark-body");
  const legend = ui("benchmark-legend");
  const editOrder = Object.keys(editNames);
  const editRank = (key) => {
    const index = editOrder.indexOf(key.split("/")[1]);
    return index < 0 ? editOrder.length : index;
  };
  const conditions = entries.filter(([key]) => key.split("/")[0] === route)
    .sort(([a], [b]) => editRank(a) - editRank(b));
  plot.replaceChildren();
  table.replaceChildren();
  legend.replaceChildren();
  const series = mode === "location" ? methods.slice(0, 1) : methods;
  for (const [index, label] of series.entries()) {
    const item = document.createElement("li");
    const swatch = document.createElement("i");
    swatch.className = index === 0 ? "series-primary" : "series-secondary";
    item.append(swatch, label);
    legend.append(item);
  }
  for (const [key, row] of conditions) {
    const edit = key.split("/")[1];
    const label = editNames[edit] || edit;
    const figures = benchmarkCounts(row);
    const [local, whole, total] = figures[mode];
    const chartRow = document.createElement("div");
    chartRow.className = "bench-row";
    const title = document.createElement("h3");
    title.textContent = label;
    const seriesLines = document.createElement("div");
    seriesLines.className = "bench-bars";
    seriesLines.append(drawRate(methods[0], local, total, 0));
    if (whole !== null) seriesLines.append(drawRate(methods[1], whole, total, 1));
    chartRow.append(title, seriesLines);
    plot.append(chartRow);

    const record = document.createElement("tr");
    const editCell = document.createElement("th");
    editCell.scope = "row";
    editCell.textContent = label;
    record.append(editCell);
    const [localHits, wholeHits, markedCount] = figures.detections;
    const [localFlags, wholeFlags, controlCount] = figures["false-flags"];
    for (const [value, denominator] of [[localHits, markedCount], [wholeHits, markedCount],
      [figures.location[0], markedCount], [localFlags, controlCount], [wholeFlags, controlCount]]) {
      const cell = document.createElement("td");
      cell.textContent = denominator ? value + "/" + denominator : "—";
      record.append(cell);
    }
    table.append(record);
  }
  const caveat = route === "ocr" ? "The OCR results use a small rasterized subset. " : "";
  const basis = {
    detections: "Counts are detections out of marked documents.",
    location: "Counts are correct pages out of all marked documents. Whole-document scoring gives no page.",
    "false-flags": "Counts are flags out of unmarked documents. Small control groups give limited precision on false alarms.",
  };
  ui("benchmark-note").textContent = caveat + basis[mode]
    + " The same sources recur across edits. Rows include passages left unchanged by the edit rule.";
}

export async function loadBenchmark() {
  const status = ui("benchmark-status");
  try {
    const response = await fetch("/api/benchmark");
    if (!response.ok) throw new Error("Benchmark request failed.");
    const { summary } = await response.json();
    const entries = Object.entries(summary);
    const available = new Set(entries.map(([key]) => key.split("/")[0]));
    const routes = ["pdf", "text", "ocr"].filter((key) => available.has(key));
    if (!routes.length) {
      status.textContent = "No recorded pilot results are available.";
      return;
    }
    const select = ui("benchmark-route");
    for (const route of routes) select.add(new Option(routeNames[route], route));
    for (const id of ["benchmark-route", "benchmark-metric"]) {
      ui(id).addEventListener("change", () => renderBenchmark(entries));
    }
    renderBenchmark(entries);
    ui("benchmark-filters").hidden = false;
    ui("benchmark-results").hidden = false;
    status.hidden = true;
  } catch (error) {
    status.textContent = "The pilot results could not be loaded.";
    console.warn("Pilot results could not be displayed.", error);
  }
}
