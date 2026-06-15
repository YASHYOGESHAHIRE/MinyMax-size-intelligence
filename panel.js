// ============================================================
// panel.js — Smart Size Assistant v2
// ============================================================

// ---- STATE ----
let currentTab = "recommend";
let selectedGender = "Men";
let selectedSize = "";
let profiles = [];
let progressTimer = null;

// Pending chart data from extraction (used in chart preview step)
let pendingChartData = null; // { chart, sizeKey }

// ============================================================
// BOOT
// ============================================================

document.addEventListener("DOMContentLoaded", async () => {
  await loadProfiles();
  renderProfileView();
  initTabs();
  initModal();
  initRecommendView();
  initDebugTab();
  listenToBackground();
  checkPendingNotification();
});

// ============================================================
// DATA
// ============================================================

async function loadProfiles() {
  const stored = await chrome.storage.local.get("profiles");
  profiles = stored.profiles || [];
}

async function saveProfiles() {
  await chrome.storage.local.set({ profiles });
}

// ============================================================
// TABS
// ============================================================

function initTabs() {
  document.getElementById("tabRecommend").addEventListener("click", () => switchTab("recommend"));
  document.getElementById("tabProfile").addEventListener("click", () => switchTab("profile"));
  document.getElementById("tabDebug").addEventListener("click", () => switchTab("debug"));
}

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll(".nav-tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));

  if (tab === "recommend") {
    document.getElementById("tabRecommend").classList.add("active");
    document.getElementById("viewRecommend").classList.add("active");
  } else if (tab === "profile") {
    document.getElementById("tabProfile").classList.add("active");
    document.getElementById("viewProfile").classList.add("active");
    renderProfileView();
  } else if (tab === "debug") {
    document.getElementById("tabDebug").classList.add("active");
    document.getElementById("viewDebug").classList.add("active");
    document.getElementById("debugBadge").classList.remove("visible");
    renderDebugLog();
  }
}

// ============================================================
// PROFILE VIEW
// ============================================================

function renderProfileView() {
  const list = document.getElementById("profileList");
  const empty = document.getElementById("profileEmpty");
  const count = document.getElementById("profileCount");

  count.textContent = `${profiles.length} product${profiles.length !== 1 ? "s" : ""} saved`;

  if (profiles.length === 0) {
    list.innerHTML = "";
    empty.style.display = "flex";
    return;
  }

  empty.style.display = "none";
  list.innerHTML = profiles.map(p => buildProfileCard(p)).join("");

  profiles.forEach(p => {
    const card = document.getElementById(`card-${p.id}`);
    if (!card) return;

    card.querySelector(".card-header").addEventListener("click", () => {
      card.classList.toggle("open");
    });

    // "Show full chart" toggle inside card
    const chartToggle = card.querySelector(".chart-toggle-btn");
    if (chartToggle) {
      chartToggle.addEventListener("click", (e) => {
        e.stopPropagation();
        const inner = card.querySelector(".chart-inner");
        const isVisible = inner.classList.toggle("visible");
        chartToggle.innerHTML = isVisible
          ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 12 9 6 15"/></svg> Hide full chart`
          : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg> Show full chart`;
      });
    }

    card.querySelector(".btn-delete").addEventListener("click", (e) => {
      e.stopPropagation();
      deleteProfile(p.id);
    });
  });
}

function buildProfileCard(p) {
  const emoji = categoryEmoji(p.category);
  const measHtml = buildMeasurementPills(p.measurements);
  const tableHtml = buildChartTable(p.sizeChart, p.sizeKey, p.mySize);

  return `
    <div class="profile-card" id="card-${p.id}">
      <div class="card-header">
        <div class="card-icon">${emoji}</div>
        <div class="card-info">
          <div class="card-brand">${escHtml(p.brand)}</div>
          <div class="card-name">${escHtml(p.productName)}</div>
          <div class="card-meta">
            <span class="tag tag-gender">${escHtml(p.gender)}</span>
            <span class="tag tag-size">My size: ${escHtml(p.mySize)}</span>
          </div>
        </div>
        <div class="card-toggle">
          <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </div>
      </div>

      ${measHtml}

      <div class="chart-wrapper">
        <button class="chart-toggle-btn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
          Show full chart
        </button>
        <div class="chart-inner">
          ${tableHtml}
        </div>
        <div class="card-actions">
          <button class="btn-delete">Delete</button>
        </div>
      </div>
    </div>
  `;
}

// ---- Measurement pills (3-4 key ones, always visible) ----
const DISPLAY_MEASUREMENTS = [
  { key: "bust",     label: "Bust" },
  { key: "waist",    label: "Waist" },
  { key: "hips",     label: "Hips" },
  { key: "shoulder", label: "Shoulder" },
  { key: "length",   label: "Length" }
];

function buildMeasurementPills(measurements) {
  if (!measurements || Object.keys(measurements).length === 0) {
    return `<div class="no-meas-note">No measurements saved — re-add this product to capture them.</div>`;
  }

  const pills = DISPLAY_MEASUREMENTS
    .filter(m => measurements[m.key] !== undefined)
    .map(m => `
      <div class="meas-pill">
        <span class="meas-pill-label">${m.label}</span>
        <span class="meas-pill-val">${measurements[m.key]}"</span>
      </div>
    `).join("");

  return `<div class="card-measurements">${pills}</div>`;
}

// ---- Size chart table (full chart, highlights mySize row using sizeKey) ----
function buildChartTable(chart, sizeKey, mySize) {
  if (!chart || chart.length === 0) {
    return `<p style="font-size:12px; color:var(--text3); padding:8px 0;">No size chart data available.</p>`;
  }

  const headers = Object.keys(chart[0]);
  const resolvedSizeKey = sizeKey || headers[0];

  const headerRow = headers.map(h => `<th>${escHtml(h)}</th>`).join("");

  const bodyRows = chart.map(row => {
    const sizeVal = (row[resolvedSizeKey] || "").trim().toUpperCase();
    const targetSize = (mySize || "").trim().toUpperCase();
    const isHighlighted = sizeVal === targetSize;
    const rowClass = isHighlighted ? ' class="highlighted-row"' : "";
    const cells = headers.map(h => `<td>${escHtml(row[h] || "")}</td>`).join("");
    return `<tr${rowClass}>${cells}</tr>`;
  }).join("");

  return `
    <div class="chart-scroll">
      <table class="size-table">
        <thead><tr>${headerRow}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
  `;
}

function deleteProfile(id) {
  profiles = profiles.filter(p => p.id !== id);
  saveProfiles();
  renderProfileView();
  showToast("Product removed");
}

// ============================================================
// ADD PRODUCT MODAL — 4 steps
// ============================================================

let modalStep = 0;
let formData = {};

function initModal() {
  const overlay = document.getElementById("modalOverlay");

  document.getElementById("btnAddProduct").addEventListener("click", openModal);
  document.getElementById("btnAddEmpty").addEventListener("click", openModal);
  document.getElementById("btnAddFromRec").addEventListener("click", openModal);

  document.getElementById("btnClose").addEventListener("click", closeModal);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(); });

  // Gender toggle
  document.querySelectorAll(".gender-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".gender-btn").forEach(b => b.classList.remove("selected"));
      btn.classList.add("selected");
      selectedGender = btn.dataset.gender;
    });
  });

  // Size grid
  document.querySelectorAll(".size-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".size-btn").forEach(b => b.classList.remove("selected"));
      btn.classList.add("selected");
      selectedSize = btn.dataset.size;
    });
  });

  // Step navigation
  document.getElementById("btnStep0Next").addEventListener("click", () => goToStep(1));
  document.getElementById("btnStep1Back").addEventListener("click", () => goToStep(0));
  document.getElementById("btnStep1Next").addEventListener("click", fetchChartForPreview);
  document.getElementById("btnStep2Back").addEventListener("click", () => goToStep(1));
  document.getElementById("btnStep2Confirm").addEventListener("click", confirmAndSave);
  document.getElementById("btnSuccessDone").addEventListener("click", () => {
    closeModal();
    switchTab("profile");
  });
  document.getElementById("btnRetry").addEventListener("click", () => goToStep(0));
}

async function openModal() {
  resetModal();
  document.getElementById("modalOverlay").classList.add("open");

  // *** Auto-detect current page brand/product ***
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) {
      const result = await chrome.tabs.sendMessage(tab.id, { type: "ANALYSE_CURRENT_PAGE" });
      if (result && result.isProductPage && (result.brand || result.productName)) {
        if (result.brand) document.getElementById("fieldBrand").value = result.brand;
        if (result.productName) document.getElementById("fieldProduct").value = result.productName;
        document.getElementById("detectNotice").classList.add("visible");
      }
    }
  } catch (e) {
    // Not on a supported page — user fills manually
  }
}

function closeModal() {
  document.getElementById("modalOverlay").classList.remove("open");
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
  pendingChartData = null;
}

function resetModal() {
  goToStep(0);
  selectedGender = "Men";
  selectedSize = "";
  pendingChartData = null;
  formData = {};

  document.getElementById("fieldBrand").value = "";
  document.getElementById("fieldProduct").value = "";
  document.getElementById("fieldCategory").value = "Clothing";
  document.getElementById("detectNotice").classList.remove("visible");
  document.querySelectorAll(".gender-btn").forEach(b => b.classList.remove("selected"));
  document.querySelector(".gender-btn[data-gender='Men']").classList.add("selected");
  document.querySelectorAll(".size-btn").forEach(b => b.classList.remove("selected"));

  document.getElementById("extractionProgress").style.display = "flex";
  document.getElementById("extractionSuccess").style.display = "none";
  document.getElementById("extractionError").style.display = "none";
  resetProgressSteps();
}

function goToStep(n) {
  modalStep = n;
  document.querySelectorAll(".step").forEach((s, i) => s.classList.toggle("active", i === n));
  document.querySelectorAll(".step-dot").forEach((dot, i) => {
    dot.classList.remove("done", "current");
    if (i < n) dot.classList.add("done");
    else if (i === n) dot.classList.add("current");
  });
}

// ---- Step 1 → Step 2: Fetch chart, show preview ----
async function fetchChartForPreview() {
  if (!selectedSize) { showToast("Pick your size first", "error"); return; }

  const brand = document.getElementById("fieldBrand").value.trim();
  const productName = document.getElementById("fieldProduct").value.trim();
  const category = document.getElementById("fieldCategory").value;

  if (!brand || !productName) { showToast("Fill in brand and product", "error"); goToStep(0); return; }

  formData = { brand, productName, gender: selectedGender, category, size: selectedSize, source: "myntra" };

  // Go to step 3 (extraction in progress) and start the background flow
  goToStep(3);
  animateProgressSteps();

  const searchUrl = `https://www.myntra.com/${encodeURIComponent(brand + " " + productName + " " + selectedGender)}`;
  formData.searchUrl = searchUrl;

  chrome.runtime.sendMessage({
    type: "START_LEARN_FLOW",
    payload: formData
  });
}

// ---- Confirm save (called from step 2 — but in current flow step 2 is for chart preview; 
//      saving happens via background after extraction, so this is reserved for future 
//      direct extraction. For now, background handles save automatically.) ----
function confirmAndSave() {
  // If we ever add on-device preview before save, this triggers saving.
  // Currently unused since extraction saves automatically via background.js.
  closeModal();
  switchTab("profile");
}

function animateProgressSteps() {
  const steps = ["ps1", "ps2", "ps3", "ps4"];
  resetProgressSteps();
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }

  let i = 0;
  function activateNext() {
    if (i > 0) {
      const prev = document.getElementById(steps[i - 1]);
      prev.classList.remove("active");
      prev.classList.add("done");
      prev.querySelector("svg").innerHTML = `<circle cx="12" cy="12" r="10"/><path d="M8 12l3 3 5-5"/>`;
    }
    if (i >= steps.length) { progressTimer = null; return; }

    const el = document.getElementById(steps[i]);
    el.classList.add("active");
    i++;

    if (i < steps.length) {
      progressTimer = setTimeout(activateNext, 2800);
    } else {
      progressTimer = null;
    }
  }
  activateNext();
}

function resetProgressSteps() {
  ["ps1","ps2","ps3","ps4"].forEach(id => {
    const el = document.getElementById(id);
    el.className = "progress-step";
    el.querySelector("svg").innerHTML = `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`;
  });
}

// ============================================================
// RECOMMEND VIEW
// ============================================================

function initRecommendView() {
  document.getElementById("btnAnalyse").addEventListener("click", runRecommendation);
  updateCurrentPageDisplay();
}

async function updateCurrentPageDisplay() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;

    const titleEl = document.getElementById("recPageTitle");
    const subEl = document.getElementById("recPageSub");
    const iconEl = document.getElementById("recHeroIcon");

    // Try to get page info from content script
    try {
      const info = await chrome.tabs.sendMessage(tab.id, { type: "ANALYSE_CURRENT_PAGE" });
      if (info && info.isProductPage) {
        titleEl.textContent = info.productName?.substring(0, 55) || tab.title?.substring(0, 55) || "Product detected";
        subEl.textContent = info.brand ? `by ${info.brand}` : 'Tap "Check My Fit" below';
        iconEl.textContent = "🛍️";
      } else {
        titleEl.textContent = tab.title?.substring(0, 55) || "Not a product page";
        subEl.textContent = "Open a product on Myntra, then tap Check My Fit";
        iconEl.textContent = "👕";
      }
    } catch (e) {
      titleEl.textContent = tab.title?.substring(0, 55) || "Open a product on Myntra…";
      subEl.textContent = "Open a product on Myntra, then tap Check My Fit";
    }
  } catch (e) {}
}

async function runRecommendation() {
  const btn = document.getElementById("btnAnalyse");
  btn.textContent = "Checking…";
  btn.disabled = true;

  document.getElementById("recIntro").style.display = "none";
  document.getElementById("recResult").style.display = "none";
  document.getElementById("noMatch").style.display = "none";

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("No active tab");

    // Get page analysis
    let pageInfo = { url: tab.url, title: tab.title, brand: "", productName: tab.title, isProductPage: false };
    try {
      const result = await chrome.tabs.sendMessage(tab.id, { type: "ANALYSE_CURRENT_PAGE" });
      if (result) pageInfo = { ...pageInfo, ...result };
    } catch (e) {}

    // Get profile matches from background
    const resp = await chrome.runtime.sendMessage({
      type: "GET_RECOMMENDATION",
      payload: pageInfo
    });

    if (!resp || resp.type === "NO_PROFILES") {
      showNoMatch("You haven't added any products yet",
        "Add a product you already own and know your size in — then come back for a recommendation.");
      return;
    }

    if (resp.type === "NO_MATCH") {
      showNoMatch("No size data for this brand",
        `Add a product from this brand to your profile first, then we can recommend your size here.`);
      return;
    }

    if (resp.type === "MATCHES" && resp.payload?.length > 0) {
      const matchingProfiles = resp.payload;

      // Try to extract current page's chart for measurement matching
      let currentChart = null;
      let currentSizeKey = null;

      if (pageInfo.isProductPage) {
        try {
          const chartResult = await chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_CHART_FOR_PAGE" });
          if (chartResult?.success) {
            currentChart = chartResult.chart;
            currentSizeKey = chartResult.sizeKey;
          }
        } catch (e) {}
      }

      renderRecommendationResult(matchingProfiles, currentChart, currentSizeKey, pageInfo);
    }

  } catch (e) {
    showToast("Couldn't analyse page", "error");
    document.getElementById("recIntro").style.display = "block";
  } finally {
    btn.textContent = "Check My Fit";
    btn.disabled = false;
  }
}

function showNoMatch(title, desc) {
  document.getElementById("noMatchTitle").textContent = title;
  document.getElementById("noMatchDesc").textContent = desc;
  document.getElementById("noMatch").style.display = "flex";
}

// ============================================================
// RECOMMENDATION RESULT — measurement-based matching
// ============================================================

// Measurement columns to compare, in priority order
const MATCH_COLUMNS = [
  { key: "bust",     label: "Bust" },
  { key: "waist",    label: "Waist" },
  { key: "hips",     label: "Hips" },
  { key: "shoulder", label: "Shoulder" },
];

const MEASUREMENT_ALIASES = {
  bust:     ["bust (in)", "bust", "chest (in)", "chest", "to fit bust (in)", "to fit bust"],
  waist:    ["waist (in)", "waist", "to fit waist (in)", "to fit waist"],
  hips:     ["hips (in)", "hip (in)", "hips", "hip", "to fit hip (in)", "to fit hip"],
  shoulder: ["across shoulder (in)", "across shoulder", "shoulder (in)", "shoulder"],
};

// Given a chart row object and a measurement key, return the numeric value
function getChartMeasurement(row, measKey) {
  const aliases = MEASUREMENT_ALIASES[measKey] || [];
  for (const alias of aliases) {
    const match = Object.keys(row).find(k => k.toLowerCase() === alias);
    if (match) {
      const val = parseFloat(row[match]);
      if (!isNaN(val)) return val;
    }
  }
  return null;
}

// Find best-fit row in currentChart given profile measurements
function findBestFitSize(currentChart, sizeKey, profileMeasurements) {
  if (!currentChart || currentChart.length === 0 || !profileMeasurements) return null;

  let bestRow = null;
  let bestScore = Infinity;
  let bestBreakdown = [];

  for (const row of currentChart) {
    const sizeLabel = row[sizeKey] || "";
    if (!sizeLabel) continue;

    let totalDev = 0;
    let matchedCount = 0;
    const breakdown = [];

    for (const col of MATCH_COLUMNS) {
      const myVal = profileMeasurements[col.key];
      const rowVal = getChartMeasurement(row, col.key);

      if (myVal === undefined || rowVal === null) continue;

      const dev = Math.abs(myVal - rowVal);
      totalDev += dev;
      matchedCount++;
      breakdown.push({ label: col.label, myVal, rowVal, dev });
    }

    if (matchedCount === 0) continue;

    const avgDev = totalDev / matchedCount;

    if (avgDev < bestScore) {
      bestScore = avgDev;
      bestRow = row;
      bestBreakdown = breakdown;
    }
  }

  if (!bestRow) return null;

  // Confidence: avgDev < 1 → High, < 3 → Medium, else Low
  const confidence = bestScore < 1 ? "high" : bestScore < 3 ? "medium" : "low";
  const confidenceLabel = confidence === "high" ? "Great fit" : confidence === "medium" ? "Good fit" : "Approximate";

  return {
    size: bestRow[sizeKey],
    avgDev: bestScore,
    confidence,
    confidenceLabel,
    breakdown: bestBreakdown
  };
}

function renderRecommendationResult(matchingProfiles, currentChart, currentSizeKey, pageInfo) {
  const resultDiv = document.getElementById("recResult");

  // Use the first matching profile's measurements for comparison
  const refProfile = matchingProfiles[0];
  const refMeasurements = refProfile.measurements || {};

  // Attempt measurement-based match on current chart
  let fitResult = null;
  if (currentChart && currentSizeKey) {
    fitResult = findBestFitSize(currentChart, currentSizeKey, refMeasurements);
  }

  // Determine displayed size and whether it differs from saved size
  const displaySize = fitResult ? fitResult.size : refProfile.mySize;
  const sizeDiffers = fitResult && displaySize !== refProfile.mySize;

  // Breakdown HTML
  let breakdownHtml = "";
  if (fitResult && fitResult.breakdown.length > 0) {
    const rows = fitResult.breakdown.map(b => {
      const ok = b.dev <= 2;
      return `
        <div class="meas-row">
          <span class="meas-row-label">${escHtml(b.label)}</span>
          <span class="meas-row-yours">${b.myVal}"</span>
          <span class="meas-row-arrow">→</span>
          <span class="meas-row-range">${b.rowVal}" in ${escHtml(displaySize)}</span>
          <span class="meas-row-check ${ok ? "ok" : "warn"}">${ok ? "✓" : "~"}</span>
        </div>
      `;
    }).join("");

    breakdownHtml = `
      <div class="rec-breakdown">
        <div class="rec-breakdown-title">Why this size</div>
        ${rows}
      </div>
    `;
  } else if (Object.keys(refMeasurements).length > 0) {
    // We have measurements but no current chart — show stored measurements
    const rows = MATCH_COLUMNS
      .filter(c => refMeasurements[c.key] !== undefined)
      .map(c => `
        <div class="meas-row">
          <span class="meas-row-label">${escHtml(c.label)}</span>
          <span class="meas-row-yours">${refMeasurements[c.key]}"</span>
          <span class="meas-row-arrow">→</span>
          <span class="meas-row-range">from your ${escHtml(refProfile.brand)} ${escHtml(refProfile.mySize)}</span>
          <span class="meas-row-check ok">✓</span>
        </div>
      `).join("");

    breakdownHtml = `
      <div class="rec-breakdown">
        <div class="rec-breakdown-title">Based on your measurements</div>
        ${rows}
      </div>
    `;
  }

  // Size-differs note
  const sizeDiffNote = sizeDiffers ? `
    <div class="rec-size-note">
      You wear <strong>${escHtml(refProfile.mySize)}</strong> in ${escHtml(refProfile.brand)} — but this product's measurements fit <strong>${escHtml(displaySize)}</strong> better. Size labels differ by brand.
    </div>
  ` : "";

  // Sub-text for the rec card
  const subText = fitResult
    ? `Matched to your ${escHtml(refProfile.brand)} ${escHtml(refProfile.category)} measurements`
    : `Based on your saved size in ${escHtml(refProfile.brand)} ${escHtml(refProfile.category)}`;

  resultDiv.innerHTML = `
    <div class="section-header">
      <div class="section-title">Your size recommendation</div>
    </div>
    <div class="rec-card">
      <div class="rec-card-top">
        <div class="rec-size-badge">${escHtml(displaySize)}</div>
        <div class="rec-card-info">
          <div class="rec-card-title">${escHtml(pageInfo.productName || pageInfo.title || "This product")}</div>
          <div class="rec-card-sub">${subText}</div>
        </div>
        <div class="rec-confidence ${fitResult ? fitResult.confidence : "medium"}">
          ${fitResult ? fitResult.confidenceLabel : "Profile match"}
        </div>
      </div>
      ${sizeDiffNote}
      ${breakdownHtml}
    </div>
  `;

  resultDiv.style.display = "block";
}

// ============================================================
// BACKGROUND LISTENER (extraction updates)
// ============================================================

function listenToBackground() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.extractionResult) {
      const result = changes.extractionResult.newValue;
      if (!result) return;
      chrome.storage.local.remove("extractionResult");
      if (result.status === "success") {
        handleExtractionSuccess(result.profile);
      } else if (result.status === "failed") {
        handleExtractionFailed(result.reason);
      }
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "EXTRACTION_SUCCESS") handleExtractionSuccess(msg.payload);
    if (msg.type === "EXTRACTION_FAILED")  handleExtractionFailed(msg.payload?.reason);
  });
}

function handleExtractionSuccess(profile) {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }

  ["ps1","ps2","ps3","ps4"].forEach(id => {
    const el = document.getElementById(id);
    el.classList.remove("active");
    el.classList.add("done");
    el.querySelector("svg").innerHTML = `<circle cx="12" cy="12" r="10"/><path d="M8 12l3 3 5-5"/>`;
  });

  setTimeout(async () => {
    document.getElementById("extractionProgress").style.display = "none";

    // Build a friendly summary of saved measurements
    const meas = profile.measurements || {};
    const measKeys = MATCH_COLUMNS.filter(c => meas[c.key] !== undefined);
    const measSummary = measKeys.length > 0
      ? measKeys.map(c => `${c.label}: ${meas[c.key]}"`).join(" · ")
      : "";

    const detail = document.getElementById("extractionSuccessDetail");
    detail.textContent = measSummary
      ? `Your size ${profile.mySize} in ${profile.brand} has been saved — ${measSummary}.`
      : `Size ${profile.mySize} in ${profile.brand} has been saved to your profile.`;

    const successEl = document.getElementById("extractionSuccess");
    successEl.style.display = "flex";

    await loadProfiles();
  }, 700);
}

function handleExtractionFailed(reason) {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
  document.getElementById("extractionProgress").style.display = "none";
  document.getElementById("extractionError").style.display = "flex";
  document.getElementById("errorMsg").textContent = reason || "Could not fetch size chart";
}

async function checkPendingNotification() {
  const stored = await chrome.storage.session.get("pendingNotification");
  if (stored.pendingNotification) {
    chrome.runtime.sendMessage(stored.pendingNotification);
    chrome.storage.session.remove("pendingNotification");
  }
}

// ============================================================
// TOAST
// ============================================================

let toastTimer = null;

function showToast(msg, type = "success") {
  const toast = document.getElementById("toast");
  toast.textContent = type === "success" ? "✓ " + msg : type === "error" ? "✗ " + msg : msg;
  toast.className = `toast ${type} show`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

// ============================================================
// HELPERS
// ============================================================

function escHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function categoryEmoji(cat) {
  const map = {
    "Top": "👕", "Shirt": "👔", "Bottom": "👖", "Trouser": "👖",
    "Dress": "👗", "Kurta": "👘", "Outerwear": "🧥",
    "Footwear": "👟", "Clothing": "👔"
  };
  return map[cat] || "👔";
}

// ============================================================
// DEBUG LOG
// ============================================================

let activeFilter = "all";
let lastLogCount = 0;

async function renderDebugLog() {
  const stored = await chrome.storage.local.get("debugLog");
  const entries = stored.debugLog || [];
  const list = document.getElementById("logList");

  const filtered = activeFilter === "all" ? entries : entries.filter(e => e.level === activeFilter);

  if (filtered.length === 0) {
    list.innerHTML = `<div class="log-empty">${entries.length === 0
      ? "No logs yet. Start an extraction to see debug output."
      : `No ${activeFilter} entries. ${entries.length} total.`
    }</div>`;
    return;
  }

  const show = filtered.slice(-100);
  list.innerHTML = show.map(e => {
    const t = e.time ? e.time.split("T")[1].split(".")[0] : "";
    return `<div class="log-entry ${e.level}">
      <span class="log-time">${t}</span>
      <span class="log-level">${e.level}</span>
      <span class="log-msg">${escHtml(e.msg)}</span>
    </div>`;
  }).join("");

  list.scrollTop = list.scrollHeight;
}

function initDebugTab() {
  document.querySelectorAll(".filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      activeFilter = btn.dataset.filter;
      renderDebugLog();
    });
  });

  document.getElementById("btnClearLog").addEventListener("click", async () => {
    await chrome.storage.local.remove("debugLog");
    lastLogCount = 0;
    document.getElementById("debugBadge").classList.remove("visible");
    renderDebugLog();
  });

  setInterval(async () => {
    const stored = await chrome.storage.local.get("debugLog");
    const entries = stored.debugLog || [];

    if (entries.length > lastLogCount) {
      const newEntries = entries.slice(lastLogCount);
      const hasErrors = newEntries.some(e => e.level === "error" || e.level === "warn");
      if (hasErrors && currentTab !== "debug") {
        const errCount = entries.filter(e => e.level === "error").length;
        const badge = document.getElementById("debugBadge");
        badge.textContent = errCount;
        badge.classList.add("visible");
      }
      lastLogCount = entries.length;
      if (currentTab === "debug") renderDebugLog();
    }
  }, 1500);
}