import { formatP } from "./metrics.js";

const ui = (id) => document.getElementById("pipeline-" + id);
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

async function json(url, payload) {
  const options = payload === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  };
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The server could not finish this step.");
  return data;
}

function describeEdit({ kind, changes }) {
  if (kind === "reorder") {
    return changes.length
      ? "Swapped sentences " + changes[0].swapped_indices.map((index) => index + 1).join(" and ") + "."
      : "Sentence swap skipped. The passage needs two interior sentences.";
  }
  if (kind === "reword") {
    return changes.length
      ? "Replaced " + changes.map(({ before, after }) => "“" + before + "” with “" + after + "”").join(", ") + "."
      : "Phrase replacement skipped. No phrases matched the replacement list.";
  }
  return changes.length
    ? "Removed sentence " + (changes[0].removed_index + 1) + "."
    : "Shortening skipped. No eligible interior sentence could be removed.";
}

export function mountPipeline(scan, showDetails) {
  const steps = Array.from(document.querySelectorAll("[data-pipeline-step]"));
  const panels = Array.from(document.querySelectorAll("[data-pipeline-panel]"));
  const fields = Array.from(document.querySelectorAll("#pipeline fieldset"));
  let stage = 0;
  let busy = false;
  let source = null;
  let edit = null;
  let packet = null;
  let report = null;
  let pdfUrl = null;

  function sync() {
    const reached = report ? 3 : edit ? 2 : source ? 1 : 0;
    for (const [index, button] of steps.entries()) {
      panels[index].hidden = index !== stage;
      button.disabled = busy || index > reached;
      if (index === stage) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      button.classList.toggle("is-complete", index < reached);
    }
    for (const field of fields) field.disabled = busy;
    ui("placement").disabled = busy || !edit;
    ui("scan").disabled = busy || !packet;
    ui("report").hidden = !report;
    ui("packet").hidden = !packet;
    panels[stage].setAttribute("aria-busy", String(busy));
  }

  function status(text, error = false) {
    ui("status").textContent = text;
    ui("status").classList.toggle("error", error);
  }

  function go(index, focus = true) {
    panels[stage].setAttribute("aria-busy", "false");
    stage = index;
    sync();
    if (focus) {
      const heading = panels[index].querySelector("h2");
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
  }

  function clearPacket() {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = null;
    packet = null;
    report = null;
  }

  function clearEdits() {
    edit = null;
    clearPacket();
    ui("edited").textContent = "Apply edits to see the changes here.";
    ui("log").hidden = true;
  }

  function acceptSource(passage) {
    source = passage;
    clearEdits();
    ui("original").textContent = passage.text;
    status(passage.tokens
      ? "Generated " + passage.tokens + " tokens with " + passage.model + "."
      : "Prepared passage loaded.");
    go(1);
  }

  async function run(text, action) {
    if (busy) return;
    busy = true;
    sync();
    status(text);
    try {
      await action();
    } catch (error) {
      status(error instanceof SyntaxError ? "The server could not finish this step." : error.message, true);
    } finally {
      busy = false;
      sync();
    }
  }

  function revealPlacement(visible) {
    const { truth } = packet;
    ui("reveal").setAttribute("aria-pressed", String(visible));
    ui("reveal").textContent = visible ? "Hide planted page" : "Reveal planted page";
    for (const [index, page] of Array.from(ui("pages-preview").children).entries()) {
      const planted = visible && index + 1 === truth.target_page;
      page.classList.toggle("is-planted", planted);
      page.setAttribute("aria-label", "Page " + (index + 1) + (planted ? ", planted passage" : ""));
    }
    const share = percent.format(truth.target_words / truth.document_words);
    ui("placement-facts").textContent = visible
      ? "Planted on page " + truth.target_page + " of " + truth.page_count + ". The passage makes up " + share + " of body words."
      : "One passage was placed at random across " + truth.page_count + " pages. Reveal its page now or wait for the scan.";
  }

  function renderReport() {
    const { truth } = packet;
    const hit = report.verdict === "detected";
    const found = hit ? report.best_region.page : null;
    const verdict = hit ? "Watermark evidence found" :
      report.verdict === "no_match" ? "No matching watermark" : "Insufficient readable text";
    ui("verdict").textContent = verdict;
    ui("verdict").dataset.hit = String(hit);
    const metrics = [
      ["Planted page", truth.target_page + " of " + truth.page_count],
      ["Detected page", found === null ? "None above cutoff" : String(found)],
      ["Planted share", percent.format(truth.target_words / truth.document_words) + " of body words"],
      ["Adjusted p-value", report.candidate_count ? formatP(report.document_p) : "Unavailable"],
      ["Whole-document p-value", report.whole_document.unique_pairs ? formatP(report.whole_document.p_value) : "Unavailable"],
      ["Regions tested", String(report.candidate_count)],
    ];
    ui("metrics").replaceChildren(...metrics.map(([name, value]) => {
      const item = document.createElement("div");
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = name;
      definition.textContent = value;
      item.append(term, definition);
      return item;
    }));
    const answer = source.marked
      ? found === truth.target_page ? "The detector recovered the planted page."
        : found ? "The strongest detected region was on a different page." : "The detector missed this marked passage."
      : hit ? "The scan flagged this unmarked control." : "The unmarked control did not produce a detection.";
    status(answer);
  }

  steps.forEach((button, index) => button.addEventListener("click", () => {
    status("");
    go(index);
  }));
  ui("source").addEventListener("change", () => {
    const live = ui("source").value.startsWith("live-");
    ui("prompt-field").hidden = !live;
    ui("prepare-label").textContent = live ? "Generate passage" : "Load passage";
  });
  ui("prepare").addEventListener("click", () => {
    const [route, mode] = ui("source").value.split("-");
    const live = route === "live";
    const prompt = ui("prompt").value.trim();
    if (live && !prompt) {
      status("Enter a prompt to generate a passage.", true);
      return;
    }
    run(live ? "Generating locally. The model can take a minute or more on CPU…" : "Loading the prepared passage…", async () => {
      const passage = live
        ? await json("/api/generate", { prompt, title: "Music Streaming System Design", marked: mode === "marked" })
        : await json("/api/pipeline/example/" + mode);
      acceptSource(passage);
    });
  });
  const editOptions = Array.from(ui("edit-fields").querySelectorAll('input[type="checkbox"]'));
  for (const checkbox of editOptions) checkbox.addEventListener("change", () => {
    clearEdits();
    status("");
    sync();
  });
  ui("edit").addEventListener("click", () => run("Applying edits to the passage…", async () => {
    const edits = editOptions.filter((input) => input.checked).map((input) => input.value);
    const request = { text: source.text, edits };
    const data = await json("/api/pipeline/edit", request);
    clearPacket();
    edit = { ...request, seed: data.seed };
    ui("edited").textContent = data.edited;
    ui("log").replaceChildren(...data.operations.map((operation) => {
      const item = document.createElement("li");
      item.textContent = describeEdit(operation);
      return item;
    }));
    ui("log").hidden = !data.operations.length;
    status(data.before_words + " words before editing and " + data.after_words + " after." +
      (data.original === data.edited ? " The text stayed the same." : ""));
  }));
  ui("placement").addEventListener("click", () => {
    status("");
    go(2);
  });
  ui("pages").addEventListener("input", () => {
    clearPacket();
    status("");
    sync();
  });
  ui("build").addEventListener("click", () => {
    if (!ui("pages").reportValidity()) return;
    run("Choosing a page and writing the PDF…", async () => {
      const data = await json("/api/pipeline/assemble", { ...edit, pages: Number(ui("pages").value) });
      clearPacket();
      const bytes = Uint8Array.from(atob(data.pdf), (character) => character.charCodeAt(0));
      const file = new File([bytes], "research-reading-packet.pdf", { type: "application/pdf" });
      packet = { file, truth: data.truth };
      pdfUrl = URL.createObjectURL(file);
      ui("download").href = pdfUrl;
      ui("pages-preview").replaceChildren(...Array.from({ length: data.truth.page_count }, (_, index) => {
        const page = document.createElement("li");
        page.textContent = index + 1;
        return page;
      }));
      revealPlacement(false);
      status("PDF assembled. The detector will receive this file.");
    });
  });
  ui("reveal").addEventListener("click", () => revealPlacement(ui("reveal").getAttribute("aria-pressed") !== "true"));
  ui("scan").addEventListener("click", () => run("Extracting text and scoring regions across the PDF…", async () => {
    go(3);
    const result = await scan(packet.file);
    if (!result) {
      go(2);
      throw new Error("The scan could not finish. Check the scanner status and retry.");
    }
    report = result;
    renderReport();
  }));
  ui("detailed-scan").addEventListener("click", () => showDetails(report, packet.file));
  ui("reset").addEventListener("click", () => {
    source = null;
    clearEdits();
    status("");
    go(0);
  });
  sync();
  return (passage) => {
    if (busy) {
      status("Wait for the current pipeline step to finish before loading a new passage.", true);
      return;
    }
    acceptSource(passage);
  };
}
