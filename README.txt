PARKING SENSOR WEB UI

Files:
- index.html: page structure
- style.css: page appearance
- script.js: MQTT over WebSockets connection and live status

SETUP
1. Keep Mosquitto running on your laptop.
2. Your parking.conf should include:
   listener 1883 0.0.0.0
   allow_anonymous true
   protocol mqtt

   listener 9001 0.0.0.0
   protocol websockets

3. Open script.js and check that brokerUrl uses your laptop's current Wi-Fi IPv4 address:
   ws://192.168.123.35:9001

4. Open the folder in Visual Studio Code.
5. Run index.html using the VS Code Live Server extension, or another local web server.
   Do not double-click the HTML file if the browser blocks the WebSocket connection.
6. Allow the browser to connect through Windows Firewall on your trusted private network if prompted.

MQTT TOPIC
parking/space1/status

EXPECTED PAYLOADS
VACANT
OCCUPIED

IMPORTANT
The current ESP32 test sketch publishes "ESP32 CONNECTED". The page intentionally ignores that diagnostic message and waits for the actual sensor payload "VACANT" or "OCCUPIED". The ESP32 sensor code must publish those exact status words for the UI to change.
