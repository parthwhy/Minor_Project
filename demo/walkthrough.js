const ui = (id) => document.getElementById(id);
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

function addChip(container, text, detail, green = false) {
  const chip = document.createElement("span");
  chip.className = green ? "token-chip is-green" : "token-chip";
  const label = document.createElement("strong");
  label.textContent = text.trim();
  const caption = document.createElement("small");
  caption.textContent = detail;
  chip.append(label, caption);
  container.append(chip);
}

function addProbability(container, label, probability) {
  const cell = document.createElement("span");
  cell.className = "probability-cell";
  const track = document.createElement("span");
  track.className = "probability-track";
  track.setAttribute("aria-hidden", "true");
  const bar = document.createElement("i");
  bar.style.setProperty("--weight", probability * 100 + "%");
  track.append(bar);
  const value = document.createElement("strong");
  value.textContent = percent.format(probability);
  const caption = document.createElement("span");
  caption.className = "visually-hidden";
  caption.textContent = label + " ";
  cell.append(caption, track, value);
  container.append(cell);
}

export function renderWalkthrough(example) {
  const tokenTrack = ui("walkthrough-tokens");
  for (const token of example.context) addChip(tokenTrack, token.text, "ID " + token.id);
  ui("walkthrough-hash-input").textContent = "CHANGE_THIS_KEY | " + example.context.map(({ id }) => id).join(", ");
  const seedHex = "0x" + example.digest.slice(0, 16);
  ui("walkthrough-seed").textContent = seedHex;
  ui("walkthrough-seed").title = "First eight bytes of SHA-256: " + example.digest;
  for (const item of example.candidates) {
    addChip(ui("walkthrough-candidates"), item.text, item.green ? "Green" : "Ordinary", item.green);
  }

  const weights = example.candidates.map((item) => Math.exp(item.green ? example.bonus : 0));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const rows = example.candidates.map((item, index) => {
    const row = document.createElement("div");
    row.className = item.green ? "probability-row is-green" : "probability-row";
    const label = document.createElement("strong");
    label.textContent = item.text.trim();
    row.append(label);
    addProbability(row, "Before bias", 1 / weights.length);
    addProbability(row, "After bias", weights[index] / total);
    ui("walkthrough-probabilities").append(row);
    return row;
  });
  ui("walkthrough-draw").addEventListener("click", () => {
    let pick = Math.random() * total;
    const match = weights.findIndex((weight) => (pick -= weight) < 0);
    const index = match < 0 ? weights.length - 1 : match;
    const item = example.candidates[index];
    for (const [number, row] of rows.entries()) row.classList.toggle("is-sampled", number === index);
    ui("walkthrough-sampled").textContent = "Sampled “" + item.text.trim() + "” · " + (item.green ? "green" : "ordinary");
  });

  const steps = Array.from(document.querySelectorAll("[data-walkthrough-step]"));
  const panels = Array.from(document.querySelectorAll("[data-walkthrough-panel]"));
  const back = ui("walkthrough-back");
  const next = ui("walkthrough-next");
  const play = ui("walkthrough-play");
  let step = 0;
  let timer = null;

  function showStep(index) {
    step = index;
    for (const [number, button] of steps.entries()) {
      if (number === step) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      panels[number].hidden = number !== step;
    }
    back.disabled = step === 0;
    next.textContent = step === steps.length - 1 ? "Start over" : "Next step →";
  }

  function pause() {
    window.clearInterval(timer);
    timer = null;
    play.textContent = "Play steps";
  }

  function jump(index) {
    pause();
    showStep(index);
  }

  for (const [index, button] of steps.entries()) button.addEventListener("click", () => jump(index));
  back.addEventListener("click", () => jump(step - 1));
  next.addEventListener("click", () => jump((step + 1) % steps.length));
  play.addEventListener("click", () => {
    if (timer !== null) {
      pause();
      return;
    }
    if (step === steps.length - 1) showStep(0);
    play.textContent = "Pause steps";
    timer = window.setInterval(() => {
      if (ui("embedding").hidden) {
        pause();
        return;
      }
      showStep(step + 1);
      if (step === steps.length - 1) pause();
    }, 4500);
  });
  ui("walkthrough-status").hidden = true;
  ui("walkthrough-stage").hidden = false;
}
