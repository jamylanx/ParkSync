// ParkSync EMQX Cloud connection
const MQTT_URL = "wss://va0e91a6.ala.asia-southeast1.emqxsl.com:8084/mqtt";

const MQTT_USERNAME = "parksync";
const MQTT_PASSWORD = "parksync";

const STATUS_TOPIC = "parking/space1/status";
const DISTANCE_TOPIC = "parking/space1/distance";
const connection = document.getElementById("connection");
const connectionText = document.getElementById("connection-text");
const statusBadge = document.getElementById("status-badge");
const statusText = document.getElementById("status-text");
const distanceValue = document.getElementById("distance-value");
const distanceNote = document.getElementById("distance-note");
const ledText = document.getElementById("led-text");
const buzzerText = document.getElementById("buzzer-text");

const client = mqtt.connect(MQTT_URL, {
  clientId: "ParkSyncDashboard_" + Math.random().toString(16).slice(2, 10),
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD,
  reconnectPeriod: 2000,
  connectTimeout: 10000,
  clean: true,
});

client.on("connect", () => {
  connection.classList.remove("disconnected");
  connection.classList.add("connected");
  connectionText.textContent = "MQTT Connected";

  client.subscribe([STATUS_TOPIC, DISTANCE_TOPIC], (error) => {
    if (error) console.error("MQTT subscription error:", error);
  });
});

client.on("reconnect", () => {
  connection.classList.remove("connected");
  connection.classList.add("disconnected");
  connectionText.textContent = "Reconnecting...";
});

client.on("offline", () => {
  connection.classList.remove("connected");
  connection.classList.add("disconnected");
  connectionText.textContent = "Offline";
});

client.on("error", (error) => {
  console.error("MQTT error:", error);
  connection.classList.remove("connected");
  connection.classList.add("disconnected");
  connectionText.textContent = "Connection error";
});

client.on("message", (topic, message) => {
  const value = message.toString().trim();

  if (topic === STATUS_TOPIC) {
    updateStatus(value);
  }

  if (topic === DISTANCE_TOPIC) {
    updateDistance(value);
  }
});

function updateStatus(status) {
  if (status === "VACANT") {
    statusBadge.textContent = "VACANT";
    statusBadge.className = "status-badge vacant";
    statusText.textContent = "Vacant";
    ledText.textContent = "Green";
    buzzerText.textContent = "Off";
  } else if (status === "OCCUPIED") {
    statusBadge.textContent = "OCCUPIED";
    statusBadge.className = "status-badge occupied";
    statusText.textContent = "Occupied";
    ledText.textContent = "Red";
    // The ESP32 controls the buzzer locally; this is the parking alert state.
    buzzerText.textContent = "Distance-based alert";
  }
}

function updateDistance(value) {
  if (value === "NO_ECHO") {
    distanceValue.textContent = "--.-";
    distanceNote.textContent = "No valid sensor reading";
    return;
  }

  const distance = Number(value);
  if (!Number.isFinite(distance)) return;

  distanceValue.textContent = distance.toFixed(1);
  distanceNote.textContent =
    distance <= 3
      ? "Very close to the sensor"
      : distance <= 15
        ? "Object detected in the parking space"
        : "No object within the occupied range";
}
