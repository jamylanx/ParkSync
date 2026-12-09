// ParkSync dashboard - EMQX Cloud MQTT
// Keep these connection settings aligned with your EMQX Cloud deployment.
const MQTT_URL = "wss://va0e91a6.ala.asia-southeast1.emqxsl.com:8084/mqtt";
const MQTT_USERNAME = "parksync";
const MQTT_PASSWORD = "parksync";

const STATUS_TOPIC = "parking/space1/status";
const DISTANCE_TOPIC = "parking/space1/distance";

// Dashboard behavior settings
const DETECTION_RANGE_CM = 20;       // A reading at or below this is within the parking approach area.
const MOVEMENT_THRESHOLD_CM = 2;     // A change of at least 2 cm counts as movement.
const STILL_TIME_MS = 5000;          // No detected movement for 5 seconds = OCCUPIED.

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

const announcements = {
  VACANT: "Parking vacant.",
  PARKING: "Parking in progress.",
  OCCUPIED: "Parking occupied."
};

function setConnectionState(state, label) {
  connection.classList.toggle("connected", state === "connected");
  connection.classList.toggle("disconnected", state !== "connected");
  connectionText.textContent = label;
}

function updateStatusDisplay(state, shouldAnnounce = true) {
  if (currentState === state) return;

  const previousState = currentState;
  currentState = state;

  const display = {
    WAITING: {
      label: "WAITING",
      title: "WAITING FOR SENSOR",
      detail: "Waiting for sensor",
      led: "—",
      symbol: "…",
      note: "Waiting for the first sensor reading"
    },
    VACANT: {
      label: "VACANT",
      title: "PARKING VACANT",
      detail: "Vacant",
      led: "Green",
      symbol: "✓",
      note: "Parking space is available"
    },
    PARKING: {
      label: "PARKING...",
      title: "PARKING IN PROGRESS",
      detail: "Car movement detected",
      led: "Yellow",
      symbol: "↗",
      note: "Movement detected — monitoring for 5 seconds of stillness"
    },
    OCCUPIED: {
      label: "OCCUPIED",
      title: "PARKING OCCUPIED",
      detail: "Occupied",
      led: "Red",
      symbol: "■",
      note: "No movement detected for 5 seconds"
    }
  }[state];

  statusBadge.textContent = display.label;
  statusBadge.className = `status-badge ${state.toLowerCase()}`;
  statusPanel.className = `status-panel ${state.toLowerCase()}`;
  statusTitle.textContent = display.title;
  statusText.textContent = display.detail;
  ledText.textContent = display.led;
  statusSymbol.textContent = display.symbol;
  if (state !== "WAITING") distanceNote.textContent = display.note;

  if (shouldAnnounce && previousState !== "WAITING") {
    announceStatus(state);
  }
}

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
    return;
  }

  const distance = Number(value);
  if (!Number.isFinite(distance) || distance < 0) return;

  hasReceivedFirstDistance = true;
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
    updateStatusDisplay("PARKING", false);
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
  if (normalized === "VACANT" || normalized === "OCCUPIED") {
    esp32StatusText.textContent = normalized;
  } else {
    esp32StatusText.textContent = normalized || "Unknown";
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
    clean: true
  });

  client.on("connect", () => {
    setConnectionState("connected", "MQTT Connected");
    client.subscribe([STATUS_TOPIC, DISTANCE_TOPIC], (error) => {
      if (error) console.error("MQTT subscription error:", error);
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
    if (topic === DISTANCE_TOPIC) updateDistance(value);
  });
}
