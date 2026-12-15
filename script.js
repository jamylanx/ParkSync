// ParkSync dashboard - EMQX Cloud MQTT
// Keep these connection settings aligned with your EMQX Cloud deployment.
const MQTT_URL = "wss://va0e91a6.ala.asia-southeast1.emqxsl.com:8084/mqtt";
const MQTT_USERNAME = "parksync";
const MQTT_PASSWORD = "parksync";

const STATUS_TOPIC = "parking/space1/status";
const DISTANCE_TOPIC = "parking/space1/distance";

// Dashboard behavior settings
const DETECTION_RANGE_CM = 20; // A reading at or below this is within the parking approach area.
const MOVEMENT_THRESHOLD_CM = 2; // A change of at least 2 cm counts as movement.
const STILL_TIME_MS = 5000; // No detected movement for 5 seconds = OCCUPIED.

const connection = document.getElementById("connection");
const connectionText = document.getElementById("connection-text");
const statusBadge = document.getElementById("status-badge");
const statusPanel = document.getElementById("status-panel");
const statusSymbol = document.getElementById("status-symbol");
const statusTitle = document.getElementById("status-title");
const statusText = document.getElementById("status-text");
const distanceValue = document.getElementById("distance-value");
const distanceNote = document.getElementById("distance-note");
const ledText = document.getElementById("led-text");
const esp32StatusText = document.getElementById("esp32-status-text");
const lastUpdate = document.getElementById("last-update");
const voiceToggle = document.getElementById("voice-toggle");
const voiceTest = document.getElementById("voice-test");
const voiceState = document.getElementById("voice-state");
const voiceHelp = document.getElementById("voice-help");

let currentState = "WAITING";
let previousDistance = null;
let movementReferenceDistance = null;
let lastMovementAt = null;
let occupancyTimer = null;
let voiceEnabled = false;
let hasReceivedFirstDistance = false;

// History is stored locally in this browser (not on the MQTT broker).
const HISTORY_KEY = "parksync_distance_history_v1";
const MAX_HISTORY = 500;
const SENSOR_TIMEOUT_MS = 12000;
const ESP32_TIMEOUT_MS = 12000;
const historyReadings = loadHistory();
let totalReadings = historyReadings.length;
let occupiedSessions = Number(localStorage.getItem("parksync_occupied_sessions_v1") || 0);
let lastValidReadingAt = null;
let sensorTimeoutTimer = null;
let esp32TimeoutTimer = null;
let lastStatusForSessions = "WAITING";

const alertLevel = document.getElementById("alert-level");
const alertMessage = document.getElementById("alert-message");
const monitorMqtt = document.getElementById("monitor-mqtt");
const monitorSensor = document.getElementById("monitor-sensor");
const monitorLastReading = document.getElementById("monitor-last-reading");
const statTotal = document.getElementById("stat-total");
const statAverage = document.getElementById("stat-average");
const statSessions = document.getElementById("stat-sessions");
const chart = document.getElementById("distance-chart");
const chartEmpty = document.getElementById("chart-empty");
const historyRange = document.getElementById("history-range");
const clearHistoryButton = document.getElementById("clear-history");

function loadHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(item => Number.isFinite(item.distance) && Number.isFinite(item.time)).slice(-MAX_HISTORY) : [];
  } catch (error) {
    console.warn("Could not load saved ParkSync history:", error);
    return [];
  }
}

function setAlert(level, message) {
  if (!alertLevel || !alertMessage) return;
  alertLevel.textContent = level.toUpperCase();
  alertLevel.className = `alert-badge ${level}`;
  alertMessage.textContent = message;
}

function updateMonitorStats() {
  if (statTotal) statTotal.textContent = totalReadings.toLocaleString();
  if (statSessions) statSessions.textContent = occupiedSessions.toLocaleString();
  if (statAverage) {
    const avg = historyReadings.length ? historyReadings.reduce((sum, item) => sum + item.distance, 0) / historyReadings.length : null;
    statAverage.textContent = avg === null ? "—" : `${avg.toFixed(1)} cm`;
  }
  if (historyRange) {
    historyRange.textContent = historyReadings.length ? `Showing ${Math.min(30, historyReadings.length)} of ${historyReadings.length} saved readings` : "No readings recorded yet";
  }
  drawDistanceChart();
}

function drawDistanceChart() {
  if (!chart) return;
  const rect = chart.getBoundingClientRect();
  const width = Math.max(280, Math.floor(rect.width || 600));
  const height = 210;
  const dpr = window.devicePixelRatio || 1;
  chart.width = width * dpr;
  chart.height = height * dpr;
  const ctx = chart.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);
  const values = historyReadings.slice(-30).map(item => item.distance);
  if (chartEmpty) chartEmpty.hidden = values.length > 0;
  if (values.length < 1) return;

  const pad = { left: 38, right: 12, top: 16, bottom: 28 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(10, Math.ceil(Math.max(...values) / 10) * 10);
  const min = 0;
  ctx.font = "11px Segoe UI, Arial";
  ctx.fillStyle = "#788397";
  ctx.strokeStyle = "#e8edf4";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + (plotH * i / 4);
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
    ctx.fillText(`${Math.round(max - (max * i / 4))}`, 4, y + 4);
  }
  ctx.strokeStyle = "#2864c5";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  values.forEach((value, index) => {
    const x = pad.left + (values.length === 1 ? plotW / 2 : plotW * index / (values.length - 1));
    const y = pad.top + plotH - ((value - min) / (max - min || 1)) * plotH;
    if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  const last = values[values.length - 1];
  const lastX = pad.left + (values.length === 1 ? plotW / 2 : plotW);
  const lastY = pad.top + plotH - (last / (max || 1)) * plotH;
  ctx.fillStyle = "#2864c5"; ctx.beginPath(); ctx.arc(lastX, lastY, 4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#788397"; ctx.fillText("Older", pad.left, height - 7); ctx.fillText("Latest", width - 48, height - 7);
}

function recordDistance(distance) {
  const item = { distance, time: Date.now() };
  historyReadings.push(item);
  if (historyReadings.length > MAX_HISTORY) historyReadings.shift();
  totalReadings += 1;
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(historyReadings)); }
  catch (error) { console.warn("Could not save ParkSync history:", error); }
  updateMonitorStats();
}

function markEsp32Online() {
  if (esp32StatusText) esp32StatusText.textContent = "Online";
  if (esp32TimeoutTimer) clearTimeout(esp32TimeoutTimer);
  esp32TimeoutTimer = setTimeout(() => {
    if (esp32StatusText) esp32StatusText.textContent = "Offline";
    if (monitorSensor) monitorSensor.textContent = "No recent data";
    setAlert("warning", "The dashboard is connected to EMQX, but no ESP32 messages have arrived for 12 seconds. Check the ESP32 power, Wi-Fi, and MQTT connection.");
  }, ESP32_TIMEOUT_MS);
}

// Start in Offline/Waiting state until the first message arrives from the ESP32.
if (esp32StatusText) esp32StatusText.textContent = "Waiting for ESP32";
esp32TimeoutTimer = setTimeout(() => {
  if (esp32StatusText) esp32StatusText.textContent = "Offline";
  if (monitorSensor) monitorSensor.textContent = "No data received";
  setAlert("warning", "Dashboard connected to EMQX, but the ESP32 has not sent any messages yet.");
}, ESP32_TIMEOUT_MS);

function markSensorReceived() {
  lastValidReadingAt = Date.now();
  if (monitorSensor) monitorSensor.textContent = "Receiving data";
  if (monitorLastReading) monitorLastReading.textContent = new Date(lastValidReadingAt).toLocaleTimeString();
  if (sensorTimeoutTimer) clearTimeout(sensorTimeoutTimer);
  sensorTimeoutTimer = setTimeout(() => {
    if (monitorSensor) monitorSensor.textContent = "No recent data";
    setAlert("warning", "No valid distance reading has arrived for 12 seconds. Check the ultrasonic sensor and ESP32 connection.");
  }, SENSOR_TIMEOUT_MS);
}

if (clearHistoryButton) {
  clearHistoryButton.addEventListener("click", () => {
    historyReadings.length = 0;
    totalReadings = 0;
    try { localStorage.removeItem(HISTORY_KEY); } catch (error) { console.warn(error); }
    updateMonitorStats();
  });
}
window.addEventListener("resize", drawDistanceChart);

const announcements = {
  VACANT: "Parking vacant.",
  PARKING: "Parking in progress.",
  OCCUPIED: "Parking occupied.",
};

function setConnectionState(state, label) {
  connection.classList.toggle("connected", state === "connected");
  connection.classList.toggle("disconnected", state !== "connected");
  connectionText.textContent = label;
  if (monitorMqtt) monitorMqtt.textContent = label;
  if (state === "connected") {
    setAlert("neutral", "MQTT is connected. Waiting for a valid distance reading from the ESP32...");
  } else {
    setAlert("error", `MQTT connection issue: ${label}. Check the broker, network, and credentials.`);
  }
}

function updateStatusDisplay(state, shouldAnnounce = true) {
  if (currentState === state) return;

  const previousState = currentState;
  if (state === "OCCUPIED" && previousState !== "OCCUPIED") {
    occupiedSessions += 1;
    try { localStorage.setItem("parksync_occupied_sessions_v1", String(occupiedSessions)); } catch (error) { console.warn(error); }
    updateMonitorStats();
  }
  currentState = state;

  const display = {
    WAITING: {
      label: "WAITING",
      title: "WAITING FOR SENSOR",
      detail: "Waiting for sensor",
      led: "—",
      symbol: "…",
      note: "Waiting for the first sensor reading",
    },
    VACANT: {
      label: "VACANT",
      title: "PARKING VACANT",
      detail: "Vacant",
      led: "Green",
      symbol: "✓",
      note: "Parking space is available",
    },
    PARKING: {
      label: "PARKING...",
      title: "PARKING IN PROGRESS",
      detail: "Car movement detected",
      led: "Yellow",
      symbol: "↗",
      note: "Movement detected — monitoring for 5 seconds of stillness",
    },
    OCCUPIED: {
      label: "OCCUPIED",
      title: "PARKING OCCUPIED",
      detail: "Occupied",
      led: "Red",
      symbol: "■",
      note: "No movement detected for 5 seconds",
    },
  }[state];

  statusBadge.textContent = display.label;
  statusBadge.className = `status-badge ${state.toLowerCase()}`;
  statusPanel.className = `status-panel ${state.toLowerCase()}`;
  statusTitle.textContent = display.title;
  statusText.textContent = display.detail;
  ledText.textContent = display.led;
  statusSymbol.textContent = display.symbol;
  if (state !== "WAITING") distanceNote.textContent = display.note;

  if (shouldAnnounce) {
    announceStatus(state);
  }
}

//Main Voice Function
function announceStatus(state) {
  if (!voiceEnabled || !("speechSynthesis" in window)) return;

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(announcements[state]);
  utterance.lang = "en-US";
  utterance.rate = 0.95;
  utterance.pitch = 1;
  window.speechSynthesis.speak(utterance);
}

function cancelOccupancyTimer() {
  if (occupancyTimer !== null) {
    clearTimeout(occupancyTimer);
    occupancyTimer = null;
  }
}

function scheduleOccupancyCheck() {
  cancelOccupancyTimer();
  const elapsed = lastMovementAt === null ? 0 : Date.now() - lastMovementAt;
  const remaining = Math.max(0, STILL_TIME_MS - elapsed);

  occupancyTimer = setTimeout(() => {
    if (
      currentState === "PARKING" &&
      lastMovementAt !== null &&
      Date.now() - lastMovementAt >= STILL_TIME_MS
    ) {
      updateStatusDisplay("OCCUPIED");
    }
  }, remaining + 50);
}

function updateDistance(rawValue) {
  const value = String(rawValue).trim();

  if (value === "NO_ECHO") {
    distanceValue.textContent = "--.-";
    distanceNote.textContent = "No valid sensor reading";
    lastUpdate.textContent = new Date().toLocaleTimeString();
    if (monitorSensor) monitorSensor.textContent = "No echo from sensor";
    setAlert("warning", "The ultrasonic sensor responded with NO_ECHO. Check the sensor wiring and target distance.");
    return;
  }

  const distance = Number(value);
  if (!Number.isFinite(distance) || distance < 0) return;

  if (distance > 500) return;
  hasReceivedFirstDistance = true;
  markSensorReceived();
  recordDistance(distance);
  distanceValue.textContent = distance.toFixed(1);
  lastUpdate.textContent = new Date().toLocaleTimeString();

  // The space is clear once the measured object is outside the approach range.
  if (distance > DETECTION_RANGE_CM) {
    previousDistance = distance;
    movementReferenceDistance = null;
    lastMovementAt = null;
    cancelOccupancyTimer();
    updateStatusDisplay("VACANT");
    distanceNote.textContent = "No object within the parking approach range";
    return;
  }

  const now = Date.now();
  const movedEnough =
    movementReferenceDistance !== null &&
    Math.abs(distance - movementReferenceDistance) >= MOVEMENT_THRESHOLD_CM;

  if (currentState === "WAITING" || movementReferenceDistance === null) {
    lastMovementAt = now;
    movementReferenceDistance = distance;
    updateStatusDisplay("PARKING");
    scheduleOccupancyCheck();
  } else if (movedEnough) {
    lastMovementAt = now;
    movementReferenceDistance = distance;
    updateStatusDisplay("PARKING");
    scheduleOccupancyCheck();
  } else if (currentState === "VACANT") {
    // An object has entered the detection range.
    lastMovementAt = now;
    movementReferenceDistance = distance;
    updateStatusDisplay("PARKING");
    scheduleOccupancyCheck();
  } else if (currentState === "PARKING") {
    // Do not restart the timer for every stable MQTT reading. It is measured
    // from the last meaningful movement and expires after 5 seconds.
    if (lastMovementAt !== null && now - lastMovementAt >= STILL_TIME_MS) {
      cancelOccupancyTimer();
      updateStatusDisplay("OCCUPIED");
    }
  }

  previousDistance = distance;
}

function updateEsp32Status(value) {
  const normalized = String(value).trim().toUpperCase();
  markEsp32Online();
  if (normalized === "VACANT" || normalized === "OCCUPIED") {
    esp32StatusText.textContent = `Online — ${normalized}`;
  } else {
    esp32StatusText.textContent = `Online — ${normalized || "Message received"}`;
  }
}

function setVoiceEnabled(enabled) {
  voiceEnabled = enabled;
  voiceToggle.textContent = enabled ? "Disable voice" : "Enable voice";
  voiceToggle.classList.toggle("button-primary", !enabled);
  voiceToggle.classList.toggle("button-muted", enabled);
  voiceTest.disabled = !enabled;
  voiceState.textContent = enabled ? "Voice is enabled" : "Voice is off";
  voiceHelp.textContent = enabled
    ? "Announcements play when the parking status changes."
    : "Enable voice to hear status announcements when the parking state changes.";

  if (!enabled && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

voiceToggle.addEventListener("click", () => {
  if (!("speechSynthesis" in window)) {
    voiceState.textContent = "Speech is not supported by this browser.";
    return;
  }
  setVoiceEnabled(!voiceEnabled);
});

voiceTest.addEventListener("click", () => {
  if (!voiceEnabled || !("speechSynthesis" in window)) return;
  const stateToTest = currentState === "WAITING" ? "VACANT" : currentState;
  announceStatus(stateToTest);
});

if (!("speechSynthesis" in window)) {
  voiceToggle.disabled = true;
  voiceTest.disabled = true;
  voiceState.textContent = "Voice announcements are not supported by this browser.";
}

updateMonitorStats();
if (typeof mqtt === "undefined") {
  setConnectionState("disconnected", "MQTT library unavailable");
  distanceNote.textContent = "Could not load the MQTT library. Check your internet connection.";
} else {
  const client = mqtt.connect(MQTT_URL, {
    clientId: "ParkSyncDashboard_" + Math.random().toString(16).slice(2, 10),
    username: MQTT_USERNAME,
    password: MQTT_PASSWORD,
    reconnectPeriod: 2000,
    connectTimeout: 10000,
    clean: true,
  });

  client.on("connect", () => {
    setConnectionState("connected", "Dashboard MQTT Connected");
    client.subscribe([STATUS_TOPIC, DISTANCE_TOPIC], (error) => {
      if (error) {
        console.error("MQTT subscription error:", error);
        setAlert("error", "Connected to MQTT, but could not subscribe to the parking sensor topics.");
      }
    });
  });

  client.on("reconnect", () => setConnectionState("disconnected", "Reconnecting..."));
  client.on("offline", () => setConnectionState("disconnected", "Offline"));
  client.on("close", () => setConnectionState("disconnected", "Disconnected"));

  client.on("error", (error) => {
    console.error("MQTT error:", error);
    setConnectionState("disconnected", "Connection error");
  });

  client.on("message", (topic, message) => {
    const value = message.toString().trim();
    if (topic === STATUS_TOPIC) updateEsp32Status(value);
    if (topic === DISTANCE_TOPIC) {
      markEsp32Online();
      updateDistance(value);
      if (value !== "NO_ECHO" && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 500) {
        if (currentState === "OCCUPIED") setAlert("warning", "Parking space is occupied.");
        else if (currentState === "PARKING") setAlert("warning", "A vehicle is approaching or moving in the parking space.");
        else setAlert("good", "Sensor is responding normally. Parking space is vacant.");
      }
    }
  });
}
