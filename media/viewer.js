const vscode = acquireVsCodeApi();

const extLog = (message, meta) => {
  vscode.postMessage({ type: "clientLog", message, meta });
};

window.addEventListener("error", (event) => {
  extLog("Webview window error", {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
  });
});

window.addEventListener("unhandledrejection", (event) => {
  extLog("Webview unhandled rejection", { reason: String(event.reason) });
});

const logList = document.getElementById("log-list");
const logCount = document.getElementById("log-count");
const logFilter = document.getElementById("log-filter");
const activeFile = document.getElementById("active-file");

const detailTitle = document.getElementById("detail-title");
const detailMeta = document.getElementById("detail-meta");
const rawJsonEl = document.getElementById("raw-json");
const structuredEl = document.getElementById("structured-view");
const parseErrorsEl = document.getElementById("parse-errors");
const viewToggleBtn = document.getElementById("view-toggle");
const panelTitleEl = document.getElementById("panel-title");
const panelHintEl = document.getElementById("panel-hint");

const refreshBtn = document.getElementById("refresh-btn");
const openTextBtn = document.getElementById("open-text-btn");
const copyRowBtn = document.getElementById("copy-row-btn");
const copyRawBtn = document.getElementById("copy-raw-btn");
const filterChips = Array.from(document.querySelectorAll(".filter-chip"));
const resetFilterBtn = document.getElementById("filter-all-btn");

let logs = [];
let logLineNumbers = [];
let visibleLogs = [];
let visibleLineNumbers = [];
let selectedIndex = -1;
let selectedEntry = null;
let selectedLineNumber = undefined;
let selectedPath = "";
let viewMode = "structured";
let filterQuery = "";
const activeLevels = new Set();

refreshBtn.addEventListener("click", () => {
  extLog("Refresh button clicked");
  vscode.postMessage({ type: "refresh" });
});

openTextBtn.addEventListener("click", () => {
  if (!selectedPath) {
    extLog("Open text clicked without selectedPath");
    return;
  }
  vscode.postMessage({
    type: "openTextFile",
    path: selectedPath,
    line: selectedLineNumber,
  });
});

copyRowBtn.addEventListener("click", async () => {
  if (!selectedEntry) {
    return;
  }
  await copyToClipboard(serializeForCopy(selectedEntry), copyRowBtn);
});

copyRawBtn.addEventListener("click", async () => {
  await copyToClipboard(rawJsonEl.textContent || "", copyRawBtn);
});

viewToggleBtn.addEventListener("click", () => {
  viewMode = viewMode === "structured" ? "raw" : "structured";
  applyViewMode();
});

logFilter.addEventListener("input", (event) => {
  filterQuery = String(event.target.value || "")
    .trim()
    .toLowerCase();
  renderList();
});

filterChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    if (chip.getAttribute("data-reset") === "true") {
      activeLevels.clear();
      updateFilterChipState();
      renderList();
      return;
    }

    const level = chip.getAttribute("data-level");
    if (!level) {
      return;
    }
    if (activeLevels.has(level)) {
      activeLevels.delete(level);
    } else {
      activeLevels.add(level);
    }
    updateFilterChipState();
    renderList();
  });
});

window.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || !message.type) {
    return;
  }

  extLog("Webview received host message", {
    type: message.type,
    path: message.path,
    selectedPath: message.selectedPath,
    fileCount: Array.isArray(message.files) ? message.files.length : undefined,
  });

  if (message.type === "files") {
    if (!selectedPath && message.selectedPath) {
      selectedPath = message.selectedPath;
      activeFile.textContent = message.selectedPath;
    }
    return;
  }

  if (message.type === "fileContent") {
    selectedPath = message.path;
    activeFile.textContent = message.path || "Logs";
    detailTitle.textContent = "Loaded file";
    detailMeta.textContent = new Date(message.mtimeMs).toLocaleString();
    parseText(message.text || "");
    return;
  }

  if (message.type === "fileError") {
    parseErrorsEl.textContent = message.message || "Unknown error";
  }
});

function parseText(text) {
  const lines = String(text).split(/\r?\n/);
  const entries = [];
  const lineNumbers = [];
  const errors = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      continue;
    }

    try {
      entries.push(JSON.parse(trimmed));
      lineNumbers.push(i + 1);
    } catch (error) {
      errors.push(`Line ${i + 1}: ${String(error)}`);
    }
  }

  logs = entries;
  logLineNumbers = lineNumbers;
  parseErrorsEl.textContent = errors.length
    ? errors.slice(0, 5).join(" | ")
    : "";
  selectedEntry = null;
  selectedLineNumber = undefined;
  selectedIndex = -1;
  renderList();

  if (visibleLogs.length > 0) {
    selectLog(0);
  } else {
    detailTitle.textContent = "No log entries found";
    detailMeta.textContent = "No parseable JSON lines in this file.";
    rawJsonEl.textContent = "/* No entries */";
    structuredEl.innerHTML = "No entries.";
    applyViewMode();
  }
}

function renderList() {
  logList.innerHTML = "";
  const source = [];
  const sourceLines = [];

  logs.forEach((entry, index) => {
    const levelInfo = getLevelInfo(entry);
    const matchesLevel =
      activeLevels.size === 0 || activeLevels.has(levelInfo.className);
    if (!matchesLevel) {
      return;
    }
    if (!matchesQuery(entry)) {
      return;
    }
    source.push(entry);
    sourceLines.push(logLineNumbers[index] || 1);
  });

  visibleLogs = source;
  visibleLineNumbers = sourceLines;
  logCount.textContent = `${source.length} ${source.length === 1 ? "entry" : "entries"}`;
  selectedIndex = selectedEntry ? source.indexOf(selectedEntry) : -1;
  updateFilterCounts();

  source.forEach((entry, index) => {
    const li = document.createElement("li");
    li.className = "log-item";
    if (index === selectedIndex) {
      li.classList.add("selected");
    }

    const levelInfo = getLevelInfo(entry);
    const chip = document.createElement("span");
    chip.className = `chip ${levelInfo.className}`;
    chip.textContent = levelInfo.label;

    const content = document.createElement("div");
    content.className = "log-item-content";

    const title = document.createElement("div");
    title.className = "log-item-title";
    title.textContent = getPreview(entry) || "(empty)";

    const meta = document.createElement("div");
    meta.className = "log-item-meta";
    meta.textContent = getSecondaryPreview(entry);

    li.appendChild(chip);
    content.appendChild(title);
    content.appendChild(meta);
    li.appendChild(content);

    li.addEventListener("click", () => selectLog(index));
    logList.appendChild(li);
  });

  if (selectedIndex < 0 && source.length > 0) {
    selectLog(0);
  }
}

function selectLog(index) {
  if (index < 0 || index >= visibleLogs.length) {
    return;
  }

  selectedIndex = index;
  selectedEntry = visibleLogs[index] || null;
  selectedLineNumber = visibleLineNumbers[index];
  renderList();

  const entry = selectedEntry;
  detailTitle.textContent = getPreview(entry) || "Selected log";
  detailMeta.textContent = buildMeta(entry);

  try {
    rawJsonEl.textContent = JSON.stringify(entry, null, 2);
  } catch (error) {
    rawJsonEl.textContent = `Error stringifying JSON: ${String(error)}`;
  }

  structuredEl.innerHTML = "";
  structuredEl.appendChild(renderValue(entry));
  applyViewMode();
}

function applyViewMode() {
  const structuredMode = viewMode === "structured";
  rawJsonEl.style.display = structuredMode ? "none" : "";
  structuredEl.style.display = structuredMode ? "" : "none";
  copyRawBtn.style.display = structuredMode ? "none" : "";
  panelTitleEl.textContent = structuredMode ? "Structured View" : "Raw JSON";
  panelHintEl.textContent = structuredMode
    ? "Nested key/value"
    : "Pretty-printed";
  viewToggleBtn.textContent = structuredMode ? "Show Raw" : "Show Structured";
}

function buildMeta(entry) {
  const parts = [];
  const ts = getTimestamp(entry);
  if (ts) {
    parts.push(`timestamp: ${ts}`);
  }
  parts.push(`type: ${typeof entry}`);
  return parts.join(" • ");
}

function getTimestamp(entry) {
  if (!entry || typeof entry !== "object") {
    return "";
  }
  const ts = entry.timestamp || entry.time || entry.ts;
  return ts ? String(ts) : "";
}

function getPreview(entry) {
  if (entry && typeof entry === "object") {
    if ("title" in entry) return String(entry.title);
    if ("message" in entry) return String(entry.message);
    if ("msg" in entry) return String(entry.msg);
    if ("event" in entry) return String(entry.event);
    if (Array.isArray(entry.payload) && entry.payload.length > 0) {
      const first = entry.payload[0];
      if (typeof first === "string") return first;
      if (typeof first === "number" || typeof first === "boolean")
        return String(first);
      if (first && typeof first === "object") {
        if ("title" in first) return String(first.title);
        if ("message" in first) return String(first.message);
        if ("msg" in first) return String(first.msg);
        if ("event" in first) return String(first.event);
        try {
          return JSON.stringify(first);
        } catch {
          return "[object]";
        }
      }
    }
    return Object.keys(entry).slice(0, 3).join(", ");
  }

  return String(entry || "");
}

function getSecondaryPreview(entry) {
  const ts = getTimestamp(entry);
  const level = getLevelInfo(entry).label;

  if (entry && typeof entry === "object") {
    const details =
      entry.context ??
      entry.error ??
      entry.details ??
      entry.data ??
      entry.payload ??
      entry.meta ??
      null;

    let detailText = "";
    if (typeof details === "string") {
      detailText = details;
    } else if (details && typeof details === "object") {
      try {
        detailText = JSON.stringify(details);
      } catch {
        detailText = "[object]";
      }
    }

    const compact = [
      level,
      detailText || Object.keys(entry).slice(0, 4).join(" · "),
      ts,
    ]
      .filter(Boolean)
      .join("  •  ");
    return compact;
  }

  return [level, ts].filter(Boolean).join("  •  ");
}

function getLevelInfo(entry) {
  let raw = null;
  if (entry && typeof entry === "object") {
    raw =
      entry.level ??
      entry.severity ??
      entry.lvl ??
      entry.priority ??
      entry.log_level ??
      null;
  }

  let label = "INFO";
  let className = "info";

  if (raw != null) {
    const value = String(raw).toLowerCase();
    if (/(trace)/.test(value)) {
      label = "TRACE";
      className = "trace";
    } else if (/(debug|dbg)/.test(value)) {
      label = "DEBUG";
      className = "debug";
    } else if (/(info|information)/.test(value)) {
      label = "INFO";
      className = "info";
    } else if (/(notice)/.test(value)) {
      label = "NOTICE";
      className = "notice";
    } else if (/(warn|warning)/.test(value)) {
      label = "WARN";
      className = "warn";
    } else if (/(error|err)/.test(value)) {
      label = "ERROR";
      className = "error";
    } else if (/(crit|critical)/.test(value)) {
      label = "CRIT";
      className = "critical";
    } else if (/(fatal)/.test(value)) {
      label = "FATAL";
      className = "fatal";
    } else {
      const num = Number(value);
      if (Number.isFinite(num)) {
        if (num <= 5) {
          label = "TRACE";
          className = "trace";
        } else if (num <= 10) {
          label = "DEBUG";
          className = "debug";
        } else if (num <= 20) {
          label = "INFO";
          className = "info";
        } else if (num <= 25) {
          label = "NOTICE";
          className = "notice";
        } else if (num <= 30) {
          label = "WARN";
          className = "warn";
        } else if (num <= 40) {
          label = "ERROR";
          className = "error";
        } else if (num <= 50) {
          label = "CRIT";
          className = "critical";
        } else {
          label = "FATAL";
          className = "fatal";
        }
      } else {
        label = String(raw).toUpperCase().slice(0, 5);
        className = "silent";
      }
    }
  }

  return { label, className };
}

function renderValue(value) {
  if (value === null || value === undefined) {
    const span = document.createElement("span");
    span.className = "faded";
    span.textContent = String(value);
    return span;
  }

  if (typeof value === "string") {
    if (value.includes("\n")) {
      const pre = document.createElement("pre");
      pre.className = "multiline";
      pre.textContent = value;
      return pre;
    }

    const span = document.createElement("span");
    span.textContent = value;
    return span;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    const span = document.createElement("span");
    span.textContent = String(value);
    return span;
  }

  if (Array.isArray(value)) {
    const wrapper = document.createElement("div");
    const info = document.createElement("div");
    info.className = "hint";
    info.textContent = `Array[${value.length}]`;
    wrapper.appendChild(info);

    const table = document.createElement("table");
    table.className = "kv-table";

    value.forEach((item, index) => {
      const tr = document.createElement("tr");
      const tdKey = document.createElement("td");
      tdKey.className = "key";
      tdKey.textContent = `[${index}]`;

      const tdVal = document.createElement("td");
      tdVal.className = "value";
      tdVal.appendChild(renderCopyableValue(item));

      tr.appendChild(tdKey);
      tr.appendChild(tdVal);
      table.appendChild(tr);
    });

    wrapper.appendChild(table);
    return wrapper;
  }

  if (typeof value === "object") {
    const wrapper = document.createElement("div");
    const table = document.createElement("table");
    table.className = "kv-table";

    const keys = Object.keys(value).filter((key) => !key.startsWith("__"));
    keys.forEach((key) => {
      const tr = document.createElement("tr");
      const tdKey = document.createElement("td");
      tdKey.className = "key";
      tdKey.textContent = key;

      const tdVal = document.createElement("td");
      tdVal.className = "value";
      tdVal.appendChild(renderCopyableValue(value[key]));

      tr.appendChild(tdKey);
      tr.appendChild(tdVal);
      table.appendChild(tr);
    });

    wrapper.appendChild(table);
    return wrapper;
  }

  const span = document.createElement("span");
  span.textContent = String(value);
  return span;
}

function renderCopyableValue(value) {
  const wrapper = document.createElement("div");
  wrapper.className = "value-cell";

  const content = document.createElement("div");
  content.className = "value-content";
  content.appendChild(renderValue(value));

  const copyBtn = createCopyButton();
  copyBtn.addEventListener("click", async (event) => {
    event.stopPropagation();
    await copyToClipboard(serializeForCopy(value), copyBtn);
  });

  wrapper.appendChild(content);
  wrapper.appendChild(copyBtn);
  return wrapper;
}

function createCopyButton() {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.textContent = "⧉";
  btn.title = "Copy value";
  btn.setAttribute("aria-label", "Copy value");
  return btn;
}

function serializeForCopy(value) {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

async function copyToClipboard(text, sourceButton) {
  try {
    await navigator.clipboard.writeText(String(text ?? ""));
    showCopiedState(sourceButton);
  } catch (error) {
    extLog("Clipboard copy failed", { error: String(error) });
  }
}

function showCopiedState(button) {
  if (!button) {
    return;
  }
  const originalTitle = button.title;
  button.classList.add("copied");
  button.title = "Copied";
  setTimeout(() => {
    button.classList.remove("copied");
    button.title = originalTitle;
  }, 900);
}

function updateFilterChipState() {
  if (resetFilterBtn) {
    const allActive = activeLevels.size === 0;
    resetFilterBtn.classList.toggle("active", allActive);
    resetFilterBtn.setAttribute("aria-pressed", allActive ? "true" : "false");
  }

  filterChips.forEach((chip) => {
    if (chip.getAttribute("data-reset") === "true") {
      return;
    }
    const level = chip.getAttribute("data-level");
    const isActive = !!level && activeLevels.has(level);
    chip.classList.toggle("active", isActive);
    chip.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

function matchesQuery(entry) {
  if (!filterQuery) {
    return true;
  }
  const searchable =
    `${getPreview(entry)} ${getSecondaryPreview(entry)}`.toLowerCase();
  return searchable.includes(filterQuery);
}

function updateFilterCounts() {
  const counts = {
    trace: 0,
    debug: 0,
    info: 0,
    notice: 0,
    warn: 0,
    error: 0,
    critical: 0,
    fatal: 0,
    silent: 0,
  };

  let total = 0;
  logs.forEach((entry) => {
    if (!matchesQuery(entry)) {
      return;
    }
    total += 1;
    const level = getLevelInfo(entry).className;
    counts[level] = (counts[level] ?? 0) + 1;
  });

  filterChips.forEach((chip) => {
    const countEl = chip.querySelector(".chip-count");
    if (!countEl) {
      return;
    }
    if (chip.getAttribute("data-reset") === "true") {
      countEl.textContent = formatCompactCount(total);
      return;
    }

    const level = chip.getAttribute("data-level") || "";
    countEl.textContent = formatCompactCount(counts[level] ?? 0);
  });
}

function formatCompactCount(value) {
  if (value < 1000) {
    return String(value);
  }
  if (value < 1000 * 1000) {
    return formatCompactUnit(value / 1000, "k");
  }
  if (value < 1000 * 1000 * 1000) {
    return formatCompactUnit(value / (1000 * 1000), "M");
  }
  return formatCompactUnit(value / (1000 * 1000 * 1000), "B");
}

function formatCompactUnit(value, unit) {
  const fixed = value >= 10 ? Math.round(value).toString() : value.toFixed(1);
  return `${fixed.replace(/\.0$/, "")}${unit}`;
}

extLog("Webview script initialized");
extLog("Webview sending ready");
vscode.postMessage({ type: "ready" });
