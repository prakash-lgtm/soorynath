/*
 * ==============================================================================
 * SORYNTH - Emergency SOS Mesh Communication System
 * INTERMEDIATE RELAY NODE: Off-Grid LoRa Store-Carry-Forward (DTN) Repeater
 *                          + Optional BLE Relay Phone Handoff
 * ==============================================================================
 * Role:
 *   - Bridges remote Node 1 devices out of range of a Gateway.
 *   - Listens for <LORA_SOS2> / <LORA_SOS> packets on 433 MHz.
 *   - Immediately returns <LORA_ACK> to sender and persists packet in NVS Flash.
 *   - Periodically broadcasts <LORA_BEACON> so nearby nodes discover this relay.
 *   - Increments hop count (TTL=5), appends own nodeId to relay_path, applies
 *     randomized anti-collision jitter backoff, and forwards when nearby Relays
 *     or Gateways are present (Store-Carry-Forward DTN).
 *   - Also advertises BLE 'SORYNTH-RL-XXXX' so a nearby hiker's phone with
 *     internet can pick up queued SOS alerts via #RELAY#<msgId>#<json>.
 *
 * Hardware Pinout: Identical to Node 1 & Node 2 (ESP32 + RA-02 SX1278 + OLED).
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

#define SERVICE_UUID           "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_RX_UUID "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"
#define CHARACTERISTIC_TX_UUID "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"

#define LORA_BAND      433E6
#define LORA_SF        12
#define LORA_BW        125E3
#define LORA_CR        8
#define LORA_TX_POWER  20
#define LORA_PREAMBLE  12
#define LORA_SYNC_WORD 0x12

#define MAX_DTN_QUEUE  10
#define SEEN_CACHE_SZ  32

struct RelayDtnEntry {
    bool active;
    String msgId;
    int hops;
    int ttl;
    String originId;
    String relayPathCsv;
    String compactJson;
    bool delivered;
    uint8_t fwdAttempts;
    unsigned long nextForwardMs;
    unsigned long lastBlePushMs;
};

RelayDtnEntry relayQueue[MAX_DTN_QUEUE];
String seenMsgIds[SEEN_CACHE_SZ];
String confirmedDoneIds[SEEN_CACHE_SZ];
int seenIdx = 0;
int doneIdx = 0;

Preferences relayPrefs;
String myNodeId = "";
bool loraReady = false;
unsigned long nextBeaconMs = 0;
int lastRssi = 0;

BLEServer *pServer = nullptr;
BLECharacteristic *pTxCharacteristic = nullptr;
BLECharacteristic *pRxCharacteristic = nullptr;
volatile bool relayPhoneConnected = false;
bool oldRelayPhoneConnected = false;

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
bool oledAvailable = false;
String oledStatus = "RELAY READY";
String oledInfo = "MESH Q:0";
String oledTicker = " SORYNTH DTN RELAY NODE - LISTENING 433MHz ";
int16_t oledScrollX = SCREEN_WIDTH;
unsigned long lastOledUpdate = 0;
volatile bool oledDirty = true;

portMUX_TYPE relayMux = portMUX_INITIALIZER_UNLOCKED;
volatile bool pendingBleAck = false;
volatile bool pendingBleSyncReq = false;
String pendingBleAckMsgId = "";
volatile int8_t pendingBleConnEvt = 0;
unsigned long relayPhoneConnectedAtMs = 0;
unsigned long lastBleRelayPushMs = 0;
unsigned long globalNextLoRaTxMs = 0;
unsigned long rxDeferStartMs = 0;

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

void setOledState(const String &status, const String &info, const String &ticker) {
    oledStatus = status;
    if (info.length() > 0) oledInfo = info;
    if (ticker.length() > 0 && ticker != oledTicker) {
        oledTicker = ticker;
        oledScrollX = SCREEN_WIDTH;
    }
    oledDirty = true;
}

int countActiveRelayQueue() {
    int c = 0;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (relayQueue[i].active && !relayQueue[i].delivered) c++;
    }
    return c;
}

bool isConfirmedDone(const String &msgId) {
    for (int i = 0; i < SEEN_CACHE_SZ; i++) {
        if (confirmedDoneIds[i].equalsIgnoreCase(msgId)) return true;
    }
    return false;
}

void markConfirmedDone(const String &msgId) {
    if (isConfirmedDone(msgId)) return;
    confirmedDoneIds[doneIdx] = msgId;
    doneIdx = (doneIdx + 1) % SEEN_CACHE_SZ;
}

bool isAlreadyQueued(const String &msgId) {
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (relayQueue[i].active && relayQueue[i].msgId.equalsIgnoreCase(msgId)) return true;
    }
    return false;
}

bool pathContainsMe(const String &pathCsv) {
    if (pathCsv.length() == 0) return false;
    int start = 0;
    while (start < (int)pathCsv.length()) {
        int comma = pathCsv.indexOf(',', start);
        String token = (comma < 0) ? pathCsv.substring(start) : pathCsv.substring(start, comma);
        if (token == myNodeId) return true;
        if (comma < 0) break;
        start = comma + 1;
    }
    return false;
}

void saveRelaySlotToNvs(int i) {
    if (i < 0 || i >= MAX_DTN_QUEUE) return;
    String p = "r" + String(i) + "_";
    if (relayQueue[i].active && !relayQueue[i].delivered) {
        relayPrefs.putBool((p + "a").c_str(), true);
        relayPrefs.putString((p + "id").c_str(), relayQueue[i].msgId);
        relayPrefs.putInt((p + "hp").c_str(), relayQueue[i].hops);
        relayPrefs.putInt((p + "tl").c_str(), relayQueue[i].ttl);
        relayPrefs.putString((p + "or").c_str(), relayQueue[i].originId);
        relayPrefs.putString((p + "pt").c_str(), relayQueue[i].relayPathCsv);
        relayPrefs.putString((p + "js").c_str(), relayQueue[i].compactJson);
    } else {
        relayPrefs.putBool((p + "a").c_str(), false);
    }
}

void saveRelayQueueToNvs() {
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        saveRelaySlotToNvs(i);
    }
}

void loadRelayQueueFromNvs() {
    int count = 0;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        String p = "r" + String(i) + "_";
        if (relayPrefs.getBool((p + "a").c_str(), false)) {
            relayQueue[i].active = true;
            relayQueue[i].msgId = relayPrefs.getString((p + "id").c_str(), "");
            relayQueue[i].hops = relayPrefs.getInt((p + "hp").c_str(), 1);
            relayQueue[i].ttl = relayPrefs.getInt((p + "tl").c_str(), 5);
            relayQueue[i].originId = relayPrefs.getString((p + "or").c_str(), "");
            relayQueue[i].relayPathCsv = relayPrefs.getString((p + "pt").c_str(), "");
            relayQueue[i].compactJson = relayPrefs.getString((p + "js").c_str(), "");
            relayQueue[i].delivered = false;
            relayQueue[i].fwdAttempts = 0;
            relayQueue[i].nextForwardMs = millis() + random(400, 1400);
            relayQueue[i].lastBlePushMs = 0;
            if (relayQueue[i].msgId.length() > 0) count++;
            else relayQueue[i].active = false;
        }
    }
    if (count > 0) {
        Serial.printf("[DTN] Restored %d relay packet(s) from NVS.\n", count);
    }
}

class RelayBleCallbacks : public BLEServerCallbacks {
    void onConnect(BLEServer *server) override {
        relayPhoneConnected = true;
        digitalWrite(STATUS_LED, HIGH);
        portENTER_CRITICAL(&relayMux);
        pendingBleConnEvt = 1;
        portEXIT_CRITICAL(&relayMux);
    }
    void onDisconnect(BLEServer *server) override {
        relayPhoneConnected = false;
        digitalWrite(STATUS_LED, LOW);
        portENTER_CRITICAL(&relayMux);
        pendingBleConnEvt = -1;
        portEXIT_CRITICAL(&relayMux);
        server->startAdvertising();
    }
};

class RelayBleRxCallbacks : public BLECharacteristicCallbacks {
    void onWrite(BLECharacteristic *characteristic) override {
        uint8_t *raw = characteristic->getData();
        size_t len = characteristic->getLength();
        if (!raw || !len) return;
        String frame = "";
        for (size_t i = 0; i < len; i++) frame += (char)raw[i];
        frame.trim();
        if (frame.startsWith("#RELAY_ACK#")) {
            int h = frame.indexOf('#', 11);
            if (h > 11) {
                portENTER_CRITICAL(&relayMux);
                pendingBleAckMsgId = frame.substring(11, h);
                pendingBleAck = true;
                portEXIT_CRITICAL(&relayMux);
            }
        } else if (frame.equalsIgnoreCase("#RELAY_SYNC")) {
            portENTER_CRITICAL(&relayMux);
            pendingBleSyncReq = true;
            portEXIT_CRITICAL(&relayMux);
        }
    }
};

void updateOledDisplay() {
    if (!oledAvailable) return;
    oledDirty = false;
    display.clearDisplay();
    display.setTextSize(2);
    display.setCursor(4, 0);
    display.print(F("SORYNTH"));
    display.setTextSize(1);
    display.setCursor(98, 4);
    display.print(F("RL"));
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
    if (oledScrollX < -(int16_t)(oledTicker.length() * 6)) oledScrollX = SCREEN_WIDTH;
}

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
    // Only defer when both RxOnGoing (0x04) and HeaderInfoValid (0x08) are asserted.
    return (readSx1278Reg(0x18) & 0x0C) == 0x0C;
}

void sendLoRaPacket(const String &pkt) {
    if (!loraReady) return;
    digitalWrite(STATUS_LED, HIGH);
    LoRa.idle();
    LoRa.beginPacket();
    LoRa.print(pkt);
    LoRa.endPacket(true); // Non-blocking TX keeps BLE & OLED alive at SF12
    delay(2);
    unsigned long txStart = millis();
    while ((millis() - txStart < 14000UL) &&
           ((millis() - txStart < 50UL) || isSx1278Transmitting())) {
        if (millis() - lastOledUpdate >= 100) {
            lastOledUpdate = millis();
            updateOledDisplay();
        }
        delay(10);
    }
    if (millis() - txStart >= 14000UL) {
        LoRa.idle();
    }
    LoRa.parsePacket(); // Re-arm RX immediately
    digitalWrite(STATUS_LED, relayPhoneConnected ? HIGH : LOW);
}

void handleLoRaRx(const String &pkt, int rssi) {
    Serial.printf("[LoRa RX %d dBm] %s\n", rssi, pkt.c_str());

    if (pkt.startsWith("<LORA_BEACON>#")) {
        int h1 = pkt.indexOf('#', 14);
        int h2 = (h1 > 14) ? pkt.indexOf('#', h1 + 1) : -1;
        if (h1 > 14 && h2 > h1) {
            String peerId = pkt.substring(14, h1);
            String role = pkt.substring(h1 + 1, h2);
            int uplink = pkt.substring(h2 + 1).toInt();
            if (peerId != myNodeId && (role == "GW" || uplink == 1)) {
                // Gateway or internet-enabled peer nearby! Flush queued DTN items rapidly!
                for (int i = 0; i < MAX_DTN_QUEUE; i++) {
                    if (relayQueue[i].active && !relayQueue[i].delivered) {
                        relayQueue[i].nextForwardMs = millis() + random(150, 600);
                    }
                }
            }
        }
        return;
    }

    if (pkt.startsWith("<LORA_BACKEND_ACK>#")) {
        int h1 = pkt.indexOf('#', 19);
        String msgId = (h1 > 19) ? pkt.substring(19, h1) : pkt.substring(19);
        markConfirmedDone(msgId);
        bool cleared = false;
        for (int i = 0; i < MAX_DTN_QUEUE; i++) {
            if (relayQueue[i].active && relayQueue[i].msgId.equalsIgnoreCase(msgId)) {
                relayQueue[i].active = false;
                relayQueue[i].delivered = true;
                cleared = true;
            }
        }
        if (cleared) {
            saveRelayQueueToNvs();
            delay(random(100, 350));
            sendLoRaPacket("<LORA_BACKEND_ACK>#" + msgId + "#" + myNodeId + "#OK");
            setOledState("BACKEND OK", "MESH Q:" + String(countActiveRelayQueue()), "");
        }
        return;
    }

    String msgId = "";
    int hops = 1;
    int ttl = 5;
    String originId = "UNKNOWN";
    String pathCsv = "";
    String json = "";

    if (pkt.startsWith("<LORA_SOS2>#")) {
        int p1 = pkt.indexOf('#', 12);
        int p2 = (p1 > 0) ? pkt.indexOf('#', p1 + 1) : -1;
        int p3 = (p2 > 0) ? pkt.indexOf('#', p2 + 1) : -1;
        int p4 = (p3 > 0) ? pkt.indexOf('#', p3 + 1) : -1;
        int p5 = (p4 > 0) ? pkt.indexOf('#', p4 + 1) : -1;
        if (p5 < 0) return;
        msgId = pkt.substring(12, p1);
        hops = pkt.substring(p1 + 1, p2).toInt();
        ttl = pkt.substring(p2 + 1, p3).toInt();
        originId = pkt.substring(p3 + 1, p4);
        pathCsv = pkt.substring(p4 + 1, p5);
        json = pkt.substring(p5 + 1);
    } else if (pkt.startsWith("<LORA_SOS>#")) {
        int p1 = pkt.indexOf('#', 11);
        int p2 = (p1 > 0) ? pkt.indexOf('#', p1 + 1) : -1;
        if (p2 < 0) return;
        msgId = pkt.substring(11, p1);
        hops = pkt.substring(p1 + 1, p2).toInt();
        json = pkt.substring(p2 + 1);
        pathCsv = "NODE1";
    } else {
        return;
    }

    if (isConfirmedDone(msgId)) {
        delay(40);
        sendLoRaPacket("<LORA_BACKEND_ACK>#" + msgId + "#" + myNodeId + "#OK");
        return;
    }

    if (pathContainsMe(pathCsv)) {
        return; // Loop prevention: packet already traversed this relay
    }

    delay(40);
    sendLoRaPacket("<LORA_ACK>#" + msgId + "#" + myNodeId + "#RELAYED#" + String(hops));

    if (isAlreadyQueued(msgId) || hops >= ttl) {
        return;
    }

    int slot = -1;
    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (!relayQueue[i].active || relayQueue[i].delivered) {
            slot = i;
            break;
        }
    }
    if (slot < 0) slot = 0;

    String nextPath = pathCsv.length() > 0 ? (pathCsv + "," + myNodeId) : myNodeId;
    relayQueue[slot].active = true;
    relayQueue[slot].msgId = msgId;
    relayQueue[slot].hops = hops + 1;
    relayQueue[slot].ttl = ttl;
    relayQueue[slot].originId = originId;
    relayQueue[slot].relayPathCsv = nextPath;
    relayQueue[slot].compactJson = json;
    relayQueue[slot].delivered = false;
    relayQueue[slot].fwdAttempts = 0;
    // Randomized anti-collision jitter scaled by hop count
    relayQueue[slot].nextForwardMs = millis() + (unsigned long)(300 + random(0, 900)) * (unsigned long)max(1, hops);
    relayQueue[slot].lastBlePushMs = 0;

    saveRelayQueueToNvs();
    setOledState("RELAY CARRY", "Q:" + String(countActiveRelayQueue()) + " " + String(rssi) + "dB",
                 " RELAYING SOS " + msgId + " (HOP " + String(hops + 1) + ") ");
}

void setup() {
    Serial.begin(115200);
    delay(800);

    uint64_t mac = ESP.getEfuseMac();
    char idBuf[12];
    snprintf(idBuf, sizeof(idBuf), "RL_%04X", (uint16_t)(mac & 0xFFFF));
    myNodeId = String(idBuf);
    randomSeed((uint32_t)(mac ^ micros()));

    pinMode(STATUS_LED, OUTPUT);
    digitalWrite(STATUS_LED, LOW);

    relayPrefs.begin("sorynth_rl_dtn", false);

    Wire.begin(OLED_SDA, OLED_SCL);
    Wire.setClock(400000);
    if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C) || display.begin(SSD1306_SWITCHCAPVCC, 0x3D)) {
        oledAvailable = true;
        display.setRotation(0);
        display.setTextColor(SSD1306_WHITE);
        display.setTextWrap(false);
    }

    SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_CS);
    LoRa.setPins(LORA_CS, LORA_RST, LORA_DIO0);
    if (LoRa.begin(LORA_BAND)) {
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

    loadRelayQueueFromNvs();

    String bleName = "SORYNTH-" + myNodeId;
    BLEDevice::init(bleName.c_str());
    BLEDevice::setMTU(247);
    pServer = BLEDevice::createServer();
    pServer->setCallbacks(new RelayBleCallbacks());
    BLEService *svc = pServer->createService(SERVICE_UUID);
    pTxCharacteristic = svc->createCharacteristic(CHARACTERISTIC_TX_UUID, BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
    pTxCharacteristic->addDescriptor(new BLE2902());
    pRxCharacteristic = svc->createCharacteristic(CHARACTERISTIC_RX_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
    pRxCharacteristic->setCallbacks(new RelayBleRxCallbacks());
    svc->start();
    BLEAdvertising *adv = BLEDevice::getAdvertising();
    adv->addServiceUUID(SERVICE_UUID);
    adv->setScanResponse(true);
    BLEDevice::startAdvertising();

    nextBeaconMs = millis() + random(1000, 3000);
    Serial.printf("[READY] SORYNTH DTN Relay Node %s operational (Reset=%s, Heap=%u).\n",
                  myNodeId.c_str(), resetReasonText(esp_reset_reason()), ESP.getFreeHeap());
}

void loop() {
    if (Serial.available()) {
        String cmd = Serial.readStringUntil('\n');
        cmd.trim();
        if (cmd.equalsIgnoreCase("STATUS")) {
            Serial.printf("\n--- SORYNTH RELAY %s (Heap=%u, Pending=%d) ---\n",
                          myNodeId.c_str(), ESP.getFreeHeap(), countActiveRelayQueue());
        } else if (cmd.equalsIgnoreCase("CLEAR_QUEUE")) {
            for (int i = 0; i < MAX_DTN_QUEUE; i++) relayQueue[i].active = false;
            saveRelayQueueToNvs();
            setOledState("QUEUE CLEARED", "MESH Q:0", "");
            Serial.println(F("[DTN] Relay queue cleared."));
        }
    }

    int8_t connEvt = 0;
    portENTER_CRITICAL(&relayMux);
    connEvt = pendingBleConnEvt;
    pendingBleConnEvt = 0;
    portEXIT_CRITICAL(&relayMux);

    if (connEvt > 0) {
        relayPhoneConnectedAtMs = millis();
        for (int i = 0; i < MAX_DTN_QUEUE; i++) relayQueue[i].lastBlePushMs = 0;
        setOledState("RELAY PHONE ON", "MESH Q:" + String(countActiveRelayQueue()), "");
    } else if (connEvt < 0) {
        setOledState("RELAY READY", "MESH Q:" + String(countActiveRelayQueue()), "");
    }

    if (!relayPhoneConnected && oldRelayPhoneConnected) {
        delay(120);
        BLEDevice::startAdvertising();
        oldRelayPhoneConnected = relayPhoneConnected;
    }
    if (relayPhoneConnected && !oldRelayPhoneConnected) {
        oldRelayPhoneConnected = relayPhoneConnected;
    }

    bool hasAck = false;
    bool hasSyncReq = false;
    String ackId;
    portENTER_CRITICAL(&relayMux);
    if (pendingBleAck) {
        hasAck = true;
        ackId = pendingBleAckMsgId;
        pendingBleAck = false;
    }
    if (pendingBleSyncReq) {
        hasSyncReq = true;
        pendingBleSyncReq = false;
    }
    portEXIT_CRITICAL(&relayMux);

    if (hasSyncReq) {
        if (countActiveRelayQueue() == 0) {
            if (relayPhoneConnected && pTxCharacteristic) {
                pTxCharacteristic->setValue("#RELAY_EMPTY");
                pTxCharacteristic->notify();
            }
        } else {
            for (int i = 0; i < MAX_DTN_QUEUE; i++) {
                relayQueue[i].lastBlePushMs = 0;
            }
        }
    }

    if (hasAck) {
        markConfirmedDone(ackId);
        for (int i = 0; i < MAX_DTN_QUEUE; i++) {
            if (relayQueue[i].active && relayQueue[i].msgId.equalsIgnoreCase(ackId)) {
                relayQueue[i].active = false;
                relayQueue[i].delivered = true;
                saveRelaySlotToNvs(i);
            }
        }
        sendLoRaPacket("<LORA_BACKEND_ACK>#" + ackId + "#" + myNodeId + "#OK");
        globalNextLoRaTxMs = millis() + 6500UL;
        if (countActiveRelayQueue() == 0 && relayPhoneConnected && pTxCharacteristic) {
            pTxCharacteristic->setValue("#RELAY_EMPTY");
            pTxCharacteristic->notify();
        }
    }

    if (loraReady) {
        int packetSize = LoRa.parsePacket();
        if (packetSize > 0) {
            int rssi = LoRa.packetRssi();
            String pkt = "";
            pkt.reserve((size_t)packetSize);
            while (LoRa.available()) pkt += (char)LoRa.read();
            handleLoRaRx(pkt, rssi);
        }
    }

    unsigned long now = millis();
    bool loraBusy = isSx1278RxBusy();
    if (!loraBusy) {
        rxDeferStartMs = 0;
    } else if (rxDeferStartMs == 0) {
        rxDeferStartMs = now;
    }
    bool loraChannelClear = !loraBusy || ((now - rxDeferStartMs) >= 6000UL);

    if (loraReady && loraChannelClear &&
        (long)(now - globalNextLoRaTxMs) >= 0 &&
        (long)(now - nextBeaconMs) >= 0) {
        nextBeaconMs = now + 20000UL + random(0, 4000);
        sendLoRaPacket("<LORA_BEACON>#" + myNodeId + "#RL#" + String(relayPhoneConnected ? 1 : 0));
        globalNextLoRaTxMs = millis() + 6500UL;
        rxDeferStartMs = 0;
    }

    for (int i = 0; i < MAX_DTN_QUEUE; i++) {
        if (!relayQueue[i].active || relayQueue[i].delivered) continue;

        if (relayPhoneConnected && pTxCharacteristic &&
            (now - relayPhoneConnectedAtMs >= 900UL) &&
            (now - lastBleRelayPushMs >= 350UL) &&
            (relayQueue[i].lastBlePushMs == 0 || (now - relayQueue[i].lastBlePushMs > 2500UL))) {
            relayQueue[i].lastBlePushMs = now;
            lastBleRelayPushMs = now;
            String f = "#RELAY#" + relayQueue[i].msgId + "#" + String(relayQueue[i].hops) + "#" +
                       relayQueue[i].relayPathCsv + "#" + relayQueue[i].compactJson;
            pTxCharacteristic->setValue(f.c_str());
            pTxCharacteristic->notify();
        }

        if (loraReady && loraChannelClear &&
            (long)(now - globalNextLoRaTxMs) >= 0 &&
            (long)(now - relayQueue[i].nextForwardMs) >= 0) {
            String fwd = "<LORA_SOS2>#" + relayQueue[i].msgId + "#" + String(relayQueue[i].hops) + "#" +
                         String(relayQueue[i].ttl) + "#" + relayQueue[i].originId + "#" +
                         relayQueue[i].relayPathCsv + "#" + relayQueue[i].compactJson;
            if (fwd.length() <= 255) {
                sendLoRaPacket(fwd);
                globalNextLoRaTxMs = millis() + 6500UL;
                rxDeferStartMs = 0;
            }
            relayQueue[i].fwdAttempts++;
            unsigned long backoff = 14000UL * min((int)relayQueue[i].fwdAttempts, 4);
            relayQueue[i].nextForwardMs = now + backoff + random(400, 1400);
            break;
        }
    }

    if (oledDirty || (millis() - lastOledUpdate >= 80)) {
        lastOledUpdate = millis();
        updateOledDisplay();
    }
}
