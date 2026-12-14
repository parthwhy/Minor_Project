import { formatP, loadBenchmark, renderDecision, renderEvidence, selectEvidencePage } from "./metrics.js";
import { renderWalkthrough } from "./walkthrough.js";
import { mountPipeline } from "./pipeline.js";

const ui = (id) => document.getElementById(id);
const examples = Array.from(document.querySelectorAll("[data-sample]"));
const spotifyFiles = Array.from(document.querySelectorAll("[data-spotify-file]"));
const views = Array.from(document.querySelectorAll("[data-view]"));
const navigation = Array.from(document.querySelectorAll(".section-nav a"));
let selectedFile = null;
let result = null;
let pageIndex = 0;
let busy = false;
let localUrl = null;
let generating = false;
let generatedFile = null;
let generatedPassage = null;
let generatedUrl = null;
let spotifyExample = null;
let comparing = false;
const spotifyResults = new Map();

function showView() {
  const active = views.find((view) => "#" + view.id === window.location.hash) || ui("detection");
  for (const view of views) view.hidden = view !== active;
  for (const link of navigation) {
    if (link.hash === "#" + active.id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  window.scrollTo(0, 0);
}

function navigateTo(hash) {
  if (window.location.hash !== hash) window.history.pushState(null, "", hash);
  showView();
}

function openDetection() {
  navigateTo("#detection");
  document.querySelector(".viewer").focus({ preventScroll: true });
}

for (const link of navigation) {
  link.addEventListener("click", (event) => {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    navigateTo(link.hash);
  });
}
window.addEventListener("popstate", showView);
window.addEventListener("hashchange", showView);
showView();

function selectFile(file) {
  if (!file) return;
  if (!/\.(pdf|docx)$/i.test(file.name) || file.size >= 25 * 1024 * 1024) {
    message("Choose a PDF or DOCX smaller than 25 MB.", true);
    return;
  }
  selectedFile = file;
  ui("file-label").textContent = file.name;
  ui("submit").disabled = busy;
  ui("message").hidden = true;
}

function message(text, error = false) {
  ui("message").textContent = text;
  ui("message").classList.toggle("error", error);
  ui("message").hidden = false;
}

function changePage(index) {
  pageIndex = Math.max(0, Math.min(index, result.pages.length - 1));
  const page = result.pages[pageIndex];
  if (!page) return;
  selectEvidencePage(pageIndex);
  ui("page-select").value = String(pageIndex);
  ui("previous").disabled = pageIndex === 0;
  ui("next").disabled = pageIndex === result.pages.length - 1;
  const unit = result.location_unit === "section" ? "Section" : "Page";
  ui("page-label").textContent = unit + " " + page.number;
  ui("page-route").textContent = page.source;
  ui("page-issue").textContent = page.issue || "";
  ui("page-issue").hidden = !page.issue;
  const text = page.text || "";
  const highlight = result.highlight_region?.page === page.number ? result.highlight_region : null;
  ui("page-text").replaceChildren();
  if (highlight) {
    const points = Array.from(text);
    const marked = document.createElement("mark");
    marked.textContent = points.slice(highlight.start, highlight.end).join("");
    ui("page-text").append(points.slice(0, highlight.start).join(""), marked,
      points.slice(highlight.end).join(""));
  } else {
    ui("page-text").textContent = text;
  }
}

function showResult(data, file) {
  result = data;
  const isWord = data.location_unit === "section";
  const unit = isWord ? "section" : "page";
  const titleCaseUnit = isWord ? "Section" : "Page";
  const verdicts = {
    detected: "Watermark evidence found",
    no_match: "No matching watermark",
    insufficient_text: "Insufficient readable text",
  };
  ui("viewer-title").textContent = data.filename;
  const missing = data.pages.length - data.pages_scored;
  ui("viewer-meta").textContent = data.pages.length + " " + unit + (data.pages.length === 1 ? "" : "s") + " · " + data.seconds + " s"
    + (missing ? " · " + missing + " unscored" : "");
  ui("verdict").textContent = verdicts[data.verdict];
  ui("outcome").classList.toggle("detected", data.verdict === "detected");
  ui("next-evidence").textContent = data.verdict === "detected"
    ? (isWord ? "Strongest region in section " : "Strongest region on page ") + data.best_region.page
    : "Document threshold " + data.alpha;
  ui("p-value").textContent = data.candidate_count ? formatP(data.document_p) : "—";
  ui("sections").textContent = data.candidate_count;
  ui("pages-scored").textContent = data.pages_scored + " / " + data.pages.length;
  ui("coverage-label").textContent = titleCaseUnit + "s scored";
  ui("page-select-label").textContent = titleCaseUnit;
  ui("previous").setAttribute("aria-label", "Previous " + unit);
  ui("next").setAttribute("aria-label", "Next " + unit);
  ui("page-select").replaceChildren(...data.pages.map((page, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = titleCaseUnit + " " + page.number;
    return option;
  }));
  if (localUrl) URL.revokeObjectURL(localUrl);
  localUrl = file ? URL.createObjectURL(file) : null;
  ui("open-pdf").href = localUrl || "/api/samples/" + data.sample;
  ui("open-pdf").textContent = isWord ? "Download DOCX ↓" : "Open PDF ↗";
  if (isWord) ui("open-pdf").setAttribute("download", data.filename);
  else ui("open-pdf").removeAttribute("download");
  ui("open-pdf").hidden = false;
  ui("empty").hidden = true;
  ui("results").hidden = false;
  document.querySelector(".document").hidden = !data.pages.length;
  ui("decision").open = false;
  renderDecision(data);
  renderEvidence(data, changePage);
  const bestPage = data.verdict === "detected" ? data.best_region.page - 1 : 0;
  changePage(bestPage);
  ui("message").hidden = true;
}

async function scan(sample = null, selected = selectedFile) {
  if (busy || (!sample && !selected)) return;
  if (generating) {
    message("Wait for the document generation to finish before scanning.", true);
    return;
  }
  busy = true;
  const file = sample ? null : selected;
  ui("submit").disabled = true;
  examples.forEach((button) => { button.disabled = true; });
  updateSpotifyControls();
  document.querySelector(".viewer").setAttribute("aria-busy", "true");
  message("Reading the document and scoring watermark evidence…");
  const form = new FormData();
  if (sample) form.set("sample", sample);
  else form.set("document", file);
  form.set("ocr", ui("ocr").checked ? "1" : "0");
  try {
    const response = await fetch("/api/scan", { method: "POST", body: form });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not scan this document.");
    showResult(data, file);
    return data;
  } catch (error) {
    message(error instanceof SyntaxError ? "The server could not finish the scan." : error.message, true);
  } finally {
    busy = false;
    ui("submit").disabled = !selectedFile;
    examples.forEach((button) => { button.disabled = false; });
    updateSpotifyControls();
    document.querySelector(".viewer").setAttribute("aria-busy", "false");
  }
}

ui("pdf-input").addEventListener("change", (event) => selectFile(event.target.files[0]));
ui("upload-form").addEventListener("submit", (event) => { event.preventDefault(); scan(); });
ui("open-spotify-comparison").addEventListener("click", (event) => {
  if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
  event.preventDefault();
  navigateTo("#detection");
  ui("spotify-comparison").open = true;
  ui("spotify-comparison").querySelector("summary").focus();
});
examples.forEach((button) => button.addEventListener("click", () => {
  if (button.dataset.sample === "docx") openDetection();
  scan(button.dataset.sample);
}));
ui("dropzone").addEventListener("dragover", (event) => {
  event.preventDefault();
  ui("dropzone").classList.add("dragging");
});

function updateSpotifyControls() {
  for (const button of spotifyFiles) button.disabled = !spotifyExample || comparing || busy || generating;
  ui("spotify-reveal").disabled = spotifyResults.size !== spotifyFiles.length || comparing;
  ui("use-spotify-prompt").disabled = !spotifyExample || generating;
}

async function loadSpotifyExample() {
  try {
    const response = await fetch("/assets/spotify/example.json");
    if (!response.ok) throw new Error("Spotify example is unavailable.");
    const example = await response.json();
    renderWalkthrough(example);
    spotifyExample = example;
    updateSpotifyControls();
  } catch (error) {
    ui("walkthrough-status").textContent = "The token example could not be loaded.";
    ui("spotify-comparison-status").textContent = "The comparison could not be loaded.";
    console.warn(error);
  }
}

for (const button of spotifyFiles) button.addEventListener("click", async () => {
  if (button.disabled) return;
  const label = button.dataset.spotifyFile;
  const name = "document-" + label.toLowerCase() + ".docx";
  const status = ui("spotify-comparison-status");
  comparing = true;
  updateSpotifyControls();
  status.textContent = "Opening document " + label + "…";
  try {
    const response = await fetch("/assets/spotify/" + name);
    if (!response.ok) throw new Error("Could not open document " + label + ".");
    const file = new File([await response.blob()], name, {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    const data = await scan(null, file);
    if (!data) {
      status.textContent = "Document " + label + " could not be scored. Check the scan status.";
      return;
    }
    spotifyResults.set(label, data.verdict);
    const outcomes = { detected: "Evidence found", no_match: "No match", insufficient_text: "Insufficient text" };
    const adjusted = data.candidate_count ? " · p = " + formatP(data.document_p) : "";
    ui("spotify-result-" + label.toLowerCase()).textContent = outcomes[data.verdict] + adjusted;
    if (ui("spotify-method").hidden) {
      status.textContent = spotifyResults.size === spotifyFiles.length
        ? "Both scans complete. Reveal their generation settings."
        : "Document " + label + " scanned. Try the other file.";
    } else {
      status.textContent = "Document " + label + " scanned again. See the generation settings below.";
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    comparing = false;
    updateSpotifyControls();
  }
});

ui("spotify-reveal").addEventListener("click", () => {
  const labels = spotifyExample.documents.map(({ label, marked }) =>
    label + " was generated " + (marked ? "with" : "without") + " the watermark.").join(" ");
  ui("spotify-comparison-status").textContent = labels;
  ui("spotify-method-text").textContent = labels + " Both use " + spotifyExample.model + ", sampling seed " +
    spotifyExample.samplingSeed + ", and a limit of " + spotifyExample.maxTokens +
    " generated tokens. We exported complete sentences under the same title. The files use the public demo settings. The prompt was “" +
    spotifyExample.prompt + "”";
  ui("spotify-method").hidden = false;
});

ui("use-spotify-prompt").addEventListener("click", () => {
  ui("prompt").value = spotifyExample.prompt;
  ui("document-title").value = spotifyExample.title;
  ui("prompt").focus();
});
ui("dropzone").addEventListener("dragleave", () => ui("dropzone").classList.remove("dragging"));
ui("dropzone").addEventListener("drop", (event) => {
  event.preventDefault();
  ui("dropzone").classList.remove("dragging");
  selectFile(event.dataTransfer.files[0]);
});
ui("page-select").addEventListener("change", (event) => changePage(Number(event.target.value)));
ui("previous").addEventListener("click", () => changePage(pageIndex - 1));
ui("next").addEventListener("click", () => changePage(pageIndex + 1));
ui("download").addEventListener("click", () => {
  if (!result) return;
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
  link.href = url;
  link.download = "watermark-results.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function loadGenerationExample() {
  try {
    const response = await fetch("/api/generation-example");
    if (!response.ok) return;
    const data = await response.json();
    ui("generation-title").textContent = data.title;
    ui("generation-prompt").textContent = data.prompt;
    ui("generation-text").textContent = data.text;
    const settings = ui("generation-settings");
    for (const [name, value] of [
      ["Model", data.model], ["Context", data.context_width + " tokens"],
      ["Green list", (data.green_fraction * 100) + "%"], ["Score bonus δ", "+" + data.delta],
      ["Temperature", data.temperature], ["Top-p", data.top_p], ["Seed", data.seed],
    ]) {
      const field = document.createElement("div");
      const term = document.createElement("dt");
      const definition = document.createElement("dd");
      term.textContent = name;
      definition.textContent = value;
      field.append(term, definition);
      settings.append(field);
    }
    ui("generation-preparation").textContent = data.preparation;
    ui("generation-example").hidden = false;
  } catch (error) {
    console.warn("The generated DOCX example could not be loaded.", error);
  }
}

function setGenerationStatus(text, state = "idle") {
  const status = ui("generation-status");
  status.textContent = text;
  status.dataset.state = state;
}

function renderGenerationMetrics(data) {
  const metrics = ui("live-metadata");
  metrics.replaceChildren();
  for (const [name, value] of [["Model", data.model], ["Device", data.device.toUpperCase()],
    ["Tokens", data.tokens], ["Elapsed", data.seconds + " s"], ["Seed", data.seed]]) {
    const field = document.createElement("div");
    const term = document.createElement("dt");
    const definition = document.createElement("dd");
    term.textContent = name;
    definition.textContent = value;
    field.append(term, definition);
    metrics.append(field);
  }
}

ui("generation-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (generating) return;
  if (busy) {
    setGenerationStatus("Wait for the current scan to finish before generating.", "error");
    return;
  }
  generating = true;
  updateSpotifyControls();
  ui("generate-button").disabled = true;
  ui("live-scan").disabled = true;
  ui("live-pipeline").disabled = true;
  ui("generation-progress").hidden = false;
  ui("generator-preview").setAttribute("aria-busy", "true");
  setGenerationStatus("Generating with the local model. The first run also loads the model weights…");
  const title = ui("document-title").value.trim();
  try {
    const response = await fetch("/api/generate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: ui("prompt").value, title }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not generate the Word document.");
    const bytes = Uint8Array.from(atob(data.docx), (character) => character.charCodeAt(0));
    generatedFile = new File([bytes], data.filename, {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    generatedPassage = { text: data.text, model: data.model, tokens: data.tokens, marked: true };
    if (generatedUrl) URL.revokeObjectURL(generatedUrl);
    generatedUrl = URL.createObjectURL(generatedFile);
    ui("live-download").href = generatedUrl;
    ui("live-download").download = data.filename;
    ui("live-title-preview").textContent = title || "Watermarked model response";
    ui("live-filename").textContent = data.filename;
    renderGenerationMetrics(data);
    ui("live-text").textContent = data.text;
    ui("live-output").hidden = false;
    setGenerationStatus("Word document ready.", "ready");
  } catch (error) {
    setGenerationStatus(error instanceof SyntaxError ? "The server could not finish generation." : error.message, "error");
  } finally {
    generating = false;
    updateSpotifyControls();
    ui("generate-button").disabled = false;
    ui("live-scan").disabled = !generatedFile;
    ui("live-pipeline").disabled = !generatedPassage;
    ui("generation-progress").hidden = true;
    ui("generator-preview").setAttribute("aria-busy", "false");
  }
});

ui("live-scan").addEventListener("click", () => {
  openDetection();
  scan(null, generatedFile);
});

loadGenerationExample();
loadSpotifyExample();
loadBenchmark();
const acceptPipelineSource = mountPipeline((file) => scan(null, file), (data, file) => {
  showResult(data, file);
  openDetection();
});
ui("live-pipeline").addEventListener("click", () => {
  if (!generatedPassage) return;
  navigateTo("#pipeline");
  acceptPipelineSource(generatedPassage);
});
