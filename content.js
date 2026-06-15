// ============================================================
// content.js — Smart Size Assistant v2
// ============================================================

const LOG_PREFIX = "[SmartFit]";

function log(level, ...args) {
  const entry = { time: new Date().toISOString(), level, msg: args.join(" ") };
  console[level]?.(...[LOG_PREFIX, ...args]) ?? console.log(LOG_PREFIX, ...args);
  chrome.storage.local.get("debugLog", (res) => {
    const log = res.debugLog || [];
    log.push(entry);
    if (log.length > 200) log.splice(0, log.length - 200);
    chrome.storage.local.set({ debugLog: log });
  });
}

// ============================================================
// MESSAGE LISTENER
// ============================================================

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {

  // ---- OPEN FIRST PRODUCT (search results page) ----
  if (request.type === "OPEN_FIRST_PRODUCT") {
    log("info", "OPEN_FIRST_PRODUCT received, URL:", window.location.href);
    const firstProduct = document.querySelector('a[href*="/buy"]');
    log("info", "First product:", firstProduct ? firstProduct.href : "NULL");

    if (!firstProduct) {
      const alt1 = document.querySelector('a[href*="myntra.com"]');
      const alt2 = document.querySelector('.product-base a');
      const fallback = alt1 || alt2;
      if (fallback) {
        log("info", "Fallback selector, navigating to:", fallback.href);
        window.location.href = fallback.href;
        return;
      }
      log("error", "No product link found on page");
      chrome.runtime.sendMessage({
        type: "EXTRACTION_FAILED",
        payload: { reason: "No products found in search results. The page may not have loaded yet." }
      });
      return;
    }
    log("info", "Navigating to product:", firstProduct.href);
    window.location.href = firstProduct.href;
    return;
  }

  // ---- ANALYSE CURRENT PAGE (recommend + modal auto-detect) ----
  if (request.type === "ANALYSE_CURRENT_PAGE") {
    const result = analysePageForRecommendation();
    sendResponse(result);
    return true;
  }

  // ---- EXTRACT CHART FOR PAGE (on-demand for recommend flow) ----
  if (request.type === "EXTRACT_CHART_FOR_PAGE") {
    extractChartOnDemand().then(result => sendResponse(result)).catch(err => {
      sendResponse({ success: false, reason: err.message });
    });
    return true; // keep channel open for async
  }
});

// ============================================================
// AUTO-DETECT: product page on load (learn flow)
// ============================================================

log("info", "Content script loaded on:", window.location.href);

window.addEventListener("load", async () => {

  log(
    "info",
    "Window load fired on:",
    window.location.href
  );

  const source = detectSource();

  log("info", "Detected source:", source);

  if (source !== "myntra") return;

  // ============================================
  // ONLY RUN IF LEARN FLOW ACTIVE
  // ============================================

  const stored =
    await chrome.storage.local.get(
      "pendingExtraction"
    );

  const pending =
    stored.pendingExtraction;

  if (!pending) {

    log(
      "info",
      "No pending extraction found — skipping auto extraction"
    );

    return;
  }

  log(
    "info",
    "Pending extraction detected — starting extraction"
  );

  setTimeout(() => {

    tryExtractMyntra();

  }, 3000);
});


// ============================================================
// MYNTRA EXTRACTION — Learn flow (saves to profile)
// ============================================================

async function tryExtractMyntra() {
  log("info", "tryExtractMyntra() called, URL:", window.location.href);

  const btn = findSizeChartButton();
  if (!btn) {
    log("warn", "No size chart button found — not a product page or selectors changed");
    return;
  }

  log("info", "On product page, retrieving pending extraction meta...");
  const stored = await chrome.storage.local.get("pendingExtraction");
  const meta = stored.pendingExtraction || null;
  log("info", "Pending meta:", meta ? JSON.stringify(meta) : "NULL");

  const parsed = await clickAndParseChart(btn);
  if (!parsed) return;

  const { chart, sizeKey } = parsed;

  // Page metadata
  const pageProductName =
    document.querySelector(".pdp-title")?.innerText?.trim() ||
    document.querySelector("h1")?.innerText?.trim() ||
    document.title || "";
  const pageBrand =
    document.querySelector(".pdp-name")?.innerText?.trim() ||
    document.querySelector('[class*="pdp-name"]')?.innerText?.trim() || "";

  const productMeta = meta ? {
    productName: meta.productName || pageProductName,
    brand: meta.brand || pageBrand,
    gender: meta.gender || "Unisex",
    category: meta.category || inferCategory(pageProductName),
    size: meta.size || "",
    source: "myntra"
  } : {
    productName: pageProductName,
    brand: pageBrand,
    gender: "Unisex",
    category: inferCategory(pageProductName),
    size: "",
    source: "myntra"
  };

  log("info", "Sending SIZE_CHART_EXTRACTED, sizeKey:", sizeKey, "rows:", chart.length);

try {

  chrome.runtime.sendMessage({

    type: "SIZE_CHART_EXTRACTED",

    payload: {
      chart,
      sizeKey,
      productMeta
    }
  });

  log(
    "info",
    "SIZE_CHART_EXTRACTED message sent"
  );

} catch (err) {

  log(
    "error",
    "Failed to send extracted chart:",
    err.message
  );

} finally {

  // ==========================================
  // ALWAYS CLEAR PENDING EXTRACTION
  // ==========================================

  chrome.storage.local.remove(
    "pendingExtraction"
  );

  log(
    "info",
    "Cleared pendingExtraction"
  );

  log(
    "info",
    "Extraction complete"
  );
}


// ============================================================
// ON-DEMAND EXTRACTION — Recommend flow (returns chart, no save)
// ============================================================

async function extractChartOnDemand() {
  log("info", "extractChartOnDemand() called");

  const btn = findSizeChartButton();
  if (!btn) {
    return { success: false, reason: "No size chart button found on this page. Make sure you are on a product page on Myntra." };
  }

  const parsed = await clickAndParseChart(btn);
  if (!parsed) {
    return { success: false, reason: "Could not parse size chart table from this page." };
  }

  // Close the modal if possible
  const closeBtn = document.querySelector("[class*='modal'] [class*='close'], [class*='overlay'] [class*='close']");
  if (closeBtn) closeBtn.click();

  return { success: true, chart: parsed.chart, sizeKey: parsed.sizeKey };
}

// ============================================================
// SHARED: find size chart button
// ============================================================

function findSizeChartButton() {
  const selectors = [
    ".size-buttons-show-size-chart",
    "[class*='size-buttons-show-size-chart']",
    "button[class*='sizeChart']",
    "a[class*='sizeChart']",
    "[data-testid='size-chart-link']"
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el) {
      log("info", "Size chart button found:", sel);
      return el;
    }
  }
  return null;
}

// ============================================================
// SHARED: click button, wait, parse table
// Returns { chart, sizeKey } or null on failure
// ============================================================

async function clickAndParseChart(btn) {
  log("info", "Clicking size chart button...");
  btn.click();
  await sleep(2000);

  const tableSelectors = [
    ".sizeChartWeb-tableNew",
    "[class*='sizeChartWeb-table']",
    "[class*='sizeChart'] table",
    ".size-chart table",
    "table[class*='size']"
  ];

  let table = null;
  for (const sel of tableSelectors) {
    table = document.querySelector(sel);
    if (table) {
      log("info", "Size chart table found:", sel);
      break;
    }
  }

  if (!table) {
    log("error", "Size chart table not found after button click");
    chrome.runtime.sendMessage({
      type: "EXTRACTION_FAILED",
      payload: { reason: "Size chart table not found. Myntra may have updated their layout." }
    });
    return null;
  }

  // Parse headers
  let headers = [...table.querySelectorAll("thead th")]
    .map(th => th.innerText.trim())
    .filter(Boolean);

  if (headers.length === 0) {
    headers = [...table.querySelectorAll("tr:first-child td, tr:first-child th")]
      .map(c => c.innerText.trim()).filter(Boolean);
    log("warn", "Fell back to first-row headers:", headers.join(", "));
  }

  log("info", "Table headers:", headers.join(", ") || "NONE");

  if (headers.length === 0) {
    log("error", "Could not find any headers");
    chrome.runtime.sendMessage({
      type: "EXTRACTION_FAILED",
      payload: { reason: "Size chart found but headers could not be read." }
    });
    return null;
  }

  // *** KEY FIX: find the column explicitly named "Size" or "Brand Size" ***
  const SIZE_COLUMN_NAMES = ["size", "brand size", "size (brand)", "uk size", "us size", "eu size"];
  let sizeKey = headers.find(h => SIZE_COLUMN_NAMES.includes(h.toLowerCase()));
  if (!sizeKey) {
    // Fallback: use first column but log warning
    sizeKey = headers[0];
    log("warn", "No explicit 'Size' column found, falling back to first column:", sizeKey);
  } else {
    log("info", "sizeKey resolved to column:", sizeKey);
  }

  // Parse all rows — never filter
  const rows = [...table.querySelectorAll("tbody tr")];
  log("info", "Table rows found:", rows.length);

  const chart = rows.map(row => {
    const cells = [...row.querySelectorAll("td")];
    const values = cells.map(c => c.innerText.trim());
    const obj = {};
    headers.forEach((h, i) => { obj[h] = values[i] ?? ""; });
    return obj;
  }).filter(row => Object.values(row).some(v => v));

  log("info", "Parsed rows:", chart.length, "| Sample:", JSON.stringify(chart[0] || {}));

  if (chart.length === 0) {
    log("error", "Chart has 0 valid rows");
    chrome.runtime.sendMessage({
      type: "EXTRACTION_FAILED",
      payload: { reason: "Size chart found but could not parse any rows." }
    });
    return null;
  }

  return { chart, sizeKey };
}

// ============================================================
// PAGE ANALYSIS
// ============================================================

function analysePageForRecommendation() {
  const source = detectSource();
  return {
    url: window.location.href,
    title: document.title,
    source,
    brand: document.querySelector(".pdp-name")?.innerText?.trim() ||
           document.querySelector('[data-testid="product-brand"]')?.innerText?.trim() || "",
    productName: document.querySelector(".pdp-title")?.innerText?.trim() ||
                 document.querySelector("h1")?.innerText?.trim() || document.title,
    isProductPage: !!findSizeChartButton()
  };
}

// ============================================================
// HELPERS
// ============================================================

function detectSource() {
  const host = window.location.hostname;
  if (host.includes("myntra")) return "myntra";
  if (host.includes("amazon")) return "amazon";
  if (host.includes("flipkart")) return "flipkart";
  if (host.includes("ajio")) return "ajio";
  return "unknown";
}

function inferCategory(name) {
  const n = (name || "").toLowerCase();
  if (n.includes("shirt") || n.includes("tee") || n.includes("top")) return "Top";
  if (n.includes("trouser") || n.includes("jeans") || n.includes("pant")) return "Bottom";
  if (n.includes("dress") || n.includes("kurta") || n.includes("saree")) return "Dress";
  if (n.includes("jacket") || n.includes("coat") || n.includes("blazer")) return "Outerwear";
  if (n.includes("shoe") || n.includes("sneaker") || n.includes("sandal")) return "Footwear";
  return "Clothing";
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}