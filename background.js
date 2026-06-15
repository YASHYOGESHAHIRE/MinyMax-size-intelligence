// ============================================================
// background.js — Smart Size Assistant v2
// ============================================================

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id });
});

// ============================================================
// MESSAGE ROUTER
// ============================================================

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {

  if (request.type === "START_LEARN_FLOW") {
    handleLearnFlow(request.payload);
    return true;
  }

  if (request.type === "SIZE_CHART_EXTRACTED") {
    handleChartExtracted(request.payload, sender.tab?.id);
    return true;
  }

  if (request.type === "EXTRACTION_FAILED") {
    const reason = request.payload?.reason || "Could not extract size chart";
    chrome.storage.local.set({ extractionResult: { status: "failed", reason } });
    chrome.runtime.sendMessage({ type: "EXTRACTION_FAILED", payload: { reason } }).catch(() => {});
    return true;
  }

  if (request.type === "GET_RECOMMENDATION") {
    handleGetRecommendation(request.payload, sendResponse);
    return true;
  }
});

// ============================================================
// LEARN FLOW
// ============================================================

async function handleLearnFlow(data) {
  bgLog("info", "handleLearnFlow started for:", data.brand, data.productName);
  await chrome.storage.local.set({ pendingExtraction: data });

  chrome.tabs.create({ url: data.searchUrl, active: false }, (tab) => {
    bgLog("info", "Created background tab ID:", tab.id);

    setTimeout(() => {
      chrome.tabs.sendMessage(tab.id, {
        type: "OPEN_FIRST_PRODUCT",
        payload: data
      }).catch((err) => {
        bgLog("warn", "First attempt failed:", err.message, "— retrying in 2s");
        setTimeout(() => {
          chrome.tabs.sendMessage(tab.id, {
            type: "OPEN_FIRST_PRODUCT",
            payload: data
          }).catch((err2) => bgLog("error", "Retry also failed:", err2.message));
        }, 2000);
      });
    }, 4500);
  });
}

// ============================================================
// CHART EXTRACTED — save profile with measurements
// ============================================================

async function handleChartExtracted({ chart, sizeKey, productMeta }, sourceTabId) {
  if (sourceTabId) chrome.tabs.remove(sourceTabId).catch(() => {});

  // *** KEY FIX: resolve sizeKey — default to first column if not passed ***
  const resolvedSizeKey = sizeKey || (chart.length > 0 ? Object.keys(chart[0])[0] : "Size");
  bgLog("info", "handleChartExtracted sizeKey:", resolvedSizeKey, "mySize:", productMeta.size);

  // *** Extract measurements from the row matching the user's chosen size ***
  const measurements = extractMeasurements(chart, resolvedSizeKey, productMeta.size);
  bgLog("info", "Extracted measurements:", JSON.stringify(measurements));

  const stored = await chrome.storage.local.get("profiles");
  const profiles = stored.profiles || [];

  const profile = {
    id: Date.now().toString(),
    productName: productMeta.productName,
    brand: productMeta.brand,
    gender: productMeta.gender,
    category: productMeta.category || "Clothing",
    mySize: productMeta.size,
    sizeKey: resolvedSizeKey,      // which column is the size identifier
    measurements,                   // key measurements for recommendation matching
    sizeChart: chart,               // full chart — all rows, never filtered
    source: productMeta.source || "myntra",
    addedAt: new Date().toISOString()
  };

  profiles.push(profile);

  await chrome.storage.local.set({
    profiles,
    extractionResult: { status: "success", profile }
  });

  chrome.runtime.sendMessage({ type: "EXTRACTION_SUCCESS", payload: profile }).catch(() => {});
}

// ============================================================
// MEASUREMENTS EXTRACTION
// Columns we care about for matching, in priority order
// ============================================================

const MEASUREMENT_COLUMNS = [
  { key: "bust",     aliases: ["bust (in)", "bust", "chest (in)", "chest"] },
  { key: "waist",    aliases: ["waist (in)", "waist", "to fit waist (in)", "to fit waist"] },
  { key: "hips",     aliases: ["hips (in)", "hip (in)", "hips", "hip", "to fit hip (in)", "to fit hip"] },
  { key: "shoulder", aliases: ["across shoulder (in)", "across shoulder", "shoulder (in)", "shoulder"] },
  { key: "length",   aliases: ["front length (in)", "length (in)", "length", "front length"] },
  { key: "toFitBust",  aliases: ["to fit bust (in)", "to fit bust"] },
  { key: "toFitWaist", aliases: ["to fit waist (in)", "to fit waist"] },
  { key: "toFitHip",   aliases: ["to fit hip (in)", "to fit hip"] }
];

function extractMeasurements(chart, sizeKey, mySize) {
  // Find the row that matches mySize
  const row = chart.find(r => {
    const val = (r[sizeKey] || "").trim().toUpperCase();
    const target = (mySize || "").trim().toUpperCase();
    return val === target;
  });

  if (!row) {
    bgLog("warn", "Could not find row for size:", mySize, "in sizeKey column:", sizeKey);
    bgLog("warn", "Available sizes:", chart.map(r => r[sizeKey]).join(", "));
    return {};
  }

  bgLog("info", "Found measurement row for", mySize, ":", JSON.stringify(row));

  // Build measurements object using known column aliases
  const measurements = {};
  const rowKeys = Object.keys(row).map(k => k.toLowerCase());

  for (const colDef of MEASUREMENT_COLUMNS) {
    for (const alias of colDef.aliases) {
      const matchedKey = Object.keys(row).find(k => k.toLowerCase() === alias);
      if (matchedKey && row[matchedKey]) {
        const val = parseFloat(row[matchedKey]);
        if (!isNaN(val)) {
          measurements[colDef.key] = val;
          break;
        }
      }
    }
  }

  return measurements;
}

// ============================================================
// RECOMMENDATION — match by brand/category
// ============================================================

async function handleGetRecommendation({ url, title, brand, category }, sendResponse) {
  const stored = await chrome.storage.local.get("profiles");
  const profiles = stored.profiles || [];

  if (profiles.length === 0) {
    sendResponse({ type: "NO_PROFILES" });
    return;
  }

  const pageLower = (url + " " + title + " " + brand + " " + category).toLowerCase();

  // Match profiles: prefer exact brand+category match, then brand, then keyword
  const matches = profiles.filter(p => {
    const pBrand = p.brand.toLowerCase();
    const pCat = p.category.toLowerCase();
    const pageCategory = (category || "").toLowerCase();
    // Exact brand match is strongest signal
    if (pageLower.includes(pBrand)) return true;
    return false;
  });

  if (matches.length === 0) {
    sendResponse({ type: "NO_MATCH" });
  } else {
    sendResponse({ type: "MATCHES", payload: matches });
  }
}

// ============================================================
// HELPERS
// ============================================================

function bgLog(level, ...args) {
  const entry = { time: new Date().toISOString(), level, msg: ["[BG]", ...args].join(" ") };
  console[level]?.("[SmartFit BG]", ...args);
  chrome.storage.local.get("debugLog", (res) => {
    const log = res.debugLog || [];
    log.push(entry);
    if (log.length > 200) log.splice(0, log.length - 200);
    chrome.storage.local.set({ debugLog: log });
  });
}