/*
 * ==============================================================================
 * SORYNTH - Emergency SOS Mesh Communication System
 * NODE 1: Victim BLE GATT Server + Physical SOS Button + Optional GNSS GPS
 *         + SX1278 433MHz LoRa DTN Store-Carry-Forward Transmitter + OLED
 * ==============================================================================
 * Hardware (ESP32 DevKit V1 + RA-02 SX1278 + SSD1306 I2C OLED):
 *   LoRa RA-02 SX1278 (SPI & DIO):
 *     - 3.3V    -> 3.3V (Do NOT connect to 5V)
 *     - GND     -> GND
 *     - GPIO 5  -> NSS / CS
 *     - GPIO 14 -> RST / RESET
 *     - GPIO 26 -> DIO0
 *     - GPIO 18 -> SCK
 *     - GPIO 19 -> MISO
 *     - GPIO 23 -> MOSI
 *
 *   SSD1306 OLED (I2C):
 *     - GPIO 21 -> SDA
 *     - GPIO 22 -> SCL
 *
 *   Onboard Status LED:
 *     - GPIO 2  -> STATUS_LED
 *
 *   Physical SOS Button (Active-LOW with internal pull-up):
 *     - GPIO 4  -> External Tactile SOS Button to GND (hold 1.0s to trigger)
 *     - GPIO 0  -> Onboard BOOT Button fallback (hold 1.0s after boot to trigger)
 *
 *   Optional Hardware GPS Module (e.g. NEO-6M UART2 @ 9600 baud):
 *     - GPIO 16 -> RX2 (connect to GPS TX)
 *     - GPIO 17 -> TX2 (connect to GPS RX)
 *
 * Serial Monitor Commands (115200 baud):
 *   - SOS                  -> Trigger immediate hardware SOS alert
 *   - SOS:<message>        -> Trigger SOS with custom message
 *   - LOC:<lat>,<lng>      -> Cache genuine coordinates in NVS
 *   - STATUS               -> Print node, radio, GPS, and DTN queue status
 *   - CLEAR_QUEUE          -> Clear pending DTN queue
 * ==============================================================================
 */

#include <Arduino.h>
#include <SPI.h>
#include <Wire.h>
#include <Preferences.h>
#include <esp_system.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <LoRa.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

// ---------------------- PIN DEFINITIONS ----------------------
#define LORA_SCK         18
#define LORA_MISO        19
#define LORA_MOSI        23
#define LORA_CS          5
#define LORA_RST         14
#define LORA_DIO0        26
#define STATUS_LED       2

#define OLED_SDA         21
#define OLED_SCL         22
#define SCREEN_WIDTH     128
#define SCREEN_HEIGHT    64

#define SOS_BTN_EXT_PIN  4   // External push button to GND
#define SOS_BTN_BOOT_PIN 0   // Onboard BOOT button (active-LOW after startup)
#define SOS_HOLD_MS      1000

#define GPS_RX_PIN       16
#define GPS_TX_PIN       17
#define GPS_BAUD         9600

// ---------------------- BLE UUID DEFINITIONS -----------------
#define SERVICE_UUID           "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_RX_UUID "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_TX_UUID "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"

// ---------------------- LORA CONFIGURATION (MAX RANGE) -------
#define LORA_BAND        433E6
#define LORA_SF          12      // Max spreading factor (-137 dBm sensitivity)
#define LORA_BW          125E3   // 125 kHz crystal-safe narrow bandwidth
#define LORA_CR          8       // 4/8 maximum forward error correction
#define LORA_TX_POWER    20      // +20 dBm (100 mW) High-Power PA_BOOST DAC
#define LORA_PREAMBLE    12      // Extended preamble for weak-signal sync
#define LORA_SYNC_WORD   0x12    // Private SORYNTH mesh sync word
#define LORA_MAX_TTL     5
#define MAX_LORA_BYTES   248

// ---------------------- DTN STORE-CARRY-FORWARD --------------
#define MAX_DTN_QUEUE    8
#define MAX_BLE_CHUNKS   32
#define BLE_RX_RING_SZ   16
#define BLE_FRAME_MAX    512
#define REASSEMBLY_TIMEOUT_MS 15000UL
#define BEACON_TTL_MS         25000UL

struct DtnSosItem {
    bool active;
    String msgId;
    String compactJson;
    uint8_t txAttempts;
    bool relayedAcked;
    bool backendConfirmed;
    unsigned long createdMs;
    unsigned long nextTxMs;
    unsigned long lastBeaconBoostMs;
    String ackNodeId;
    int ackHops;
};

struct BleRxFrameSlot {
    uint16_t len;
    char data[BLE_FRAME_MAX];
};

DtnSosItem dtnQueue[MAX_DTN_QUEUE];
Preferences dtnPrefs;
Preferences gpsPrefs;
String myNodeId = "";

// ---------------------- BLE STATE ----------------------------
BLEServer *pServer = nullptr;
BLECharacteristic *pTxCharacteristic = nullptr;
BLECharacteristic *pRxCharacteristic = nullptr;
volatile bool deviceConnected = false;
bool oldDeviceConnected = false;
unsigned long lastBleAdvActionMs = 0;
unsigned long lastBleActivityMs = 0;
unsigned long bleConnectedAtMs = 0;
const unsigned long BLE_IDLE_RELEASE_MS = 18000UL;

// BLE Reassembly State (accessed strictly from loop() only)
String currentMessageId = "";
int expectedChunks = 0;
int receivedChunkCount = 0;
String chunkStore[MAX_BLE_CHUNKS + 1];
bool chunkReceived[MAX_BLE_CHUNKS + 1];
unsigned long lastChunkTimestamp = 0;

// Thread-safe ring queue from Bluedroid BTC_TASK -> loop()
portMUX_TYPE bleMux = portMUX_INITIALIZER_UNLOCKED;
BleRxFrameSlot bleRxRing[BLE_RX_RING_SZ];
volatile uint8_t bleRxHead = 0;
volatile uint8_t bleRxTail = 0;
volatile int8_t pendingBleConnEvent = 0; // +1 connected, -1 disconnected

// ---------------------- RADIO / NEIGHBOR STATE ---------------
bool loraReady = false;
bool loraTxInProgress = false;
int loraTxSlotIdx = -1;
unsigned long loraTxStartMs = 0;
unsigned long globalNextLoRaTxMs = 0;
unsigned long lastNeighborBeaconMs = 0;
bool neighborGatewayOnline = false;
String lastNeighborId = "";
int lastNeighborRssi = 0;

// ---------------------- GPS STATE (GENUINE ONLY) -------------
HardwareSerial gpsSerial(2);
String nmeaLine = "";
bool hasGnssFix = false;
double gnssLat = 0.0;
double gnssLng = 0.0;
double gnssAcc = 15.0;
unsigned long lastGnssFixMs = 0;

bool hasCachedPhoneGps = false;
double cachedLat = 0.0;
double cachedLng = 0.0;
double cachedAcc = 0.0;
bool pendingGpsNvsFlush = false;
unsigned long pendingGpsNvsFlushMs = 0;

// ---------------------- BUTTON STATE -------------------------
bool btnTracking = false;
unsigned long btnPressStartMs = 0;
bool btnTriggeredForHold = false;
unsigned long lastButtonTriggerMs = 0;

// ---------------------- OLED DISPLAY STATE -------------------
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
bool oledAvailable = false;
String oledStatus = "STANDBY";
String oledInfo = "BLE: ADVERTISING";
String oledTicker = " SORYNTH SOS NODE 1 READY - HOLD SOS OR PAIR APP ";
int16_t oledScrollX = SCREEN_WIDTH;
unsigned long lastOledUpdate = 0;
bool oledDirty = true;

// ---------------------- FORWARD DECLARATIONS -----------------
void setOledState(const String &status, const String &info, const String &ticker);
void updateOledDisplay();
uint16_t calculateCrc16(const uint8_t *data, size_t length);
bool verifyCrc16();
void resetReassemblyBuffer();
void enqueueDtnSos(const String &msgId, const String &rawPayloadJson, bool fromPhone);
void saveDtnSlotToNvs(int slotIdx);
void saveDtnQueueToNvs();
void loadDtnQueueFromNvs();
void sendBleNotify(const String &msg);
void processBleRxFrame(const String &frame);
void processPendingBleEvents();
bool pollLoRaTxComplete();
void pollLoRaRadio();
String buildCompactLoRaJson(const String &msgId, const String &rawJson, bool fromPhone);
bool transmitDtnItemOverLoRa(int idx);
void handleIncomingLoRaPacket(const String &incoming, int rssi, float snr);
void processDtnLoop();
void processButtons();
void processSerialCommands();
const char *resetReasonText(esp_reset_reason_t reason);
void processGpsStream();
void parseNmeaSentence(const String &line);
double nmeaCoordToDecimal(const String &val, const String &hemi);
String jsonEscape(const String &input);
String extractJsonString(const String &json, const char *key);
double extractJsonDouble(const String &json, const char *key, double fallback);
int extractJsonInt(const String &json, const char *key, int fallback);
int countPendingDtn();

// ---------------------- JSON & STRING HELPERS ----------------
String jsonEscape(const String &input) {
    String out;
    out.reserve(input.length() + 8);
    for (size_t i = 0; i < input.length(); i++) {
        char c = input[i];
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n' || c == '\r' || c == '\t') out += ' ';
        else if ((uint8_t)c >= 0x20) out += c;
    }
    return out;
}

String extractJsonString(const String &json, const char *key) {
    String needle = String("\"") + key + "\"";
    int keyPos = json.indexOf(needle);
    if (keyPos < 0) return "";
    int colonPos = json.indexOf(':', keyPos + needle.length());
    if (colonPos < 0) return "";
    int i = colonPos + 1;
    while (i < (int)json.length() && (json[i] == ' ' || json[i] == '\t')) i++;
    if (i >= (int)json.length() || json[i] != '"') return "";
    i++;
    String res = "";
    while (i < (int)json.length()) {
        char c = json[i];
        if (c == '\\' && i + 1 < (int)json.length()) {
            res += json[i + 1];
            i += 2;
            continue;
        }
        if (c == '"') break;
        res += c;
        i++;
    }
    return res;
}

double extractJsonDouble(const String &json, const char *key, double fallback) {
    String needle = String("\"") + key + "\"";
    int keyPos = json.indexOf(needle);
    if (keyPos < 0) return fallback;
    int colonPos = json.indexOf(':', keyPos + needle.length());
    if (colonPos < 0) return fallback;
    int i = colonPos + 1;
    while (i < (int)json.length() && (json[i] == ' ' || json[i] == '\t' || json[i] == '"')) i++;
    int start = i;
    while (i < (int)json.length()) {
        char c = json[i];
        if ((c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.') i++;
        else break;
    }
    if (i == start) return fallback;
    return json.substring(start, i).toDouble();
}

int extractJsonInt(const String &json, const char *key, int fallback) {
    String needle = String("\"") + key + "\"";
    int keyPos = json.indexOf(needle);
    if (keyPos < 0) return fallback;
    int colonPos = json.indexOf(':', keyPos + needle.length());
    if (colonPos < 0) return fallback;
    int i = colonPos + 1;
    while (i < (int)json.length() && (json[i] == ' ' || json[i] == '\t' || json[i] == '"')) i++;
    int start = i;
    while (i < (int)json.length()) {
        char c = json[i];
        if ((c >= '0' && c <= '9') || c == '-') i++;
        else break;
    }
    if (i == start) return fallback;
    return json.substring(start, i).toInt();
}

// ---------------------- OLED HELPERS -------------------------
void setOledState(const String &status, const String &info, const String &ticker) {
    oledStatus = status;
    if (info.length() > 0) oledInfo = info;
    if (ticker.length() > 0 && ticker != oledTicker) {
        oledTicker = ticker;
        oledScrollX = SCREEN_WIDTH;
    }
    oledDirty = true;
}

void updateOledDisplay() {
    if (!oledAvailable) return;
    oledDirty = false;

    display.clearDisplay();
    display.setTextSize(2);
    display.setCursor(4, 0);
    display.print(F("SORYNTH"));
    display.setTextSize(1);
    display.setCursor(98, 4);
    display.print(F("N1"));

    display.setTextSize(1);
    display.setCursor(4, 19);
    display.print(F("["));
    display.print(oledStatus);
    display.print(F("]"));

    display.setCursor(4, 30);
    display.print(oledInfo);

    display.drawLine(0, 41, 127, 41, SSD1306_WHITE);
    display.setCursor(oledScrollX, 49);
    display.print(oledTicker);
    display.display();

    oledScrollX--;
    int16_t messagePixelWidth = oledTicker.length() * 6;
    if (oledScrollX < -messagePixelWidth) {
        oledScrollX = SCREEN_WIDTH;
    }
}

// ---------------------- RESET & BLE HELPERS ------------------
const char *resetReasonText(esp_reset_reason_t reason) {
    switch (reason) {
        case ESP_RST_POWERON: return "POWERON";
        case ESP_RST_SW:      return "SW_RESET";
        case ESP_RST_PANIC:   return "PANIC";
        case ESP_RST_INT_WDT: return "INT_WDT";
        case ESP_RST_TASK_WDT:return "TASK_WDT";
        case ESP_RST_WDT:     return "WDT";
        case ESP_RST_BROWNOUT:return "BROWNOUT";
        default:              return "OTHER";
    }
}

void pollLoRaRadio() {
    if (!loraReady) return;
    if (pollLoRaTxComplete()) return;
    int packetSize = LoRa.parsePacket();
    if (packetSize > 0) {
        int rssi = LoRa.packetRssi();
        float snr = LoRa.packetSnr();
        String incoming = "";
        incoming.reserve((size_t)packetSize);
        while (LoRa.available()) {
            incoming += (char)LoRa.read();
        }
        handleIncomingLoRaPacket(incoming, rssi, snr);
    }
}

void sendBleNotify(const String &msg) {
    if (pTxCharacteristic != nullptr && deviceConnected) {
        pTxCharacteristic->setValue(msg.c_str());
        pTxCharacteristic->notify();
        lastBleActivityMs = millis();
        Serial.print(F("[BLE TX] "));
        Serial.println(msg);
    }
}

void cachePhoneGpsIfChanged(double lat, double lng, double acc) {
    if (lat == 0.0 && lng == 0.0) return;
    if (lat < -90.0 || lat > 90.0 || lng < -180.0 || lng > 180.0) return;
    bool changed = !hasCachedPhoneGps ||
                   fabs(lat - cachedLat) > 0.0002 ||
                   fabs(lng - cachedLng) > 0.0002;
    cachedLat = lat;
    cachedLng = lng;
    cachedAcc = acc;
    hasCachedPhoneGps = true;
    if (changed) {
        // Defer NVS SPI flash write slightly so flash-cache lock never stalls active BLE chunks
        pendingGpsNvsFlush = true;
        pendingGpsNvsFlushMs = millis() + 900UL;
        Serial.printf("[GPS] Cached coordinates: %.6f, %.6f\n", lat, lng);
    }
}

void flushDeferredNvsWrites() {
    if (pendingGpsNvsFlush && expectedChunks == 0 && (long)(millis() - pendingGpsNvsFlushMs) >= 0) {
        pendingGpsNvsFlush = false;
        gpsPrefs.putDouble("lat", cachedLat);
        gpsPrefs.putDouble("lng", cachedLng);
        gpsPrefs.putDouble("acc", cachedAcc);
        gpsPrefs.putBool("valid", true);
    }
}

// ---------------------- BLE SERVER CALLBACKS -----------------
// Keep Bluedroid BTC_TASK callbacks minimal: never call flash/NVS, String OLED
// globals, or notify() from inside BTC_TASK.
class MyServerCallbacks : public BLEServerCallbacks {
    void onConnect(BLEServer *server) override {
        deviceConnected = true;
        digitalWrite(STATUS_LED, HIGH);
        portENTER_CRITICAL(&bleMux);
        pendingBleConnEvent = 1;
        portEXIT_CRITICAL(&bleMux);
    }

    void onDisconnect(BLEServer *server) override {
        deviceConnected = false;
        digitalWrite(STATUS_LED, LOW);
        portENTER_CRITICAL(&bleMux);
        pendingBleConnEvent = -1;
        portEXIT_CRITICAL(&bleMux);
    }
};

// ---------------------- BLE RX CALLBACKS ---------------------
class MyRxCallbacks : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic *characteristic) override {
        uint8_t *rawData = characteristic->getData();
        size_t rawLen = characteristic->getLength();
        if (rawData == nullptr || rawLen == 0) return;
        size_t copyLen = (rawLen < (BLE_FRAME_MAX - 1)) ? rawLen : (BLE_FRAME_MAX - 1);

        portENTER_CRITICAL(&bleMux);
        uint8_t nextHead = (uint8_t)((bleRxHead + 1) % BLE_RX_RING_SZ);
        if (nextHead != bleRxTail) {
            memcpy(bleRxRing[bleRxHead].data, rawData, copyLen);
            bleRxRing[bleRxHead].data[copyLen] = '\0';
            bleRxRing[bleRxHead].len = (uint16_t)copyLen;
            bleRxHead = nextHead;
        }
        portEXIT_CRITICAL(&bleMux);
    }
};

void processBleRxFrame(const String &rawFrame) {
    String frame = rawFrame;
    frame.trim();
    if (frame.length() == 0) return;
    lastBleActivityMs = millis();

    Serial.print(F("[BLE RX] "));
    Serial.println(frame);

    if (frame.equalsIgnoreCase("#DISCONNECT#")) {
        if (pServer != nullptr && deviceConnected) {
            pServer->disconnect(pServer->getConnId());
        }
        return;
    }

    // Optional GPS sync packet from phone: #LOC#<lat>#<lng>#<acc>
    if (frame.startsWith("#LOC#")) {
        int p1 = frame.indexOf('#', 5);
        int p2 = (p1 > 5) ? frame.indexOf('#', p1 + 1) : -1;
        if (p1 > 5 && p2 > p1) {
            double lat = frame.substring(5, p1).toDouble();
            double lng = frame.substring(p1 + 1, p2).toDouble();
            double acc = frame.substring(p2 + 1).toDouble();
            cachePhoneGpsIfChanged(lat, lng, acc);
        }
        return;
    }

    // Direct unchunked JSON fallback (if phone writes raw JSON in single BLE packet)
    if (frame.startsWith("{") && frame.endsWith("}")) {
        String msgId = extractJsonString(frame, "message_id");
        if (msgId.length() == 0) msgId = extractJsonString(frame, "id");
        if (msgId.length() == 0) msgId = extractJsonString(frame, "emergency_id");
        if (msgId.length() == 0) {
            msgId = "SOR" + String(random(100000, 999999));
        }
        sendBleNotify("#ACK#" + msgId + "#NODE1_RECEIVED#OK");
        enqueueDtnSos(msgId, frame, true);
        return;
    }

    // Standard chunked CRC-16/IBM framing: #SORYNTH#<msgId>#<seq>/<total>#<chunkData>#<crcHex>
    if (!frame.startsWith("#SORYNTH#")) {
        Serial.println(F("[BLE] Ignored unknown BLE frame."));
        return;
    }

    int firstHash = frame.indexOf('#', 9);
    if (firstHash <= 9) return;
    String msgId = frame.substring(9, firstHash);

    int secondHash = frame.indexOf('#', firstHash + 1);
    if (secondHash <= firstHash) return;
    String seqTotal = frame.substring(firstHash + 1, secondHash);

    int slashIdx = seqTotal.indexOf('/');
    if (slashIdx <= 0) return;
    int seq = seqTotal.substring(0, slashIdx).toInt();
    int total = seqTotal.substring(slashIdx + 1).toInt();

    int thirdHash = frame.lastIndexOf('#');
    if (thirdHash <= secondHash) return;
    String chunkData = frame.substring(secondHash + 1, thirdHash);
    String crcHex = frame.substring(thirdHash + 1);

    if (msgId.length() == 0 || total < 1 || total > MAX_BLE_CHUNKS || seq < 1 || seq > total) {
        Serial.println(F("[BLE] Rejected out-of-bounds chunk frame."));
        return;
    }

    uint16_t expectedCrc = (uint16_t)strtoul(crcHex.c_str(), nullptr, 16);
    uint16_t calculatedCrc = calculateCrc16((const uint8_t *)chunkData.c_str(), chunkData.length());
    if (expectedCrc != calculatedCrc) {
        Serial.printf("[BLE] CRC Mismatch on chunk %d (exp 0x%04X, got 0x%04X)\n", seq, expectedCrc, calculatedCrc);
        sendBleNotify("#ACK#" + msgId + "#" + String(seq) + "#CRC_ERROR");
        return;
    }

    if (msgId != currentMessageId) {
        resetReassemblyBuffer();
        currentMessageId = msgId;
        expectedChunks = total;
        setOledState("RX BLE...", "ID: " + msgId.substring(0, 9), " RECEIVING BLE SOS: " + msgId + " ");
    } else if (total != expectedChunks) {
        resetReassemblyBuffer();
        return;
    }

    lastChunkTimestamp = millis();
    if (!chunkReceived[seq]) {
        chunkStore[seq] = chunkData;
        chunkReceived[seq] = true;
        receivedChunkCount++;
    }

    sendBleNotify("#ACK#" + msgId + "#" + String(seq) + "#OK");

    if (receivedChunkCount >= expectedChunks) {
        String fullPayload = "";
        for (int i = 1; i <= expectedChunks; i++) {
            if (!chunkReceived[i]) return;
            fullPayload += chunkStore[i];
        }
        fullPayload.trim();
        if (fullPayload.startsWith("{") && fullPayload.endsWith("}")) {
            sendBleNotify("#ACK#" + msgId + "#NODE1_RECEIVED#OK");
            enqueueDtnSos(msgId, fullPayload, true);
        } else {
            Serial.println(F("[BLE] Invalid reassembled JSON discarded."));
        }
        resetReassemblyBuffer();
    }
}

void processPendingBleEvents() {
    int8_t connEvt = 0;
    portENTER_CRITICAL(&bleMux);
    connEvt = pendingBleConnEvent;
    pendingBleConnEvent = 0;
    portEXIT_CRITICAL(&bleMux);

    if (connEvt > 0) {
        bleConnectedAtMs = millis();
        lastBleActivityMs = bleConnectedAtMs;
        setOledState("BLE CONNECTED", "Phone Paired Q:" + String(countPendingDtn()), "");
        Serial.println(F("[BLE] Victim Phone Connected!"));
    } else if (connEvt < 0) {
        resetReassemblyBuffer();
        setOledState("STANDBY", "BLE: ADV Q:" + String(countPendingDtn()), "");
        Serial.println(F("[BLE] Victim Phone Disconnected."));
    }

    // Drain up to 8 queued BLE frames per loop turn while yielding to LoRa
    for (int processed = 0; processed < 8; processed++) {
        char localBuf[BLE_FRAME_MAX];
        bool hasFrame = false;

        portENTER_CRITICAL(&bleMux);
        if (bleRxTail != bleRxHead) {
            size_t n = bleRxRing[bleRxTail].len;
            if (n >= BLE_FRAME_MAX) n = BLE_FRAME_MAX - 1;
            memcpy(localBuf, bleRxRing[bleRxTail].data, n);
            localBuf[n] = '\0';
            bleRxTail = (uint8_t)((bleRxTail + 1) % BLE_RX_RING_SZ);
            hasFrame = true;
        }
        portEXIT_CRITICAL(&bleMux);

        if (!hasFrame) break;
        processBleRxFrame(String(localBuf));
        pollLoRaRadio();
    }
}

void resetReassemblyBuffer() {
    currentMessageId = "";
    expectedChunks = 0;
    receivedChunkCount = 0;
    lastChunkTimestamp = 0;
    for (int i = 0; i <= MAX_BLE_CHUNKS; i++) {
        chunkStore[i] = "";
        chunkReceived[i] = false;
    }
}

// ---------------------- COMPACT JSON & DTN QUEUE -------------
String buildCompactLoRaJson(const String &msgId, const String &rawJson, bool fromPhone) {
    String eType = extractJsonString(rawJson, "emergency_type");
    if (eType.length() == 0) eType = extractJsonString(rawJson, "t");
    if (eType.length() == 0) eType = "OTHER";

    String vName = extractJsonString(rawJson, "victim_name");
    if (vName.length() == 0) vName = extractJsonString(rawJson, "sender_name");
    if (vName.length() == 0) vName = extractJsonString(rawJson, "n");
    if (vName.length() == 0) vName = fromPhone ? "Civilian" : ("Device " + myNodeId);
    if (vName.length() > 16) vName = vName.substring(0, 16);

    String phone = extractJsonString(rawJson, "phone");
    if (phone.length() == 0) phone = extractJsonString(rawJson, "p");
    if (phone.length() > 15) phone = phone.substring(0, 15);

    String msgText = extractJsonString(rawJson, "message");
    if (msgText.length() == 0) msgText = extractJsonString(rawJson, "m");
    if (msgText.length() == 0) msgText = "SOS Alert";

    double lat = extractJsonDouble(rawJson, "latitude", 999.0);
    if (lat > 90.0) lat = extractJsonDouble(rawJson, "lat", 0.0);
    double lng = extractJsonDouble(rawJson, "longitude", 999.0);
    if (lng > 180.0) lng = extractJsonDouble(rawJson, "lng", 0.0);
    int acc = extractJsonInt(rawJson, "accuracy", -1);
    if (acc < 0) acc = extractJsonInt(rawJson, "acc", 0);
    int isGuest = extractJsonInt(rawJson, "is_guest", -1);
    if (isGuest < 0) isGuest = extractJsonInt(rawJson, "g", 1);

    // If phone provided genuine coordinates, cache them for future hardware-button SOS
    cachePhoneGpsIfChanged(lat, lng, acc);

    // Ensure final LoRa frame (<LORA_SOS2>#id#5#5#origin#path_of_5#<json>) stays <= 248 bytes across 5 hops
    int headerReserve = 96;
    String basePrefix = "{\"id\":\"" + jsonEscape(msgId) +
                        "\",\"t\":\"" + jsonEscape(eType) +
                        "\",\"lat\":" + String(lat, 6) +
                        ",\"lng\":" + String(lng, 6) +
                        ",\"acc\":" + String(acc) +
                        ",\"g\":" + String(isGuest ? 1 : 0) +
                        ",\"n\":\"" + jsonEscape(vName) + "\"";
    if (phone.length() > 0) {
        basePrefix += ",\"p\":\"" + jsonEscape(phone) + "\"";
    }
    basePrefix += ",\"m\":\"";
    int maxMsgChars = MAX_LORA_BYTES - headerReserve - basePrefix.length() - 2;
    if (maxMsgChars < 8) maxMsgChars = 8;
    String escapedMsg = jsonEscape(msgText);
    if ((int)escapedMsg.length() > maxMsgChars) {
        escapedMsg = escapedMsg.substring(0, maxMsgChars);
    }
    return basePrefix + escapedMsg + "\"}";
}

int countPendingDtn() {
    int c = 0;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (dtnQueue[i].active && !dtnQueue[i].backendConfirmed) c++;
    }
    return c;
}

void saveDtnSlotToNvs(int i) {
    if (i < 0 || i >= MAX_DTN_QUEUE) return;
    String prefix = "q" + String(i) + "_";
    if (dtnQueue[i].active && !dtnQueue[i].backendConfirmed) {
        dtnPrefs.putBool((prefix + "act").c_str(), true);
        dtnPrefs.putString((prefix + "id").c_str(), dtnQueue[i].msgId);
        dtnPrefs.putString((prefix + "js").c_str(), dtnQueue[i].compactJson);
        dtnPrefs.putBool((prefix + "rel").c_str(), dtnQueue[i].relayedAcked);
    } else {
        dtnPrefs.putBool((prefix + "act").c_str(), false);
    }
}

void saveDtnQueueToNvs() {
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        saveDtnSlotToNvs(i);
    }
}

void loadDtnQueueFromNvs() {
    int loaded = 0;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        String prefix = "q" + String(i) + "_";
        if (dtnPrefs.getBool((prefix + "act").c_str(), false)) {
            dtnQueue[i].active = true;
            dtnQueue[i].msgId = dtnPrefs.getString((prefix + "id").c_str(), "");
            dtnQueue[i].compactJson = dtnPrefs.getString((prefix + "js").c_str(), "");
            dtnQueue[i].relayedAcked = dtnPrefs.getBool((prefix + "rel").c_str(), false);
            dtnQueue[i].backendConfirmed = false;
            dtnQueue[i].txAttempts = 0;
            dtnQueue[i].createdMs = millis();
            dtnQueue[i].nextTxMs = millis() + 800;
            dtnQueue[i].lastBeaconBoostMs = 0;
            if (dtnQueue[i].msgId.length() > 0 && dtnQueue[i].compactJson.length() > 0) {
                loaded++;
            } else {
                dtnQueue[i].active = false;
            }
        }
    }
    if (loaded > 0) {
        Serial.printf("[DTN] Restored %d pending SOS packet(s) from NVS flash.\n", loaded);
        setOledState("DTN CARRY", "Restored Q:" + String(loaded), " DTN STORE-CARRY-FORWARD ACTIVE (" + String(loaded) + " PENDING) ");
    }
}

void enqueueDtnSos(const String &msgId, const String &rawPayloadJson, bool fromPhone) {
    // Prevent duplicates in queue
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (dtnQueue[i].active && dtnQueue[i].msgId.equalsIgnoreCase(msgId)) {
            dtnQueue[i].nextTxMs = millis(); // trigger immediate retry
            return;
        }
    }

    int targetIdx = -1;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (!dtnQueue[i].active || dtnQueue[i].backendConfirmed) {
            targetIdx = i;
            break;
        }
    }
    if (targetIdx < 0) {
        // Evict oldest item if queue full
        targetIdx = 0;
        unsigned long oldest = dtnQueue[0].createdMs;
        for (int i = 1; i < MAX_DTN_QUEUE; i++) {
            if (dtnQueue[i].createdMs < oldest) {
                oldest = dtnQueue[i].createdMs;
                targetIdx = i;
            }
        }
    }

    String compact = buildCompactLoRaJson(msgId, rawPayloadJson, fromPhone);
    dtnQueue[targetIdx].active = true;
    dtnQueue[targetIdx].msgId = msgId;
    dtnQueue[targetIdx].compactJson = compact;
    dtnQueue[targetIdx].txAttempts = 0;
    dtnQueue[targetIdx].relayedAcked = false;
    dtnQueue[targetIdx].backendConfirmed = false;
    dtnQueue[targetIdx].createdMs = millis();
    dtnQueue[targetIdx].nextTxMs = millis();
    dtnQueue[targetIdx].lastBeaconBoostMs = 0;
    dtnQueue[targetIdx].ackNodeId = "";
    dtnQueue[targetIdx].ackHops = 0;

    saveDtnSlotToNvs(targetIdx);
    Serial.printf("[DTN] Enqueued SOS %s (%d bytes compact JSON). Pending=%d\n",
                  msgId.c_str(), compact.length(), countPendingDtn());
}

void triggerHardwareSos(const String &customMsg) {
    String msgId = "SOR" + String(random(100000, 999999));
    double lat = 0.0;
    double lng = 0.0;
    int acc = 0;
    String gpsNote = "Device SOS Button";

    if (hasGnssFix && (millis() - lastGnssFixMs < 120000UL)) {
        lat = gnssLat;
        lng = gnssLng;
        acc = (int)gnssAcc;
        gpsNote += " (Live GNSS)";
    } else if (hasCachedPhoneGps && (cachedLat != 0.0 || cachedLng != 0.0)) {
        lat = cachedLat;
        lng = cachedLng;
        acc = (int)cachedAcc;
        gpsNote += " (Last Phone GPS)";
    } else {
        gpsNote += " (GPS Unavailable)";
    }

    String msg = customMsg.length() > 0 ? customMsg : gpsNote;
    String json = "{\"message_id\":\"" + msgId +
                  "\",\"emergency_type\":\"OTHER\"" +
                  ",\"victim_name\":\"Hardware Node " + myNodeId + "\"" +
                  ",\"latitude\":" + String(lat, 6) +
                  ",\"longitude\":" + String(lng, 6) +
                  ",\"accuracy\":" + String(acc) +
                  ",\"is_guest\":1" +
                  ",\"message\":\"" + jsonEscape(msg) + "\"}";

    Serial.println(F("\n[HARDWARE SOS] Physical SOS triggered!"));
    Serial.println(json);
    setOledState("SOS TRIGGERED!", "ID: " + msgId, " HARDWARE SOS ACTIVE: " + msgId + " - SEARCHING LORA NODES ");
    enqueueDtnSos(msgId, json, false);
}

// ---------------------- LORA TRANSMISSION --------------------
uint8_t readSx1278Reg(uint8_t addr) {
    digitalWrite(LORA_CS, LOW);
    SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
    SPI.transfer(addr & 0x7F);
    uint8_t val = SPI.transfer(0x00);
    SPI.endTransaction();
    digitalWrite(LORA_CS, HIGH);
    return val;
}

void writeSx1278Reg(uint8_t addr, uint8_t val) {
    digitalWrite(LORA_CS, LOW);
    SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
    SPI.transfer(addr | 0x80);
    SPI.transfer(val);
    SPI.endTransaction();
    digitalWrite(LORA_CS, HIGH);
}

bool isSx1278Transmitting() {
    // SX1278 RegOpMode bits[2:0] == 0b011 during MODE_TX; transitions to STDBY (0b001) on TX done
    return (readSx1278Reg(0x01) & 0x07) == 0x03;
}

bool isSx1278RxBusy() {
    // SX1278 RegModemStat (0x18): only defer when BOTH RxOnGoing (0x04) and
    // HeaderInfoValid (0x08) are set (false-noise SignalDetected bit0 alone is ignored).
    uint8_t stat = readSx1278Reg(0x18);
    return (stat & 0x0C) == 0x0C;
}

bool pollLoRaTxComplete() {
    if (!loraTxInProgress) return false;
    unsigned long now = millis();
    // Wait >=50ms for SX1278 PLL/PA ramp before polling RegOpMode (avoids 0ms false exit)
    if ((now - loraTxStartMs < 14000UL) &&
        ((now - loraTxStartMs < 50UL) || isSx1278Transmitting())) {
        return true;
    }

    if (now - loraTxStartMs >= 14000UL) {
        Serial.println(F("[LORA] TX watchdog timeout; resetting radio to RX."));
        LoRa.idle();
    }

    loraTxInProgress = false;
    // Arm LoRa.parsePacket() (RX_SINGLE) immediately before BLE notify so ACK isn't missed
    LoRa.parsePacket();

    int idx = loraTxSlotIdx;
    loraTxSlotIdx = -1;
    if (idx >= 0 && idx < MAX_DTN_QUEUE && dtnQueue[idx].active) {
        DtnSosItem &item = dtnQueue[idx];
        item.txAttempts++;
        // Exponential backoff with wider random jitter breaks repeated SF12 collisions
        // while keeping first retry responsive (10s -> 18s -> 32s -> 60s).
        unsigned long backoffMs = (item.txAttempts == 1) ? 10000UL :
                                  ((item.txAttempts == 2) ? 18000UL :
                                  ((item.txAttempts == 3) ? 32000UL : 60000UL));
        item.nextTxMs = millis() + backoffMs + random(500, 2500);
        // Post-TX RX quiet window so Node 1 hears Node 2 <LORA_ACK>/<LORA_BACKEND_ACK>.
        globalNextLoRaTxMs = millis() + 4500UL;

        sendBleNotify("#ACK#" + item.msgId + "#LORA_SENT#OK");
        setOledState(item.relayedAcked ? "RELAYED WAIT GW" : "DTN CARRY",
                     "Q:" + String(countPendingDtn()) + " Try:" + String(item.txAttempts), "");
        Serial.printf("[LoRa TX DONE] %s in %lu ms\n", item.msgId.c_str(), millis() - loraTxStartMs);
    }
    digitalWrite(STATUS_LED, deviceConnected ? HIGH : LOW);
    return false;
}

bool transmitDtnItemOverLoRa(int idx) {
    if (!loraReady || loraTxInProgress) {
        return false;
    }

    DtnSosItem &item = dtnQueue[idx];
    String loraPacket = "<LORA_SOS2>#" + item.msgId + "#1#" + String(LORA_MAX_TTL) + "#" +
                        myNodeId + "#" + myNodeId + "#" + item.compactJson;

    if (loraPacket.length() > 255) {
        Serial.printf("[LORA] Packet size %d exceeds 255 bytes!\n", loraPacket.length());
        return false;
    }

    digitalWrite(STATUS_LED, HIGH);
    setOledState("LORA TX...", "Try #" + String(item.txAttempts + 1) + " Q:" + String(countPendingDtn()),
                 " BROADCASTING MAX-RANGE SOS " + item.msgId + " (SF12 +20dBm) ");

    Serial.printf("[LoRa TX] Sending %d bytes @ SF%d +20dBm (attempt %d): %s\n",
                  loraPacket.length(), LORA_SF, item.txAttempts + 1, item.msgId.c_str());

    LoRa.idle();
    LoRa.beginPacket();
    LoRa.print(loraPacket);
    int txOk = LoRa.endPacket(true); // Non-blocking TX keeps BLE link & OLED responsive at SF12
    delay(2);

    if (txOk == 1) {
        loraTxInProgress = true;
        loraTxSlotIdx = idx;
        loraTxStartMs = millis();
        return true;
    }

    LoRa.parsePacket();
    digitalWrite(STATUS_LED, deviceConnected ? HIGH : LOW);
    return false;
}

void handleIncomingLoRaPacket(const String &incoming, int rssi, float snr) {
    Serial.printf("[LoRa RX] (%d dBm, SNR %.1f): %s\n", rssi, snr, incoming.c_str());

    // 1. Neighbor Beacon: <LORA_BEACON>#<nodeId>#<role>#<uplinkReady>
    if (incoming.startsWith("<LORA_BEACON>#")) {
        int h1 = incoming.indexOf('#', 14);
        int h2 = (h1 > 14) ? incoming.indexOf('#', h1 + 1) : -1;
        if (h1 > 14 && h2 > h1) {
            String peerId = incoming.substring(14, h1);
            String role = incoming.substring(h1 + 1, h2);
            int uplinkReady = incoming.substring(h2 + 1).toInt();

            unsigned long now = millis();
            lastNeighborBeaconMs = now;
            lastNeighborId = peerId;
            lastNeighborRssi = rssi;
            neighborGatewayOnline = (role == "GW" && uplinkReady == 1);

            Serial.printf("[MESH] Discovered nearby LoRa node %s (role=%s, internet=%d, RSSI=%d dBm)\n",
                          peerId.c_str(), role.c_str(), uplinkReady, rssi);

            // DTN Store-Carry-Forward: forward unacked SOS immediately, or boost
            // gateway retry at most once per 15s when uplinkReady == 1.
            for (int i = 0; i < MAX_DTN_QUEUE; i++) {
                if (dtnQueue[i].active && !dtnQueue[i].backendConfirmed) {
                    if (!dtnQueue[i].relayedAcked ||
                        (neighborGatewayOnline && (now - dtnQueue[i].lastBeaconBoostMs >= 15000UL))) {
                        dtnQueue[i].lastBeaconBoostMs = now;
                        dtnQueue[i].nextTxMs = now + random(120, 450);
                    }
                }
            }
        }
        return;
    }

    // 2. Link/Relay/Gateway ACK: <LORA_ACK>#<msgId>#<nodeId>#<stage>#<hops>
    if (incoming.startsWith("<LORA_ACK>#")) {
        int h1 = incoming.indexOf('#', 11);
        if (h1 <= 11) return;
        String msgId = incoming.substring(11, h1);
        int h2 = incoming.indexOf('#', h1 + 1);
        String peerId = (h2 > h1) ? incoming.substring(h1 + 1, h2) : incoming.substring(h1 + 1);
        int h3 = (h2 > h1) ? incoming.indexOf('#', h2 + 1) : -1;
        String stage = (h3 > h2) ? incoming.substring(h2 + 1, h3) : ((h2 > h1) ? incoming.substring(h2 + 1) : "RELAYED");
        int hops = (h3 > h2) ? incoming.substring(h3 + 1).toInt() : 1;

        for (int i = 0; i < MAX_DTN_QUEUE; i++) {
            if (dtnQueue[i].active && dtnQueue[i].msgId.equalsIgnoreCase(msgId)) {
                dtnQueue[i].relayedAcked = true;
                dtnQueue[i].ackNodeId = peerId;
                dtnQueue[i].ackHops = hops;
                // Keep retrying slower until BACKEND_ACK arrives; give Node 2 room to send BACKEND_ACK
                dtnQueue[i].nextTxMs = millis() + 26000UL;
                globalNextLoRaTxMs = millis() + 4500UL;
                saveDtnSlotToNvs(i);

                bool isGatewayAck = (stage == "GATEWAY");
                Serial.printf("[MESH] Hop ACK for %s from %s (%s, %d hops)\n",
                              msgId.c_str(), peerId.c_str(), stage.c_str(), hops);
                setOledState(isGatewayAck ? "GW RECEIVED" : "RELAYED MESH",
                             peerId + " " + String(rssi) + "dB",
                             " SOS " + msgId + " ACCEPTED BY " + peerId + " ");

                sendBleNotify("#ACK#" + msgId +
                              (isGatewayAck ? "#NODE2_CONFIRMED#OK#" : "#RELAY_STORED#OK#") +
                              peerId + "#" + String(hops) + "#" + String(rssi));
                break;
            }
        }
        return;
    }

    // 3. Backend Cloud Delivery Confirmation: <LORA_BACKEND_ACK>#<msgId>#<gatewayId>#OK
    if (incoming.startsWith("<LORA_BACKEND_ACK>#")) {
        int h1 = incoming.indexOf('#', 19);
        String confirmedId = (h1 > 19) ? incoming.substring(19, h1) : incoming.substring(19);
        for (int i = 0; i < MAX_DTN_QUEUE; i++) {
            if (dtnQueue[i].active && dtnQueue[i].msgId.equalsIgnoreCase(confirmedId)) {
                dtnQueue[i].relayedAcked = true;
                dtnQueue[i].backendConfirmed = true;
                dtnQueue[i].active = false;
                saveDtnSlotToNvs(i);

                Serial.printf("[SORYNTH] Rescue backend delivery confirmed for %s!\n", confirmedId.c_str());
                setOledState("BACKEND OK!", "ID: " + confirmedId.substring(0, 9),
                             " RESCUE TEAM RECEIVED SOS " + confirmedId + "! ");
                sendBleNotify("#ACK#" + confirmedId + "#BACKEND_DELIVERED#OK");
                break;
            }
        }
    }
}

void processDtnLoop() {
    unsigned long now = millis();
    if ((long)(now - globalNextLoRaTxMs) < 0) return;
    static unsigned long rxDeferStartMs = 0;
    if (loraReady && !loraTxInProgress && isSx1278RxBusy()) {
        if (rxDeferStartMs == 0) rxDeferStartMs = now;
        if (now - rxDeferStartMs < 6000UL) {
            globalNextLoRaTxMs = now + 800UL;
            return;
        }
    }
    rxDeferStartMs = 0;

    // Pick ready slot with fewest txAttempts (fresh SOS first), newest createdMs on tie.
    int bestIdx = -1;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (!dtnQueue[i].active || dtnQueue[i].backendConfirmed) continue;
        if ((long)(now - dtnQueue[i].nextTxMs) < 0) continue;
        if (bestIdx < 0 ||
            dtnQueue[i].txAttempts < dtnQueue[bestIdx].txAttempts ||
            (dtnQueue[i].txAttempts == dtnQueue[bestIdx].txAttempts &&
             (long)(dtnQueue[i].createdMs - dtnQueue[bestIdx].createdMs) > 0)) {
            bestIdx = i;
        }
    }
    if (bestIdx >= 0) {
        transmitDtnItemOverLoRa(bestIdx);
    }
}

// ---------------------- PHYSICAL SOS BUTTON ------------------
void processButtons() {
    bool extPressed = (digitalRead(SOS_BTN_EXT_PIN) == LOW);
    bool bootPressed = (digitalRead(SOS_BTN_BOOT_PIN) == LOW);
    bool pressed = extPressed || bootPressed;
    unsigned long now = millis();

    if (pressed) {
        if (!btnTracking) {
            btnTracking = true;
            btnPressStartMs = now;
            btnTriggeredForHold = false;
        } else if (!btnTriggeredForHold) {
            unsigned long held = now - btnPressStartMs;
            int pct = min(100, (int)((held * 100UL) / SOS_HOLD_MS));
            if (held >= 120 && held < SOS_HOLD_MS) {
                setOledState("HOLD SOS " + String(pct) + "%", "Keep holding...", "");
            }
            if (held >= SOS_HOLD_MS && (now - lastButtonTriggerMs > 3000UL)) {
                btnTriggeredForHold = true;
                lastButtonTriggerMs = now;
                triggerHardwareSos("");
            }
        }
    } else if (btnTracking) {
        if (!btnTriggeredForHold && (now - btnPressStartMs > 120)) {
            setOledState(deviceConnected ? "BLE CONNECTED" : "STANDBY",
                         "Q:" + String(countPendingDtn()), "");
        }
        btnTracking = false;
        btnTriggeredForHold = false;
    }
}

// ---------------------- GPS NMEA PARSER ----------------------
double nmeaCoordToDecimal(const String &val, const String &hemi) {
    if (val.length() < 4) return 0.0;
    int dotPos = val.indexOf('.');
    if (dotPos < 2) return 0.0;
    int degDigits = dotPos - 2;
    double deg = val.substring(0, degDigits).toDouble();
    double mins = val.substring(degDigits).toDouble();
    double dec = deg + (mins / 60.0);
    if (hemi == "S" || hemi == "W") dec = -dec;
    return dec;
}

void parseNmeaSentence(const String &line) {
    if (!line.startsWith("$GPRMC") && !line.startsWith("$GNRMC") &&
        !line.startsWith("$GPGGA") && !line.startsWith("$GNGGA")) {
        return;
    }

    // Split by comma
    String fields[16];
    int fIdx = 0;
    int start = 0;
    for (int i = 0; i <= (int)line.length() && fIdx < 16; i++) {
        if (i == (int)line.length() || line[i] == ',') {
            fields[fIdx++] = line.substring(start, i);
            start = i + 1;
        }
    }

    if ((line.startsWith("$GPRMC") || line.startsWith("$GNRMC")) && fIdx >= 7) {
        if (fields[2] == "A") {
            double lat = nmeaCoordToDecimal(fields[3], fields[4]);
            double lng = nmeaCoordToDecimal(fields[5], fields[6]);
            if (lat != 0.0 || lng != 0.0) {
                hasGnssFix = true;
                gnssLat = lat;
                gnssLng = lng;
                gnssAcc = 8.0;
                lastGnssFixMs = millis();
            }
        }
    } else if ((line.startsWith("$GPGGA") || line.startsWith("$GNGGA")) && fIdx >= 9) {
        int fixQuality = fields[6].toInt();
        if (fixQuality > 0) {
            double lat = nmeaCoordToDecimal(fields[2], fields[3]);
            double lng = nmeaCoordToDecimal(fields[4], fields[5]);
            double hdop = fields[8].length() > 0 ? fields[8].toDouble() : 2.0;
            if (lat != 0.0 || lng != 0.0) {
                hasGnssFix = true;
                gnssLat = lat;
                gnssLng = lng;
                gnssAcc = hdop * 5.0;
                lastGnssFixMs = millis();
            }
        }
    }
}

void processGpsStream() {
    while (gpsSerial.available()) {
        char c = (char)gpsSerial.read();
        if (c == '\n') {
            nmeaLine.trim();
            if (nmeaLine.length() > 10) parseNmeaSentence(nmeaLine);
            nmeaLine = "";
        } else if (c != '\r' && nmeaLine.length() < 120) {
            nmeaLine += c;
        }
    }
}

// ---------------------- SERIAL COMMANDS ----------------------
void processSerialCommands() {
    if (!Serial.available()) return;
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    if (cmd.length() == 0) return;

    if (cmd.equalsIgnoreCase("SOS")) {
        triggerHardwareSos("");
    } else if (cmd.startsWith("SOS:")) {
        triggerHardwareSos(cmd.substring(4));
    } else if (cmd.startsWith("LOC:")) {
        String coords = cmd.substring(4);
        int comma = coords.indexOf(',');
        if (comma > 0) {
            double lat = coords.substring(0, comma).toDouble();
            double lng = coords.substring(comma + 1).toDouble();
            cachePhoneGpsIfChanged(lat, lng, 10.0);
        }
    } else if (cmd.equalsIgnoreCase("CLEAR_QUEUE")) {
        for (int i = 0; i < MAX_DTN_QUEUE; i++) dtnQueue[i].active = false;
        saveDtnQueueToNvs();
        setOledState("QUEUE CLEARED", "Q:0", "");
        Serial.println(F("[DTN] Cleared all pending SOS items."));
    } else if (cmd.equalsIgnoreCase("STATUS")) {
        Serial.println(F("\n--- SORYNTH NODE 1 STATUS ---"));
        Serial.println("  Node ID    : " + myNodeId);
        Serial.println("  Reset Rsn  : " + String(resetReasonText(esp_reset_reason())));
        Serial.printf ("  Heap Free  : %u bytes\n", ESP.getFreeHeap());
        Serial.println("  BLE Conn   : " + String(deviceConnected ? "CONNECTED" : "ADVERTISING"));
        Serial.println("  LoRa Radio : " + String(loraReady ? "OK (433MHz SF12 BW125 CR4/8 +20dBm)" : "FAILED"));
        Serial.println("  GNSS Fix   : " + String(hasGnssFix ? String(gnssLat, 6) + "," + String(gnssLng, 6) : "NONE"));
        Serial.println("  Cached GPS : " + String(hasCachedPhoneGps ? String(cachedLat, 6) + "," + String(cachedLng, 6) : "NONE"));
        Serial.println("  Last Peer  : " + (lastNeighborId.length() > 0 ? lastNeighborId + " (" + String(lastNeighborRssi) + " dBm)" : "NONE"));
        Serial.println("  DTN Pending: " + String(countPendingDtn()));
        Serial.println(F("-----------------------------\n"));
    }
}

// ---------------------- CRC16-IBM ----------------------------
uint16_t calculateCrc16(const uint8_t *data, size_t length) {
    uint16_t crc = 0xFFFF;
    if (data == nullptr) return crc;
    for (size_t i = 0; i < length; i++) {
        crc ^= (uint8_t)data[i];
        for (uint8_t j = 0; j < 8; j++) {
            crc = (crc & 0x0001) ? ((crc >> 1) ^ 0xA001) : (crc >> 1);
        }
    }
    return crc;
}

bool verifyCrc16() {
    const char *t1 = "123456789";
    const char *t2 = "SORYNTH";
    return calculateCrc16((const uint8_t *)t1, 9) == 0x4B37 &&
           calculateCrc16((const uint8_t *)t2, 7) == 0x8B83;
}

// ---------------------- SETUP --------------------------------
void setup() {
    Serial.begin(115200);
    delay(800);

    uint64_t mac = ESP.getEfuseMac();
    char idBuf[12];
    snprintf(idBuf, sizeof(idBuf), "N1_%04X", (uint16_t)(mac & 0xFFFF));
    myNodeId = String(idBuf);
    randomSeed((uint32_t)(mac ^ micros()));

    Serial.println(F("\n=================================================="));
    Serial.println(F("  SORYNTH NODE 1 - SOS BUTTON + BLE + LORA DTN    "));
    Serial.println(F("=================================================="));
    Serial.println("  Node ID      : " + myNodeId);
    Serial.println("  Reset Reason : " + String(resetReasonText(esp_reset_reason())));

    pinMode(STATUS_LED, OUTPUT);
    digitalWrite(STATUS_LED, LOW);
    pinMode(SOS_BTN_EXT_PIN, INPUT_PULLUP);
    pinMode(SOS_BTN_BOOT_PIN, INPUT_PULLUP);

    Serial.printf("[CRC16] Self-test: %s\n", verifyCrc16() ? "PASSED" : "FAILED");

    dtnPrefs.begin("sorynth_n1_dtn", false);
    gpsPrefs.begin("sorynth_n1_gps", false);
    if (gpsPrefs.getBool("valid", false)) {
        cachedLat = gpsPrefs.getDouble("lat", 0.0);
        cachedLng = gpsPrefs.getDouble("lng", 0.0);
        cachedAcc = gpsPrefs.getDouble("acc", 0.0);
        hasCachedPhoneGps = (cachedLat != 0.0 || cachedLng != 0.0);
    }

    gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);

    // 1. OLED
    Wire.begin(OLED_SDA, OLED_SCL);
    Wire.setClock(400000);
    if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C) || display.begin(SSD1306_SWITCHCAPVCC, 0x3D)) {
        oledAvailable = true;
        display.setRotation(0);
        display.setTextColor(SSD1306_WHITE);
        display.setTextWrap(false);
        display.clearDisplay();
        display.setTextSize(2);
        display.setCursor(18, 12);
        display.println(F("SORYNTH"));
        display.setTextSize(1);
        display.setCursor(16, 38);
        display.println("NODE 1: " + myNodeId);
        display.drawRect(0, 0, 128, 64, SSD1306_WHITE);
        display.display();
        delay(900);
        Serial.println(F("[OLED] Initialized on SDA=21, SCL=22."));
    } else {
        Serial.println(F("[OLED] Not detected; running headless."));
    }

    // 2. LoRa SX1278
    SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_CS);
    LoRa.setPins(LORA_CS, LORA_RST, LORA_DIO0);
    if (!LoRa.begin(LORA_BAND)) {
        Serial.println(F("[LORA] Init FAILED! Check wiring."));
        setOledState("LORA FAILED", "Check SX1278", " LORA INIT FAILED ");
    } else {
        loraReady = true;
        LoRa.setTxPower(LORA_TX_POWER);       // +20 dBm PA_BOOST + 140mA OCP
        LoRa.setSignalBandwidth(LORA_BW);     // 125 kHz
        LoRa.setSpreadingFactor(LORA_SF);     // SF12 + LowDataRateOptimize
        LoRa.setCodingRate4(LORA_CR);         // CR 4/8 max FEC
        LoRa.setPreambleLength(LORA_PREAMBLE);// 12 symbols weak-signal sync
        LoRa.setSyncWord(LORA_SYNC_WORD);
        LoRa.enableCrc();
        // Extend SX1278 RegSymbTimeout to 1023 symbols (~33.5s at SF12) for resilient RX_SINGLE lock
        writeSx1278Reg(0x1E, readSx1278Reg(0x1E) | 0x03);
        writeSx1278Reg(0x1F, 0xFF);
        LoRa.parsePacket();
        Serial.println(F("[LORA] SX1278 433 MHz MAX-RANGE ready (SF12, BW125, CR4/8, +20dBm, Pre12, CRC ON)."));
    }

    // 3. Load persisted DTN SOS queue
    loadDtnQueueFromNvs();

    // 4. BLE GATT Server
    BLEDevice::init("SORYNTH-NODE1");
    BLEDevice::setMTU(247);
    pServer = BLEDevice::createServer();
    pServer->setCallbacks(new MyServerCallbacks());

    BLEService *pService = pServer->createService(SERVICE_UUID);
    pTxCharacteristic = pService->createCharacteristic(
        CHARACTERISTIC_TX_UUID,
        BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ
    );
    pTxCharacteristic->addDescriptor(new BLE2902());

    pRxCharacteristic = pService->createCharacteristic(
        CHARACTERISTIC_RX_UUID,
        BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR
    );
    pRxCharacteristic->setCallbacks(new MyRxCallbacks());

    pService->start();
    BLEAdvertising *pAdvertising = BLEDevice::getAdvertising();
    // Split flags + 128-bit Service UUID (21B <= 31B cap) from device name in Scan Response
    BLEAdvertisementData advData;
    advData.setFlags(ESP_BLE_ADV_FLAG_GEN_DISC | ESP_BLE_ADV_FLAG_BREDR_NOT_SPT);
    advData.setCompleteServices(BLEUUID(SERVICE_UUID));
    pAdvertising->setAdvertisementData(advData);

    BLEAdvertisementData scanRespData;
    scanRespData.setName("SORYNTH-NODE1");
    scanRespData.addTxPower();
    pAdvertising->setScanResponseData(scanRespData);

    pAdvertising->setScanResponse(true);
    pAdvertising->setMinInterval(0x20);
    pAdvertising->setMaxInterval(0x40);
    BLEDevice::startAdvertising();

    Serial.printf("[BLE] GATT Advertising as 'SORYNTH-NODE1' (FreeHeap=%u)\n", ESP.getFreeHeap());
    Serial.println(F("[BTN] Hold GPIO0 (BOOT) or GPIO4 >= 1.0s, or type 'SOS' in Serial."));
}

// ---------------------- LOOP ---------------------------------
void loop() {
    // 0. Watchdog against stuck Bluedroid connected state after abrupt RF drop
    if (deviceConnected && pServer != nullptr && pServer->getConnectedCount() == 0) {
        deviceConnected = false;
        digitalWrite(STATUS_LED, LOW);
        resetReassemblyBuffer();
    }

    // 0b. Watchdog against orphaned OS GATT handles held idle with no BLE traffic
    if (deviceConnected && pServer != nullptr && expectedChunks == 0 && !loraTxInProgress &&
        (millis() - lastBleActivityMs > BLE_IDLE_RELEASE_MS)) {
        Serial.println(F("[BLE] Idle BLE link watchdog releasing stale GATT handle for advertising..."));
        lastBleActivityMs = millis();
        pServer->disconnect(pServer->getConnId());
    }

    // 1. Safe BLE advertising restart on disconnect
    if (!deviceConnected && oldDeviceConnected) {
        if (millis() - lastBleAdvActionMs > 200) {
            lastBleAdvActionMs = millis();
            BLEDevice::startAdvertising();
            Serial.println(F("[BLE] Restarted advertising."));
            oldDeviceConnected = deviceConnected;
        }
    }
    if (deviceConnected && !oldDeviceConnected) {
        oldDeviceConnected = deviceConnected;
        resetReassemblyBuffer();
    }

    // 2. Drain thread-safe BLE connect/disconnect & chunk/LOC ring onto main loop
    processPendingBleEvents();
    flushDeferredNvsWrites();

    // 3. Listen for incoming LoRa beacons / hop ACKs / backend ACKs
    pollLoRaRadio();

    // 4. Handle physical SOS button & Serial commands & GNSS
    processButtons();
    processSerialCommands();
    processGpsStream();

    // 5. Process DTN Store-Carry-Forward queue only when BLE & LoRa TX are idle
    if (expectedChunks == 0 && !loraTxInProgress) {
        processDtnLoop();
        pollLoRaRadio();
    }

    // 6. Check BLE chunk reassembly timeout
    if (expectedChunks > 0 && (millis() - lastChunkTimestamp > REASSEMBLY_TIMEOUT_MS)) {
        resetReassemblyBuffer();
        setOledState("RX TIMEOUT", "Q:" + String(countPendingDtn()), "");
    }

    // 7. Smooth OLED update (~80ms avoids blocking LoRa/BLE during chunk bursts)
    if (expectedChunks == 0 && (oledDirty || (millis() - lastOledUpdate >= 80))) {
        lastOledUpdate = millis();
        updateOledDisplay();
    }
}
