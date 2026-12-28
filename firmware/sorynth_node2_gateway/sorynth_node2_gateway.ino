/*
 * ==============================================================================
 * SORYNTH - Emergency SOS Mesh Communication System
 * NODE 2: LoRa SX1278 Gateway + DTN NVS Queue + Direct Supabase HTTPS Uplink
 *         + BLE Relay Phone Handoff + Neighbor Discovery Beacon + OLED
 * ==============================================================================
 * Hardware (ESP32 DevKit V1 + RA-02 SX1278 + SSD1306 I2C OLED):
 *   LoRa RA-02 SX1278: SCK=18, MISO=19, MOSI=23, CS=5, RST=14, DIO0=26
 *   OLED SSD1306 I2C : SDA=21, SCL=22
 *   Status LED       : GPIO 2
 *
 * Serial Monitor Runtime Configuration (115200 baud):
 *   - WIFI:YourSSID,YourPassword
 *   - WIFI:YourSSID,YourPassword,https://... (optional custom URL override)
 *   - URL:https://...                        (or RESET_URL for Supabase RPC)
 *   - GW:GATEWAY_ID,GATEWAY_TOKEN            (optional per-gateway relay_logs auth)
 *   - TEST_SOS                               (queue local gateway test probe)
 *   - CLEAR_QUEUE                            (clear pending DTN queue)
 *   - STATUS                                 (print Wi-Fi, Supabase, DTN status)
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
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <BLEScan.h>
#include <BLEAdvertisedDevice.h>

// ---------------------- PIN DEFINITIONS ----------------------
#define LORA_SCK       18
#define LORA_MISO      19
#define LORA_MOSI      23
#define LORA_CS        5
#define LORA_RST       14
#define LORA_DIO0      26
#define STATUS_LED     2

#define OLED_SDA       21
#define OLED_SCL       22
#define SCREEN_WIDTH   128
#define SCREEN_HEIGHT  64

// ---------------------- LORA CONFIGURATION (MAX RANGE) -------
#define LORA_BAND      433E6
#define LORA_SF        12      // Max spreading factor (-137 dBm sensitivity)
#define LORA_BW        125E3   // 125 kHz crystal-safe narrow bandwidth
#define LORA_CR        8       // 4/8 maximum forward error correction
#define LORA_TX_POWER  20      // +20 dBm (100 mW) High-Power PA_BOOST DAC
#define LORA_PREAMBLE  12      // Extended preamble for weak-signal sync
#define LORA_SYNC_WORD 0x12    // Private SORYNTH mesh sync word

// ---------------------- SUPABASE & WI-FI DEFAULTS ------------
const char *DEFAULT_WIFI_SSID      = "RescueNetwork_Base";
const char *DEFAULT_WIFI_PASS      = "EmergencyRelief2026";
const char *DEFAULT_SUPABASE_URL   = "https://pmkwudzlyvaegwmugmoy.supabase.co";
const char *DEFAULT_SUPABASE_ANON  = "sb_publishable_g9JmugniAZgkgz4LSKgRHg_cEsJsnpD";

String wifiSsid;
String wifiPass;
String backendUrl; // Empty or Supabase URL => uses Supabase RPC /rest/v1/rpc/submit_sos_alert
String gatewayId;
String gatewayToken;
Preferences cfgPrefs;
Preferences dtnPrefs;

// ---------------------- BLE RELAY DEFINITIONS ----------------
#define SERVICE_UUID           "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_RX_UUID "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_TX_UUID "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"

BLEServer *pServer = nullptr;
BLECharacteristic *pTxCharacteristic = nullptr;
BLECharacteristic *pRxCharacteristic = nullptr;
volatile bool relayPhoneConnected = false;
bool oldRelayPhoneConnected = false;

// ---------------------- OLED DISPLAY STATE -------------------
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
bool oledAvailable = false;
String oledStatus = "GATEWAY READY";
String oledInfo = "WiFi:WAIT Q:0";
String oledTicker = " SORYNTH RESCUE GATEWAY NODE 2 - MONITORING 433MHz ";
int16_t oledScrollX = SCREEN_WIDTH;
unsigned long lastOledUpdate = 0;
unsigned long lastWifiCheck = 0;
bool oldWifiConnected = false;
volatile bool oledDirty = true;
int lastPacketRssi = 0;
float lastPacketSnr = 0.0;

// ---------------------- DTN STORE-AND-FORWARD QUEUE ----------
#define MAX_QUEUE_SIZE 10
#define DEDUPLICATION_CACHE_SIZE 32

struct DtnMessage {
    bool active;
    String messageId;
    int hopCount;
    String originNodeId;
    String relayPathCsv;
    String payloadJson;
    int rssi;
    float snr;
    bool delivered;
    unsigned long timestamp;
    unsigned long lastRelayAttempt;
    unsigned long lastWifiAttempt;
};

DtnMessage dtnQueue[MAX_QUEUE_SIZE];
String seenMessageIds[DEDUPLICATION_CACHE_SIZE];
int seenCacheIndex = 0;

String myNodeId = "";
bool loraReady = false;
unsigned long nextBeaconMs = 0;

bool autoWifiScanActive = false;
bool allowOpenWifi = false; // Opt-in via OPEN_WIFI:ON to avoid rogue APs / captive portals
unsigned long nextWifiSearchMs = 0;
unsigned long nextBleSearchMs = 0;

portMUX_TYPE gwMux = portMUX_INITIALIZER_UNLOCKED;
volatile bool pendingBleRelayAck = false;
String pendingBleRelayAckId = "";

// ---------------------- FORWARD DECLARATIONS -----------------
void setOledState(const String &status, const String &info, const String &ticker);
void updateOledDisplay();
String buildGatewayInfoLine();
int countPendingQueue();
void saveDtnQueueToNvs();
void loadDtnQueueFromNvs();
void handleIncomingLoRaPacket(const String &packet, int rssi, float snr);
void sendLoRaPacket(const String &pkt);
void sendLoRaAck(const String &msgId, int hops);
void sendLoRaBackendAck(const String &msgId);
bool isDuplicate(const String &msgId);
void recordSeen(const String &msgId);
void queueDtnMessage(const String &msgId, int hopCount, const String &originId,
                     const String &pathCsv, const String &payload, int rssi, float snr);
void processDtnQueue();
bool forwardViaWiFi(const DtnMessage &msg);
bool postToSupabaseRpc(const DtnMessage &msg);
void postRelayTelemetryToSupabase(const String &emergencyUuid, const DtnMessage &msg);
void forwardViaBleRelay(const DtnMessage &msg);
void handleSerialCommands();
void pollGatewayLoRa();
static uint16_t gwCrc16Ibm(const uint8_t *data, size_t len);
String jsonEscape(const String &input);
String extractJsonString(const String &json, const char *key);
double extractJsonDouble(const String &json, const char *key, double fallback);
int extractJsonInt(const String &json, const char *key, int fallback);

// ---------------------- JSON HELPERS -------------------------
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

// ---------------------- OLED & STATUS HELPERS ----------------
int countPendingQueue() {
    int c = 0;
    for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
        if (dtnQueue[i].active && !dtnQueue[i].delivered) c++;
    }
    return c;
}

void setOledState(const String &status, const String &info, const String &ticker) {
    oledStatus = status;
    if (info.length() > 0) oledInfo = info;
    if (ticker.length() > 0 && ticker != oledTicker) {
        oledTicker = ticker;
        oledScrollX = SCREEN_WIDTH;
    }
    oledDirty = true;
}

String buildGatewayInfoLine() {
    String wifiState = (WiFi.status() == WL_CONNECTED) ? "WiFi:OK" : "WiFi:OFF";
    String info = wifiState + " Q:" + String(countPendingQueue());
    if (lastPacketRssi != 0) {
        info += " " + String(lastPacketRssi) + "dB";
    }
    return info;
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
    display.print(F("N2"));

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

// ---------------------- BLE RELAY SERVER ---------------------
#define GW_BLE_RING_SZ  8
#define GW_BLE_FRAME_SZ 256
#define DONE_CACHE_SZ   12

struct GwBleRxSlot {
    uint16_t len;
    char data[GW_BLE_FRAME_SZ];
};

GwBleRxSlot gwBleRing[GW_BLE_RING_SZ];
volatile uint8_t gwBleHead = 0;
volatile uint8_t gwBleTail = 0;
volatile int8_t pendingGwBleConnEvent = 0;
unsigned long relayPhoneConnectedAtMs = 0;
String doneMessageIds[DONE_CACHE_SZ];
int doneCacheIdx = 0;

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

void saveDoneCacheToNvs() {
    for (int i = 0; i < DONE_CACHE_SZ; i++) {
        String key = "dn_" + String(i);
        if (doneMessageIds[i].length() > 0) {
            cfgPrefs.putString(key.c_str(), doneMessageIds[i]);
        }
    }
}

void loadDoneCacheFromNvs() {
    for (int i = 0; i < DONE_CACHE_SZ; i++) {
        String key = "dn_" + String(i);
        doneMessageIds[i] = cfgPrefs.getString(key.c_str(), "");
    }
}

bool isDoneCached(const String &msgId) {
    for (int i = 0; i < DONE_CACHE_SZ; i++) {
        if (doneMessageIds[i].equalsIgnoreCase(msgId)) return true;
    }
    return false;
}

void recordDoneId(const String &msgId) {
    if (msgId.length() == 0 || isDoneCached(msgId)) return;
    doneMessageIds[doneCacheIdx] = msgId;
    cfgPrefs.putString(("dn_" + String(doneCacheIdx)).c_str(), msgId);
    doneCacheIdx = (doneCacheIdx + 1) % DONE_CACHE_SZ;
}

void saveDtnSlotToNvs(int i) {
    if (i < 0 || i >= MAX_QUEUE_SIZE) return;
    String p = "g" + String(i) + "_";
    if (dtnQueue[i].active && !dtnQueue[i].delivered) {
        dtnPrefs.putBool((p + "a").c_str(), true);
        dtnPrefs.putString((p + "id").c_str(), dtnQueue[i].messageId);
        dtnPrefs.putInt((p + "hp").c_str(), dtnQueue[i].hopCount);
        dtnPrefs.putString((p + "or").c_str(), dtnQueue[i].originNodeId);
        dtnPrefs.putString((p + "pt").c_str(), dtnQueue[i].relayPathCsv);
        dtnPrefs.putString((p + "js").c_str(), dtnQueue[i].payloadJson);
        dtnPrefs.putInt((p + "rs").c_str(), dtnQueue[i].rssi);
        dtnPrefs.putFloat((p + "sn").c_str(), dtnQueue[i].snr);
    } else {
        dtnPrefs.putBool((p + "a").c_str(), false);
    }
}

class RelayServerCallbacks : public BLEServerCallbacks {
    void onConnect(BLEServer *server) override {
        relayPhoneConnected = true;
        digitalWrite(STATUS_LED, HIGH);
        portENTER_CRITICAL(&gwMux);
        pendingGwBleConnEvent = 1;
        portEXIT_CRITICAL(&gwMux);
    }

    void onDisconnect(BLEServer *server) override {
        relayPhoneConnected = false;
        digitalWrite(STATUS_LED, LOW);
        portENTER_CRITICAL(&gwMux);
        pendingGwBleConnEvent = -1;
        portEXIT_CRITICAL(&gwMux);
        // Advertising restart is performed strictly in loop() (never inside BTC_TASK).
    }
};

class RelayRxCallbacks : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic *characteristic) override {
        uint8_t *rawData = characteristic->getData();
        size_t rawLen = characteristic->getLength();
        if (rawData == nullptr || rawLen == 0) return;
        size_t copyLen = (rawLen < (GW_BLE_FRAME_SZ - 1)) ? rawLen : (GW_BLE_FRAME_SZ - 1);

        portENTER_CRITICAL(&gwMux);
        uint8_t nextHead = (uint8_t)((gwBleHead + 1) % GW_BLE_RING_SZ);
        if (nextHead != gwBleTail) {
            memcpy(gwBleRing[gwBleHead].data, rawData, copyLen);
            gwBleRing[gwBleHead].data[copyLen] = '\0';
            gwBleRing[gwBleHead].len = (uint16_t)copyLen;
            gwBleHead = nextHead;
        }
        portEXIT_CRITICAL(&gwMux);
    }
};

// ---------------------- NVS DTN PERSISTENCE ------------------
void saveDtnQueueToNvs() {
    for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
        saveDtnSlotToNvs(i);
    }
}

void loadDtnQueueFromNvs() {
    int loaded = 0;
    for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
        String p = "g" + String(i) + "_";
        if (dtnPrefs.getBool((p + "a").c_str(), false)) {
            dtnQueue[i].active = true;
            dtnQueue[i].messageId = dtnPrefs.getString((p + "id").c_str(), "");
            dtnQueue[i].hopCount = dtnPrefs.getInt((p + "hp").c_str(), 1);
            dtnQueue[i].originNodeId = dtnPrefs.getString((p + "or").c_str(), "");
            dtnQueue[i].relayPathCsv = dtnPrefs.getString((p + "pt").c_str(), "");
            dtnQueue[i].payloadJson = dtnPrefs.getString((p + "js").c_str(), "");
            dtnQueue[i].rssi = dtnPrefs.getInt((p + "rs").c_str(), -80);
            dtnQueue[i].snr = dtnPrefs.getFloat((p + "sn").c_str(), 7.0);
            dtnQueue[i].delivered = false;
            dtnQueue[i].timestamp = millis();
            dtnQueue[i].lastRelayAttempt = 0;
            dtnQueue[i].lastWifiAttempt = 0;
            if (dtnQueue[i].messageId.length() > 0 && dtnQueue[i].payloadJson.length() > 0) {
                recordSeen(dtnQueue[i].messageId);
                loaded++;
            } else {
                dtnQueue[i].active = false;
            }
        }
    }
    if (loaded > 0) {
        Serial.printf("[DTN] Restored %d pending gateway SOS item(s) from NVS.\n", loaded);
    }
}

// ---------------------- LORA HELPERS -------------------------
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
    return (readSx1278Reg(0x01) & 0x07) == 0x03;
}

bool isSx1278RxBusy() {
    // Require both RxOnGoing (0x04) and HeaderInfoValid (0x08) so ambient 433MHz
    // preamble noise does not block beacons/ACKs indefinitely.
    return (readSx1278Reg(0x18) & 0x0C) == 0x0C;
}

void sendLoRaPacket(const String &pkt) {
    if (!loraReady) return;
    digitalWrite(STATUS_LED, HIGH);
    LoRa.idle();
    LoRa.beginPacket();
    LoRa.print(pkt);
    LoRa.endPacket(true); // Non-blocking TX keeps BLE Relay, OLED, & Serial alive at SF12
    delay(2);
    unsigned long txStart = millis();
    while ((millis() - txStart < 15000UL) &&
           ((millis() - txStart < 50UL) || isSx1278Transmitting())) {
        processGatewayBleEvents();
        handleSerialCommands();
        if (millis() - lastOledUpdate >= 100) {
            lastOledUpdate = millis();
            updateOledDisplay();
        }
        delay(10);
    }
    if (millis() - txStart >= 15000UL) {
        LoRa.idle();
    }
    // Re-arm RX immediately in LoRa 0.8.0 RX_SINGLE state (avoids RX_CONTINUOUS->RX_SINGLE thrash)
    LoRa.parsePacket();
    digitalWrite(STATUS_LED, relayPhoneConnected ? HIGH : LOW);
}

void sendLoRaAck(const String &msgId, int hops) {
    delay(60);
    String ackPacket = "<LORA_ACK>#" + msgId + "#" + myNodeId + "#GATEWAY#" + String(hops);
    Serial.print(F("[LoRa TX ACK] "));
    Serial.println(ackPacket);
    sendLoRaPacket(ackPacket);
}

void sendLoRaBackendAck(const String &msgId) {
    delay(60);
    String ackPacket = "<LORA_BACKEND_ACK>#" + msgId + "#" + myNodeId + "#OK";
    Serial.print(F("[LoRa TX BACKEND ACK] "));
    Serial.println(ackPacket);
    sendLoRaPacket(ackPacket);
    delay(120);
    sendLoRaPacket(ackPacket); // Dual broadcast for RF reliability
}

bool isDuplicate(const String &msgId) {
    if (isDoneCached(msgId)) return true;
    for (int i = 0; i < DEDUPLICATION_CACHE_SIZE; i++) {
        if (seenMessageIds[i].equalsIgnoreCase(msgId)) return true;
    }
    return false;
}

void recordSeen(const String &msgId) {
    seenMessageIds[seenCacheIndex] = msgId;
    seenCacheIndex = (seenCacheIndex + 1) % DEDUPLICATION_CACHE_SIZE;
}

void queueDtnMessage(const String &msgId, int hopCount, const String &originId,
                     const String &pathCsv, const String &payload, int rssi, float snr) {
    int slot = -1;
    for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
        if (!dtnQueue[i].active || dtnQueue[i].delivered) {
            slot = i;
            break;
        }
    }
    if (slot < 0) {
        // Evict oldest queued message instead of always overwriting slot 0.
        slot = 0;
        unsigned long oldest = dtnQueue[0].timestamp;
        for (int i = 1; i < MAX_QUEUE_SIZE; i++) {
            if (dtnQueue[i].timestamp < oldest) {
                oldest = dtnQueue[i].timestamp;
                slot = i;
            }
        }
        Serial.printf("[DTN Queue] Full; overwriting oldest entry (slot %d).\n", slot);
    }

    String fullPath = pathCsv;
    if (fullPath != myNodeId && !fullPath.endsWith("," + myNodeId)) {
        if (fullPath.length() > 0) fullPath += ",";
        fullPath += myNodeId;
    }

    dtnQueue[slot].active = true;
    dtnQueue[slot].messageId = msgId;
    dtnQueue[slot].hopCount = hopCount;
    dtnQueue[slot].originNodeId = originId;
    dtnQueue[slot].relayPathCsv = fullPath;
    dtnQueue[slot].payloadJson = payload;
    dtnQueue[slot].rssi = rssi;
    dtnQueue[slot].snr = snr;
    dtnQueue[slot].delivered = false;
    dtnQueue[slot].timestamp = millis();
    dtnQueue[slot].lastRelayAttempt = 0;
    dtnQueue[slot].lastWifiAttempt = 0;

    saveDtnSlotToNvs(slot);
    Serial.printf("[DTN Queue] Queued %s (hops=%d, path=%s). Pending=%d\n",
                  msgId.c_str(), hopCount, fullPath.c_str(), countPendingQueue());
}

void handleIncomingLoRaPacket(const String &packet, int rssi, float snr) {
    String msgId = "";
    int hopCount = 1;
    String originId = "N1";
    String pathCsv = "";
    String payload = "";

    if (packet.startsWith("<LORA_SOS2>#")) {
        int p1 = packet.indexOf('#', 12);
        int p2 = (p1 > 0) ? packet.indexOf('#', p1 + 1) : -1;
        int p3 = (p2 > 0) ? packet.indexOf('#', p2 + 1) : -1;
        int p4 = (p3 > 0) ? packet.indexOf('#', p3 + 1) : -1;
        int p5 = (p4 > 0) ? packet.indexOf('#', p4 + 1) : -1;
        if (p5 < 0) return;
        msgId = packet.substring(12, p1);
        hopCount = packet.substring(p1 + 1, p2).toInt();
        // p2..p3 is ttl
        originId = packet.substring(p3 + 1, p4);
        pathCsv = packet.substring(p4 + 1, p5);
        payload = packet.substring(p5 + 1);
    } else if (packet.startsWith("<LORA_SOS>#")) {
        int p1 = packet.indexOf('#', 11);
        int p2 = (p1 > 0) ? packet.indexOf('#', p1 + 1) : -1;
        if (p2 < 0) return;
        msgId = packet.substring(11, p1);
        hopCount = packet.substring(p1 + 1, p2).toInt();
        payload = packet.substring(p2 + 1);
        pathCsv = "NODE1";
    } else {
        return;
    }

    lastPacketRssi = rssi;
    lastPacketSnr = snr;
    // Defer next periodic beacon so SF12 SOS/ACK follow-ups stay collision-free
    unsigned long minBeaconDelay = millis() + 14000UL;
    if ((long)(minBeaconDelay - nextBeaconMs) > 0) {
        nextBeaconMs = minBeaconDelay;
    }

    if (isDuplicate(msgId)) {
        bool stillPending = false;
        for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
            if (dtnQueue[i].active && !dtnQueue[i].delivered && dtnQueue[i].messageId.equalsIgnoreCase(msgId)) {
                stillPending = true;
                break;
            }
        }
        if (stillPending) {
            sendLoRaAck(msgId, hopCount);
        } else {
            // Already delivered previously! Send single backend ACK without long dual-ACK deafness.
            delay(120);
            String ackPacket = "<LORA_BACKEND_ACK>#" + msgId + "#" + myNodeId + "#OK";
            Serial.print(F("[LoRa TX BACKEND ACK (DUP)] "));
            Serial.println(ackPacket);
            sendLoRaPacket(ackPacket);
        }
        Serial.println("[DTN] Duplicate SOS ignored (ACK re-sent): " + msgId);
        return;
    }

    // Immediate LoRa link ACK back to sender/relay for newly accepted SOS
    sendLoRaAck(msgId, hopCount);

    recordSeen(msgId);

    String victim = extractJsonString(payload, "victim_name");
    if (victim.length() == 0) victim = extractJsonString(payload, "n");
    if (victim.length() == 0) victim = "Victim";

    String msgText = extractJsonString(payload, "message");
    if (msgText.length() == 0) msgText = extractJsonString(payload, "m");
    if (msgText.length() == 0) msgText = "SOS Alert";

    Serial.println(F("[SORYNTH] New LoRa SOS accepted by Gateway!"));
    Serial.printf("  ID=%s  Hops=%d  RSSI=%d dBm  SNR=%.1f dB\n", msgId.c_str(), hopCount, rssi, snr);

    queueDtnMessage(msgId, hopCount, originId, pathCsv, payload, rssi, snr);
    setOledState("SOS RECEIVED!", buildGatewayInfoLine(), " SOS [" + victim + "]: " + msgText + " ");
}

// ---------------------- SUPABASE / HTTP UPLINK ---------------
String buildRelayPathJsonArray(const String &pathCsv) {
    String arr = "[";
    int start = 0;
    bool first = true;
    while (start < (int)pathCsv.length()) {
        int comma = pathCsv.indexOf(',', start);
        String tok = (comma < 0) ? pathCsv.substring(start) : pathCsv.substring(start, comma);
        tok.trim();
        if (tok.length() > 0) {
            if (!first) arr += ",";
            arr += "\"" + jsonEscape(tok) + "\"";
            first = false;
        }
        if (comma < 0) break;
        start = comma + 1;
    }
    arr += "]";
    return arr;
}

bool postToSupabaseRpc(const DtnMessage &msg) {
    String p = msg.payloadJson;
    String eType = extractJsonString(p, "emergency_type");
    if (eType.length() == 0) eType = extractJsonString(p, "t");
    if (eType.length() == 0) eType = "OTHER";

    String senderName = extractJsonString(p, "victim_name");
    if (senderName.length() == 0) senderName = extractJsonString(p, "sender_name");
    if (senderName.length() == 0) senderName = extractJsonString(p, "n");
    if (senderName.length() == 0) senderName = "LoRa Civilian";

    String senderPhone = extractJsonString(p, "phone");
    if (senderPhone.length() == 0) senderPhone = extractJsonString(p, "p");

    String customMsg = extractJsonString(p, "message");
    if (customMsg.length() == 0) customMsg = extractJsonString(p, "m");
    if (customMsg.length() == 0) customMsg = "Emergency SOS via LoRa Mesh";

    double lat = extractJsonDouble(p, "latitude", 999.0);
    if (lat > 90.0) lat = extractJsonDouble(p, "lat", 0.0);
    double lng = extractJsonDouble(p, "longitude", 999.0);
    if (lng > 180.0) lng = extractJsonDouble(p, "lng", 0.0);
    double acc = extractJsonDouble(p, "accuracy", -1.0);
    if (acc < 0.0) acc = extractJsonDouble(p, "acc", 0.0);

    String commMethod = (msg.hopCount > 1) ? "LORA_RELAY" : "BLUETOOTH_LORA";
    String relayPathArr = buildRelayPathJsonArray(msg.relayPathCsv);

    String rpcBody = "{";
    rpcBody += "\"p_emergency_code\":\"" + jsonEscape(msg.messageId) + "\",";
    rpcBody += "\"p_sender_name\":\"" + jsonEscape(senderName) + "\",";
    if (senderPhone.length() > 0) {
        rpcBody += "\"p_sender_phone\":\"" + jsonEscape(senderPhone) + "\",";
    } else {
        rpcBody += "\"p_sender_phone\":null,";
    }
    rpcBody += "\"p_emergency_type\":\"" + jsonEscape(eType) + "\",";
    rpcBody += "\"p_custom_message\":\"" + jsonEscape(customMsg) + "\",";
    rpcBody += "\"p_latitude\":" + String(lat, 6) + ",";
    rpcBody += "\"p_longitude\":" + String(lng, 6) + ",";
    rpcBody += "\"p_accuracy_meters\":" + String(acc, 1) + ",";
    rpcBody += "\"p_communication_method\":\"" + commMethod + "\",";
    rpcBody += "\"p_hop_count\":" + String(msg.hopCount) + ",";
    rpcBody += "\"p_relay_path\":" + relayPathArr;
    rpcBody += "}";

    String targetUrl = String(DEFAULT_SUPABASE_URL) + "/rest/v1/rpc/submit_sos_alert";
    if (backendUrl.length() > 0 && backendUrl.startsWith("https://")) {
        targetUrl = backendUrl;
    }

    WiFiClientSecure client;
    client.setInsecure(); // Root CA not pinned offline (CDN cert rotation resilience)
    HTTPClient http;
    http.setTimeout(4000);

    if (!http.begin(client, targetUrl)) {
        Serial.println(F("[SUPABASE] HTTPClient begin() failed."));
        return false;
    }

    http.addHeader("Content-Type", "application/json");
    http.addHeader("apikey", DEFAULT_SUPABASE_ANON);
    http.addHeader("Authorization", String("Bearer ") + DEFAULT_SUPABASE_ANON);

    pollGatewayLoRa();
    Serial.println("[SUPABASE] POST " + targetUrl);
    int code = http.POST(rpcBody);
    String resp = http.getString();
    http.end();
    pollGatewayLoRa();

    Serial.printf("[SUPABASE] HTTP %d -> %s\n", code, resp.c_str());
    bool hasSuccess = (resp.indexOf("\"success\":true") >= 0 || resp.indexOf("\"success\": true") >= 0);
    bool hasError = (resp.indexOf("\"error\":") >= 0 && resp.indexOf("\"error\":null") < 0 && resp.indexOf("\"error\": null") < 0);
    bool hasFailedStatus = (resp.indexOf("\"status\":\"FAILED\"") >= 0 || resp.indexOf("\"status\":\"ERROR\"") >= 0 || resp.indexOf("\"status\":\"CANCELLED\"") >= 0);
    bool ok = (code >= 200 && code < 300) && hasSuccess && !hasError && !hasFailedStatus;

    if (ok && gatewayId.length() > 0 && gatewayToken.length() >= 8) {
        String emUuid = extractJsonString(resp, "emergency_id");
        if (emUuid.length() > 10) {
            postRelayTelemetryToSupabase(emUuid, msg);
        }
    }
    return ok;
}

void postRelayTelemetryToSupabase(const String &emergencyUuid, const DtnMessage &msg) {
    String url = String(DEFAULT_SUPABASE_URL) + "/rest/v1/rpc/ingest_lora_relay_packet";
    String body = "{";
    body += "\"p_emergency_id\":\"" + jsonEscape(emergencyUuid) + "\",";
    body += "\"p_node_id\":\"" + jsonEscape(msg.originNodeId.length() > 0 ? msg.originNodeId : myNodeId) + "\",";
    body += "\"p_gateway_id\":\"" + jsonEscape(gatewayId) + "\",";
    body += "\"p_gateway_token\":\"" + jsonEscape(gatewayToken) + "\",";
    body += "\"p_rssi\":" + String(msg.rssi) + ",";
    body += "\"p_snr\":" + String(msg.snr, 1) + ",";
    body += "\"p_hop_number\":" + String(max(1, msg.hopCount)) + ",";
    body += "\"p_payload_raw\":\"" + jsonEscape(msg.payloadJson.substring(0, 120)) + "\"";
    body += "}";

    WiFiClientSecure client;
    client.setInsecure();
    HTTPClient http;
    http.setTimeout(4000);
    if (http.begin(client, url)) {
        http.addHeader("Content-Type", "application/json");
        http.addHeader("apikey", DEFAULT_SUPABASE_ANON);
        http.addHeader("Authorization", String("Bearer ") + DEFAULT_SUPABASE_ANON);
        int code = http.POST(body);
        String resp = http.getString();
        http.end();
        Serial.printf("[SUPABASE TELEMETRY] HTTP %d -> %s\n", code, resp.c_str());
    }
}

bool forwardViaWiFi(const DtnMessage &msg) {
    // If user explicitly configured a custom local http:// endpoint, use plain HTTP POST
    if (backendUrl.length() > 0 && backendUrl.startsWith("http://")) {
        HTTPClient http;
        http.setTimeout(3000);
        http.begin(backendUrl);
        http.addHeader("Content-Type", "application/json");
        int httpCode = http.POST(msg.payloadJson);
        http.end();
        Serial.printf("[HTTP Gateway] Local POST %s -> HTTP %d\n", backendUrl.c_str(), httpCode);
        return (httpCode >= 200 && httpCode < 300);
    }

    return postToSupabaseRpc(msg);
}

void sendBleRelayNotify(const String &msg) {
    if (pTxCharacteristic && relayPhoneConnected) {
        pTxCharacteristic->setValue(msg.c_str());
        pTxCharacteristic->notify();
    }
}

void forwardViaBleRelay(const DtnMessage &msg) {
    if (!pTxCharacteristic || !relayPhoneConnected) return;
    String full = "#RELAY#" + msg.messageId + "#" + String(msg.hopCount) + "#" +
                  msg.relayPathCsv + "#" + msg.payloadJson;
    const size_t maxNotifyBytes = 160;
    if (full.length() <= maxNotifyBytes) {
        sendBleRelayNotify(full);
        Serial.println("[BLE Relay] Pushed SOS frame to Relay Phone: " + msg.messageId);
        return;
    }
    size_t headerOverhead = 20 + msg.messageId.length();
    size_t chunkCap = (maxNotifyBytes > headerOverhead + 16) ? (maxNotifyBytes - headerOverhead) : 24;
    size_t totalLen = full.length();
    int totalParts = 0;
    size_t offset = 0;
    while (offset < totalLen) {
        size_t end = offset + chunkCap;
        if (end > totalLen) end = totalLen;
        while (end < totalLen && end > offset && ((uint8_t)full[end] & 0xC0) == 0x80) {
            end--;
        }
        if (end == offset) end = min(offset + chunkCap, totalLen);
        totalParts++;
        offset = end;
        if (totalParts > 32) {
            Serial.println("[BLE Relay] SOS payload too large for #RPART# chunking: " + msg.messageId);
            return;
        }
    }
    offset = 0;
    int partIdx = 0;
    while (offset < totalLen) {
        size_t end = offset + chunkCap;
        if (end > totalLen) end = totalLen;
        while (end < totalLen && end > offset && ((uint8_t)full[end] & 0xC0) == 0x80) {
            end--;
        }
        if (end == offset) end = min(offset + chunkCap, totalLen);
        partIdx++;
        String chunk = full.substring(offset, end);
        offset = end;
        uint16_t crc = gwCrc16Ibm((const uint8_t *)chunk.c_str(), chunk.length());
        char crcHex[5];
        snprintf(crcHex, sizeof(crcHex), "%04X", crc);
        sendBleRelayNotify("#RPART#" + msg.messageId + "#" + String(partIdx) + "/" + String(totalParts) + "#" + chunk + "#" + String(crcHex));
        if (partIdx < totalParts) delay(45);
    }
    Serial.printf("[BLE Relay] Pushed %d #RPART# frames for %s\n", totalParts, msg.messageId.c_str());
}

void markDtnDelivered(int i, const char *viaLabel) {
    dtnQueue[i].delivered = true;
    dtnQueue[i].active = false;
    recordSeen(dtnQueue[i].messageId);
    recordDoneId(dtnQueue[i].messageId);
    saveDtnSlotToNvs(i);
    Serial.printf("[DTN] Delivered SOS %s via %s!\n", dtnQueue[i].messageId.c_str(), viaLabel);
    sendLoRaBackendAck(dtnQueue[i].messageId);
    if (strcmp(viaLabel, "BLE Relay") == 0 && countPendingQueue() == 0) {
        sendBleRelayNotify("#RELAY_EMPTY");
    }
}

void startAutoWifiSignalSearch(unsigned long now) {
    if (relayPhoneConnected) return;
    autoWifiScanActive = true;
    nextWifiSearchMs = now + 60000UL;
    Serial.println(F("[WIFI AUTO] Searching nearby 2.4 GHz Wi-Fi signals for SOS uplink..."));
    setOledState("SEARCH WIFI...", buildGatewayInfoLine(), " GATEWAY SEARCHING WI-FI SIGNALS FOR SOS ");
    WiFi.disconnect(false);
    WiFi.scanDelete();
    int rc = WiFi.scanNetworks(true); // Non-blocking async scan
    if (rc == WIFI_SCAN_FAILED) {
        autoWifiScanActive = false;
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
    }
}

void processAutoWifiSearch() {
    if (!autoWifiScanActive) return;
    int n = WiFi.scanComplete();
    if (n == WIFI_SCAN_RUNNING) return;

    autoWifiScanActive = false;
    if (n < 0) {
        WiFi.scanDelete();
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
        return;
    }

    Serial.printf("[WIFI SCAN] Found %d 2.4 GHz network(s):\n", n);
    bool foundSaved = false;
    int savedRssi = -120;
    String bestOpenSsid = "";
    int bestOpenRssi = -120;

    for (int i = 0; i < n; i++) {
        String ssid = WiFi.SSID(i);
        int rssi = WiFi.RSSI(i);
        bool isOpen = (WiFi.encryptionType(i) == WIFI_AUTH_OPEN);
        Serial.printf("  %d: %s (%d dBm, %s)\n", i + 1, ssid.c_str(), rssi, isOpen ? "OPEN" : "SECURED");

        if (wifiSsid.length() > 0 && ssid == wifiSsid && rssi > savedRssi) {
            foundSaved = true;
            savedRssi = rssi;
        }
        if (isOpen && ssid.length() > 0 && rssi > bestOpenRssi) {
            bestOpenRssi = rssi;
            bestOpenSsid = ssid;
        }
    }
    WiFi.scanDelete();

    if (foundSaved) {
        Serial.printf("[WIFI AUTO] Saved SSID '%s' detected (%d dBm) - connecting!\n", wifiSsid.c_str(), savedRssi);
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
        setOledState("WIFI CONNECT...", "AP:" + wifiSsid.substring(0, 12), "");
    } else if (allowOpenWifi && bestOpenSsid.length() > 0) {
        Serial.printf("[WIFI AUTO] Connecting to open Wi-Fi '%s' (%d dBm) for emergency uplink!\n",
                      bestOpenSsid.c_str(), bestOpenRssi);
        WiFi.begin(bestOpenSsid.c_str());
        setOledState("OPEN WIFI TRY", "AP:" + bestOpenSsid.substring(0, 12),
                     " CONNECTING OPEN WIFI " + bestOpenSsid + " ");
    } else {
        Serial.println(F("[WIFI AUTO] Saved SSID not in range (use OPEN_WIFI:ON to allow open APs); pausing Wi-Fi scan so BLE stays responsive."));
        WiFi.disconnect(false);
    }
    if (!relayPhoneConnected) {
        BLEDevice::startAdvertising();
    }
}

void startAutoBleSignalSearch(unsigned long now) {
    nextBleSearchMs = now + 15000UL;
    if (!relayPhoneConnected) {
        BLEDevice::startAdvertising();
        Serial.println(F("[BLE RELAY] Refreshed BLE advertising for nearby Relay Phone."));
    }
}

void processDtnQueue() {
    unsigned long now = millis();
    bool stateChanged = false;
    static unsigned long lastBleRelayPushMs = 0;
    static int blePushCursor = 0;
    bool pushedBleThisPass = false;

    for (int step = 0; step < MAX_QUEUE_SIZE; step++) {
        int i = (blePushCursor + step) % MAX_QUEUE_SIZE;
        if (!dtnQueue[i].active || dtnQueue[i].delivered) continue;

        // Strategy A: Direct Wi-Fi -> Supabase HTTPS RPC
        if (WiFi.status() == WL_CONNECTED && (now - dtnQueue[i].lastWifiAttempt > 5000UL || dtnQueue[i].lastWifiAttempt == 0)) {
            dtnQueue[i].lastWifiAttempt = now;
            if (forwardViaWiFi(dtnQueue[i])) {
                markDtnDelivered(i, "Wi-Fi");
                stateChanged = true;
                setOledState("BACKEND OK!", buildGatewayInfoLine(),
                             " DASHBOARD UPDATED: " + dtnQueue[i].messageId + " ");
                continue;
            } else {
                Serial.printf("[UPLINK] Retry pending (FreeHeap=%u, MaxAlloc=%u)\n",
                              ESP.getFreeHeap(), ESP.getMaxAllocHeap());
                setOledState("UPLINK RETRY", buildGatewayInfoLine(), "");
            }
        }

        // Strategy B: Nearby Relay Phone BLE Handoff — pace notifications >= 350ms apart
        // so back-to-back queued SOS packets never drop in ESP32 Bluedroid TX buffers.
        if (!dtnQueue[i].delivered && !pushedBleThisPass && relayPhoneConnected &&
            (now - relayPhoneConnectedAtMs >= 600UL) &&
            (now - lastBleRelayPushMs >= 350UL) &&
            (now - dtnQueue[i].lastRelayAttempt > 2000UL || dtnQueue[i].lastRelayAttempt == 0)) {
            dtnQueue[i].lastRelayAttempt = now;
            lastBleRelayPushMs = now;
            blePushCursor = (i + 1) % MAX_QUEUE_SIZE;
            pushedBleThisPass = true;
            forwardViaBleRelay(dtnQueue[i]);
            setOledState("BLE PENDING ACK", buildGatewayInfoLine(), "");
        }
    }

    if (stateChanged) {
        oledInfo = buildGatewayInfoLine();
        oledDirty = true;
    }
}

void applyWifiCredentials(const String &ssidIn, const String &passIn, const String &urlIn) {
    wifiSsid = ssidIn;
    wifiPass = passIn;
    wifiSsid.trim();
    wifiPass.trim();
    cfgPrefs.putString("ssid", wifiSsid);
    cfgPrefs.putString("pass", wifiPass);
    if (urlIn.length() > 0) {
        backendUrl = urlIn;
        backendUrl.trim();
        cfgPrefs.putString("url", backendUrl);
    }
    Serial.println("[CONFIG] Wi-Fi saved: " + wifiSsid);
    WiFi.disconnect();
    if (wifiPass.length() > 0) {
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
    } else {
        WiFi.begin(wifiSsid.c_str());
    }
    setOledState("WIFI CONNECT...", "SSID:" + wifiSsid.substring(0, 12), "");
    sendBleRelayNotify("#GW_CFG#WIFI_SAVED#" + wifiSsid);
}

static uint16_t gwCrc16Ibm(const uint8_t *data, size_t len) {
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < len; i++) {
        crc ^= (uint16_t)data[i];
        for (int b = 0; b < 8; b++) {
            crc = (crc & 0x0001) ? ((crc >> 1) ^ 0xA001) : (crc >> 1);
        }
    }
    return crc;
}

void handleGatewayDirectBleSos(const String &frame) {
    // Compact static single-session buffer avoids heap fragmentation with Wi-Fi + BLE active
    static char fbMsgId[28] = {0};
    static char fbBuf[512] = {0};
    static size_t fbLen = 0;
    static uint8_t fbExpectedSeq = 1;
    static uint8_t fbTotal = 0;

    String completeJson = "";
    String msgId = "";

    if (frame.startsWith("#SORYNTH#")) {
        int h1 = frame.indexOf('#', 9);
        int h2 = (h1 > 9) ? frame.indexOf('#', h1 + 1) : -1;
        int lastHash = frame.lastIndexOf('#');
        if (h1 <= 9 || h2 <= h1 || lastHash <= h2) return;

        msgId = frame.substring(9, h1);
        String seqTotal = frame.substring(h1 + 1, h2);
        int slash = seqTotal.indexOf('/');
        if (slash <= 0) return;
        uint8_t seq = (uint8_t)seqTotal.substring(0, slash).toInt();
        uint8_t total = (uint8_t)seqTotal.substring(slash + 1).toInt();
        if (seq == 0 || total == 0 || seq > total) return;

        String chunk = frame.substring(h2 + 1, lastHash);
        String crcHex = frame.substring(lastHash + 1);
        crcHex.trim();
        crcHex.toUpperCase();

        uint16_t calcCrc = gwCrc16Ibm((const uint8_t *)chunk.c_str(), chunk.length());
        char expectedHex[5];
        snprintf(expectedHex, sizeof(expectedHex), "%04X", calcCrc);
        if (crcHex != String(expectedHex)) {
            sendBleRelayNotify("#ACK#" + msgId + "#" + String(seq) + "#CRC_ERROR");
            return;
        }

        if (seq == 1 || strncmp(fbMsgId, msgId.c_str(), sizeof(fbMsgId) - 1) != 0) {
            strncpy(fbMsgId, msgId.c_str(), sizeof(fbMsgId) - 1);
            fbMsgId[sizeof(fbMsgId) - 1] = '\0';
            fbLen = 0;
            fbBuf[0] = '\0';
            fbExpectedSeq = 1;
            fbTotal = total;
        }
        if (seq < fbExpectedSeq) {
            sendBleRelayNotify("#ACK#" + msgId + "#" + String(seq) + "#OK");
            return;
        }
        if (seq != fbExpectedSeq) {
            return;
        }
        size_t chunkLen = chunk.length();
        if (fbLen + chunkLen >= sizeof(fbBuf)) {
            fbLen = 0;
            fbExpectedSeq = 1;
            return;
        }
        memcpy(fbBuf + fbLen, chunk.c_str(), chunkLen);
        fbLen += chunkLen;
        fbBuf[fbLen] = '\0';
        fbExpectedSeq++;

        sendBleRelayNotify("#ACK#" + msgId + "#" + String(seq) + "#OK");
        if (seq < fbTotal) return;

        delay(25);
        completeJson = String(fbBuf);
        fbLen = 0;
        fbExpectedSeq = 1;
    } else if (frame.startsWith("{")) {
        completeJson = frame;
        msgId = extractJsonString(completeJson, "emergency_code");
        if (msgId.length() == 0) msgId = extractJsonString(completeJson, "c");
        if (msgId.length() == 0) msgId = extractJsonString(completeJson, "id");
        if (msgId.length() == 0) msgId = "GWBLE" + String(millis() % 100000);
    } else {
        return;
    }

    if (isDoneCached(msgId)) {
        sendBleRelayNotify("#ACK#" + msgId + "#BACKEND_DELIVERED#OK");
        return;
    }
    if (isDuplicate(msgId)) {
        sendBleRelayNotify("#ACK#" + msgId + "#NODE1_RECEIVED#OK");
        return;
    }

    recordSeen(msgId);
    queueDtnMessage(msgId, 1, "BLE_DIRECT", "BLE_DIRECT", completeJson, -60, 10.0);
    sendBleRelayNotify("#ACK#" + msgId + "#NODE1_RECEIVED#OK");
    setOledState("GW BLE SOS", buildGatewayInfoLine(), " QUEUED " + msgId + " FROM PHONE BLE ");
}

void processGatewayBleEvents() {
    int8_t connEvt = 0;
    portENTER_CRITICAL(&gwMux);
    connEvt = pendingGwBleConnEvent;
    pendingGwBleConnEvent = 0;
    portEXIT_CRITICAL(&gwMux);

    if (connEvt > 0) {
        relayPhoneConnectedAtMs = millis();
        for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
            dtnQueue[i].lastRelayAttempt = 0;
        }
        setOledState("RELAY PHONE ON", buildGatewayInfoLine(), "");
        Serial.println(F("[BLE RELAY] Nearby Relay Phone Connected!"));
    } else if (connEvt < 0) {
        setOledState("GATEWAY READY", buildGatewayInfoLine(), "");
        Serial.println(F("[BLE RELAY] Relay Phone Disconnected."));
        // Single advertising restart happens in loop() to avoid double Bluedroid restarts.
    }

    for (int processed = 0; processed < 8; processed++) {
        char localBuf[GW_BLE_FRAME_SZ];
        bool hasFrame = false;

        portENTER_CRITICAL(&gwMux);
        if (gwBleTail != gwBleHead) {
            size_t n = gwBleRing[gwBleTail].len;
            if (n >= GW_BLE_FRAME_SZ) n = GW_BLE_FRAME_SZ - 1;
            memcpy(localBuf, gwBleRing[gwBleTail].data, n);
            localBuf[n] = '\0';
            gwBleTail = (uint8_t)((gwBleTail + 1) % GW_BLE_RING_SZ);
            hasFrame = true;
        }
        portEXIT_CRITICAL(&gwMux);

        if (!hasFrame) break;

        String frame(localBuf);
        frame.trim();
        Serial.print(F("[BLE RX Relay] "));
        Serial.println(frame);

        if (frame.startsWith("#RELAY_ACK#")) {
            relayPhoneConnectedAtMs = millis();
            int secondHash = frame.indexOf('#', 11);
            String ackId = (secondHash > 11) ? frame.substring(11, secondHash) : frame.substring(11);
            ackId.trim();
            for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
                if (dtnQueue[i].active && dtnQueue[i].messageId.equalsIgnoreCase(ackId)) {
                    markDtnDelivered(i, "BLE Relay");
                    setOledState("RELAY DELIVERED", buildGatewayInfoLine(),
                                 " SOS " + ackId + " RELAYED TO CLOUD! ");
                    break;
                }
            }
        } else if (frame.equalsIgnoreCase("#RELAY_SYNC")) {
            if (countPendingQueue() == 0) {
                sendBleRelayNotify("#RELAY_EMPTY");
            } else {
                for (int i = 0; i < MAX_QUEUE_SIZE; i++) {
                    dtnQueue[i].lastRelayAttempt = 0;
                }
            }
        } else if (frame.startsWith("#WIFI#")) {
            // Optional phone-based Wi-Fi provisioning: #WIFI#<ssid>#<pass>[#<url>]
            int p1 = frame.indexOf('#', 6);
            if (p1 > 6) {
                String ssid = frame.substring(6, p1);
                int p2 = frame.indexOf('#', p1 + 1);
                String pass = (p2 > p1) ? frame.substring(p1 + 1, p2) : frame.substring(p1 + 1);
                String url = (p2 > p1) ? frame.substring(p2 + 1) : "";
                applyWifiCredentials(ssid, pass, url);
            }
        } else if (frame.startsWith("#SORYNTH#") || frame.startsWith("{")) {
            relayPhoneConnectedAtMs = millis();
            handleGatewayDirectBleSos(frame);
        }
    }
}

// ---------------------- SERIAL CONFIG COMMANDS ---------------
void handleSerialCommands() {
    if (!Serial.available()) return;
    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    if (cmd.length() == 0) return;

    if (cmd.startsWith("WIFI:")) {
        String args = cmd.substring(5);
        int c1 = args.indexOf(',');
        if (c1 > 0) {
            int c2 = args.indexOf(',', c1 + 1);
            String ssid = args.substring(0, c1);
            String pass = (c2 > c1) ? args.substring(c1 + 1, c2) : args.substring(c1 + 1);
            String url = (c2 > c1) ? args.substring(c2 + 1) : "";
            applyWifiCredentials(ssid, pass, url);
        }
    } else if (cmd.equalsIgnoreCase("SCAN_WIFI")) {
        Serial.println(F("[WIFI] Scanning nearby 2.4 GHz networks..."));
        WiFi.disconnect(false);
        delay(60);
        WiFi.scanDelete();
        int n = WiFi.scanNetworks();
        for (int i = 0; i < n; i++) {
            bool isOpen = (WiFi.encryptionType(i) == WIFI_AUTH_OPEN);
            Serial.printf("  %d: %s (%d dBm, %s)\n", i + 1, WiFi.SSID(i).c_str(), WiFi.RSSI(i), isOpen ? "OPEN" : "SECURED");
        }
        WiFi.scanDelete();
        WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
    } else if (cmd.equalsIgnoreCase("SCAN_BT")) {
        nextBleSearchMs = millis();
        startAutoBleSignalSearch(millis());
    } else if (cmd.equalsIgnoreCase("OPEN_WIFI:ON")) {
        allowOpenWifi = true;
        cfgPrefs.putBool("openwifi", true);
        Serial.println(F("[CONFIG] Open Wi-Fi emergency fallback ENABLED."));
    } else if (cmd.equalsIgnoreCase("OPEN_WIFI:OFF")) {
        allowOpenWifi = false;
        cfgPrefs.putBool("openwifi", false);
        Serial.println(F("[CONFIG] Open Wi-Fi emergency fallback DISABLED."));
    } else if (cmd.startsWith("URL:")) {
        backendUrl = cmd.substring(4);
        backendUrl.trim();
        cfgPrefs.putString("url", backendUrl);
        Serial.println("[CONFIG] Backend URL saved: " + backendUrl);
    } else if (cmd.equalsIgnoreCase("RESET_URL")) {
        backendUrl = "";
        cfgPrefs.putString("url", "");
        Serial.println(F("[CONFIG] Reset to default Supabase HTTPS RPC."));
    } else if (cmd.startsWith("GW:")) {
        String args = cmd.substring(3);
        int c = args.indexOf(',');
        if (c > 0) {
            gatewayId = args.substring(0, c);
            gatewayToken = args.substring(c + 1);
            gatewayId.trim();
            gatewayToken.trim();
            cfgPrefs.putString("gwid", gatewayId);
            cfgPrefs.putString("gwtok", gatewayToken);
            Serial.println("[CONFIG] Registered Gateway Telemetry ID: " + gatewayId);
        }
    } else if (cmd.equalsIgnoreCase("CLEAR_QUEUE")) {
        for (int i = 0; i < MAX_QUEUE_SIZE; i++) dtnQueue[i].active = false;
        saveDtnQueueToNvs();
        setOledState("QUEUE CLEARED", buildGatewayInfoLine(), "");
        Serial.println(F("[DTN] Gateway queue cleared."));
    } else if (cmd.equalsIgnoreCase("TEST_SOS")) {
        String id = "SOR" + String(random(100000, 999999));
        String js = "{\"id\":\"" + id + "\",\"t\":\"OTHER\",\"lat\":12.914142,\"lng\":74.856012,\"acc\":5,\"g\":1,\"n\":\"GW Probe\",\"m\":\"Gateway diagnostic probe\"}";
        queueDtnMessage(id, 1, "GW_TEST", "GW_TEST", js, -60, 9.0);
    } else if (cmd.equalsIgnoreCase("STATUS")) {
        Serial.println(F("\n--- SORYNTH NODE 2 GATEWAY STATUS ---"));
        Serial.println("  Node ID    : " + myNodeId);
        Serial.println("  Reset Rsn  : " + String(resetReasonText(esp_reset_reason())));
        Serial.printf ("  Heap Free  : %u bytes (MaxAlloc=%u)\n", ESP.getFreeHeap(), ESP.getMaxAllocHeap());
        Serial.println("  Wi-Fi SSID : " + wifiSsid);
        Serial.println("  Wi-Fi Conn : " + String(WiFi.status() == WL_CONNECTED ? "CONNECTED (" + WiFi.localIP().toString() + ")" : "DISCONNECTED"));
        Serial.println("  Uplink     : " + (backendUrl.length() > 0 ? backendUrl : String(DEFAULT_SUPABASE_URL) + "/rest/v1/rpc/submit_sos_alert"));
        Serial.println("  GW Auth    : " + (gatewayId.length() > 0 ? gatewayId : "Not provisioned (submit_sos_alert active)"));
        Serial.println("  LoRa Radio : " + String(loraReady ? "OK (433MHz SF12 BW125 CR4/8 +20dBm)" : "FAILED"));
        Serial.println("  BLE Relay  : " + String(relayPhoneConnected ? "CONNECTED" : "ADVERTISING"));
        Serial.println("  Open Wi-Fi : " + String(allowOpenWifi ? "ENABLED" : "DISABLED"));
        Serial.println("  DTN Pending: " + String(countPendingQueue()));
        Serial.println(F("-------------------------------------\n"));
    }
}

// ---------------------- SETUP --------------------------------
void setup() {
    Serial.begin(115200);
    delay(800);

    uint64_t mac = ESP.getEfuseMac();
    char idBuf[12];
    snprintf(idBuf, sizeof(idBuf), "GW_%04X", (uint16_t)(mac & 0xFFFF));
    myNodeId = String(idBuf);
    randomSeed((uint32_t)(mac ^ micros()));

    Serial.println(F("\n=================================================="));
    Serial.println(F("  SORYNTH NODE 2 - LORA MESH SUPABASE GATEWAY     "));
    Serial.println(F("=================================================="));
    Serial.println("  Gateway Node ID: " + myNodeId);
    Serial.println("  Reset Reason   : " + String(resetReasonText(esp_reset_reason())));

    pinMode(STATUS_LED, OUTPUT);
    digitalWrite(STATUS_LED, LOW);

    cfgPrefs.begin("sorynth_n2_cfg", false);
    dtnPrefs.begin("sorynth_n2_dtn", false);

    wifiSsid = cfgPrefs.getString("ssid", DEFAULT_WIFI_SSID);
    wifiPass = cfgPrefs.getString("pass", DEFAULT_WIFI_PASS);
    allowOpenWifi = cfgPrefs.getBool("openwifi", false);
    backendUrl = cfgPrefs.getString("url", "");
    gatewayId = cfgPrefs.getString("gwid", "");
    gatewayToken = cfgPrefs.getString("gwtok", "");
    loadDoneCacheFromNvs();

    // Migrate away from stale LAN mock URL if present in old NVS namespace
    if (backendUrl.startsWith("http://10.189.")) {
        backendUrl = "";
        cfgPrefs.putString("url", "");
    }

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
        display.setCursor(14, 38);
        display.println("NODE 2: " + myNodeId);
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
        // Extend SX1278 RegSymbTimeout to 1023 symbols (~33.5s at SF12)
        writeSx1278Reg(0x1E, readSx1278Reg(0x1E) | 0x03);
        writeSx1278Reg(0x1F, 0xFF);
        LoRa.parsePacket();
        Serial.println(F("[LORA] SX1278 433 MHz MAX-RANGE ready (SF12, BW125, CR4/8, +20dBm, Pre12, CRC ON)."));
    }

    // 3. Load persisted DTN queue
    loadDtnQueueFromNvs();

    // 4. Wi-Fi
    Serial.println("[WIFI] Connecting to SSID: " + wifiSsid);
    Serial.println("[HTTPS] Supabase RPC: " + String(DEFAULT_SUPABASE_URL) + "/rest/v1/rpc/submit_sos_alert");
    Serial.println(F("[TIP] Type WIFI:YourSSID,YourPassword or SCAN_WIFI / SCAN_BT in Serial Monitor!"));
    WiFi.mode(WIFI_STA);
    WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());

    // 5. BLE Relay Phone GATT Server
    BLEDevice::init("SORYNTH-GW-NODE2");
    BLEDevice::setMTU(247);
    pServer = BLEDevice::createServer();
    pServer->setCallbacks(new RelayServerCallbacks());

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
    pRxCharacteristic->setCallbacks(new RelayRxCallbacks());

    pService->start();
    BLEAdvertising *pAdvertising = BLEDevice::getAdvertising();

    // Legacy BLE primary advertisements hold at most 31 bytes. Sending Flags (3B) +
    // 128-bit Service UUID (18B) + Manufacturer Tag 0xFFFF "GW" (6B) = 27 bytes in the
    // primary ADV packet, and putting the full device name in Scan Response ensures
    // Android Service-UUID scan filters always discover SORYNTH-GW-NODE2 reliably.
    BLEAdvertisementData advData;
    advData.setFlags(ESP_BLE_ADV_FLAG_GEN_DISC | ESP_BLE_ADV_FLAG_BREDR_NOT_SPT);
    advData.setCompleteServices(BLEUUID(SERVICE_UUID));
    char gwMfg[5] = {(char)0xFF, (char)0xFF, 'G', 'W', '\0'};
    advData.setManufacturerData(String(gwMfg));
    pAdvertising->setAdvertisementData(advData);

    BLEAdvertisementData scanRespData;
    scanRespData.setName("SORYNTH-GW-NODE2");
    scanRespData.addTxPower();
    pAdvertising->setScanResponseData(scanRespData);

    pAdvertising->setScanResponse(true);
    pAdvertising->setMinInterval(0x20);
    pAdvertising->setMaxInterval(0x40);
    BLEDevice::startAdvertising();

    nextBeaconMs = millis() + random(1500, 3000);
    nextWifiSearchMs = millis() + 4000UL;
    nextBleSearchMs = millis() + 8000UL;
    setOledState("GATEWAY READY", buildGatewayInfoLine(), "");
    Serial.println(F("[BLE RELAY] Advertising as 'SORYNTH-GW-NODE2'"));
    Serial.printf("[READY] SORYNTH Gateway Node 2 operational. FreeHeap=%u\n", ESP.getFreeHeap());
}

void pollGatewayLoRa() {
    if (!loraReady) return;
    int packetSize = LoRa.parsePacket();
    if (packetSize > 0) {
        int rssi = LoRa.packetRssi();
        float snr = LoRa.packetSnr();
        String packet = "";
        packet.reserve((size_t)packetSize);
        while (LoRa.available()) packet += (char)LoRa.read();
        handleIncomingLoRaPacket(packet, rssi, snr);
    }
}

// ---------------------- LOOP ---------------------------------
void loop() {
    handleSerialCommands();
    processGatewayBleEvents();

    unsigned long now = millis();

    // Watchdog if a relay phone drops without clean Bluedroid onDisconnect
    if (relayPhoneConnected && pServer != nullptr && pServer->getConnectedCount() == 0) {
        relayPhoneConnected = false;
        digitalWrite(STATUS_LED, LOW);
    }

    // Watchdog if a relay phone hangs idle > 18s without sending ACK
    if (relayPhoneConnected && pServer != nullptr &&
        (now - relayPhoneConnectedAtMs > 18000UL)) {
        Serial.println(F("[BLE RELAY] Idle relay watchdog releasing link for advertising."));
        relayPhoneConnectedAtMs = now;
        pServer->disconnect(pServer->getConnId());
    }

    // 1. Track Wi-Fi status
    if (now - lastWifiCheck > 2000UL) {
        lastWifiCheck = now;
        bool wifiNow = (WiFi.status() == WL_CONNECTED);
        if (wifiNow != oldWifiConnected) {
            oldWifiConnected = wifiNow;
            if (wifiNow) {
                autoWifiScanActive = false;
                Serial.print(F("[WIFI] Connected! IP: "));
                Serial.println(WiFi.localIP());
                sendBleRelayNotify("#GW_WIFI#CONNECTED#" + WiFi.localIP().toString());
                setOledState(countPendingQueue() > 0 ? "DISPATCHING..." : "GATEWAY READY", buildGatewayInfoLine(), "");
            } else {
                Serial.println(F("[WIFI] Disconnected (DTN carry active)."));
                setOledState(oledStatus, buildGatewayInfoLine(), "");
            }
        }
    }

    // 2. Restart BLE advertising cleanly on disconnect
    if (!relayPhoneConnected && oldRelayPhoneConnected) {
        BLEDevice::startAdvertising();
        Serial.println(F("[BLE RELAY] Restarted advertising."));
        oldRelayPhoneConnected = relayPhoneConnected;
    }
    if (relayPhoneConnected && !oldRelayPhoneConnected) {
        oldRelayPhoneConnected = relayPhoneConnected;
    }

    // 3. Defer Wi-Fi scan slightly on new offline SOS so nearby BLE Relay gets priority
    static int lastPendingCount = 0;
    int pendingNow = countPendingQueue();
    if (pendingNow > lastPendingCount && WiFi.status() != WL_CONNECTED) {
        nextWifiSearchMs = now + 12000UL;
        nextBleSearchMs = now + 1000UL;
    }
    lastPendingCount = pendingNow;

    // 4. Listen for incoming LoRa packets
    pollGatewayLoRa();

    // 5. Async Wi-Fi + BLE advertising refresh when pending SOS needs uplink
    processAutoWifiSearch();
    if (pendingNow > 0 && WiFi.status() != WL_CONNECTED) {
        if (!autoWifiScanActive && (long)(now - nextWifiSearchMs) >= 0) {
            startAutoWifiSignalSearch(now);
        } else if (!relayPhoneConnected && !autoWifiScanActive && (long)(now - nextBleSearchMs) >= 0) {
            startAutoBleSignalSearch(now);
        }
    }

    // 6. Broadcast periodic Gateway Discovery Beacon (50-65s slashes SF12 collisions by >50%)
    // Defer up to 6s if SX1278 has a valid LoRa header RX in progress.
    static unsigned long beaconDeferStartMs = 0;
    if (loraReady && (long)(now - nextBeaconMs) >= 0) {
        if (isSx1278RxBusy()) {
            if (beaconDeferStartMs == 0) beaconDeferStartMs = now;
            if (now - beaconDeferStartMs < 6000UL) {
                nextBeaconMs = now + 1000UL;
            } else {
                beaconDeferStartMs = 0;
            }
        }
        if ((long)(now - nextBeaconMs) >= 0) {
            beaconDeferStartMs = 0;
            nextBeaconMs = now + 50000UL + random(0, 15000);
            int uplinkReady = (WiFi.status() == WL_CONNECTED || relayPhoneConnected) ? 1 : 0;
            String beacon = "<LORA_BEACON>#" + myNodeId + "#GW#" + String(uplinkReady);
            Serial.println("[LoRa TX BEACON] " + beacon);
            sendLoRaPacket(beacon);
        }
    }

    // 7. Process DTN Store-and-Forward Queue (Wi-Fi Supabase + BLE Relay)
    processDtnQueue();
    pollGatewayLoRa();

    // 8. OLED Refresh (~80ms avoids starving LoRa RX)
    if (oledDirty || (millis() - lastOledUpdate >= 80)) {
        lastOledUpdate = millis();
        updateOledDisplay();
    }
}
