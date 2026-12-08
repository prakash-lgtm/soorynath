# SORYNTH — ESP32 + SX1278 LoRa DTN Mesh Firmware

This directory contains the Arduino/ESP32 firmware implementing the **SORYNTH** off-grid LoRa mesh and Store-Carry-Forward (DTN) communication pipeline.

## 1. Firmware Sketches

1. **`sorynth_node1_sender/sorynth_node1_sender.ino`** *(Field / Victim Node)*
   - **BLE GATT Server (`SORYNTH-NODE1`)**: Nordic UART Service (`6E400001-B5A3-F393-E0A9-E50E24DCCA9E`), supporting chunked CRC-16/IBM framing (`#SORYNTH#...`), compact single-frame JSON, and `#LOC#` GPS sync.
   - **Physical SOS Button**: Hold `GPIO 4` (external button to GND) or `GPIO 0` (onboard `BOOT` button) for `1.0s`, or type `SOS` in Serial Monitor (`115200` baud).
   - **Optional GNSS GPS**: Non-blocking NMEA parser on `UART2` (`RX=16, TX=17 @ 9600`), plus NVS fallback to last genuine GPS fix synced from phone.
   - **DTN Store-Carry-Forward Queue**: Persisted in ESP32 NVS Flash; listens for `<LORA_BEACON>` neighbor discovery packets and forwards queued SOS alerts when a Relay or Gateway enters RF range.

2. **`sorynth_relay_node/sorynth_relay_node.ino`** *(Intermediate Mesh Repeater)*
   - Listens on `433 MHz` for `<LORA_SOS2>` / `<LORA_SOS>` frames, validates hop limit (`TTL=5`) and loop prevention, returns `<LORA_ACK>`, persists in NVS DTN queue, and forwards with randomized anti-collision backoff.
   - Also advertises BLE (`SORYNTH-RL-XXXX`) for nearby relay phone handoff (`#RELAY#`).

3. **`sorynth_node2_gateway/sorynth_node2_gateway.ino`** *(LoRa Internet Gateway)*
   - Receives LoRa SOS packets, captures `RSSI` and `SNR`, returns `<LORA_ACK>`, and stores alerts in persistent NVS DTN queue.
   - **Direct Cloud Uplink**: Sends HTTPS `POST` to Supabase RPC `submit_sos_alert` (and `ingest_lora_relay_packet` when `GW:id,token` is provisioned).
   - **BLE Relay Phone Handoff**: Advertises `SORYNTH-GW-NODE2` so a nearby phone with mobile data can upload queued alerts if Wi-Fi is unavailable.
   - Broadcasts `<LORA_BACKEND_ACK>` back over LoRa once cloud delivery succeeds.

## 2. Long-Range LoRa RF Profile (`433 MHz` Max-Range Mode)

All three sketches share the exact synchronized maximum-range SX1278 RF configuration (~157 dB link budget, `+17 dB+` over default SF7):
- **Frequency**: `433 MHz` (`LORA_BAND = 433E6`)
- **Spreading Factor**: `SF12` (`LORA_SF = 12`, `-137 dBm` sensitivity, LowDataRateOptimize auto-enabled)
- **Bandwidth**: `125 kHz` (`LORA_BW = 125E3`, XO-crystal tolerant)
- **Coding Rate**: `4/8` (`LORA_CR = 8`, maximum FEC redundancy)
- **TX Power**: `+20 dBm` (`LORA_TX_POWER = 20`, 100 mW High-Power PA_BOOST DAC)
- **Preamble / SyncWord**: `12` symbols (`LORA_PREAMBLE = 12`), `0x12` (`LORA_SYNC_WORD = 0x12`), CRC ON

## 3. Shared Hardware Pinout (ESP32 DevKit V1 + RA-02 SX1278 + SSD1306)

| Signal | ESP32 GPIO | Component |
|---|---|---|
| `SCK` | `18` | SX1278 LoRa |
| `MISO` | `19` | SX1278 LoRa |
| `MOSI` | `23` | SX1278 LoRa |
| `NSS / CS` | `5` | SX1278 LoRa |
| `RST` | `14` | SX1278 LoRa |
| `DIO0` | `26` | SX1278 LoRa |
| `SDA` | `21` | SSD1306 OLED |
| `SCL` | `22` | SSD1306 OLED |
| `STATUS_LED` | `2` | Onboard LED |
| `SOS_BTN` | `4` (or `0` BOOT) | Physical SOS Button (to GND) |
| `GPS_RX / TX` | `16 / 17` | Optional NEO-6M GPS |

## 3. Compiling & Uploading via `arduino-cli`

Use `PartitionScheme=huge_app` (required for Node 2 Wi-Fi + TLS + BLE + LoRa):

```powershell
$CLI = "$env:LOCALAPPDATA\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
& $CLI compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware\sorynth_node1_sender
& $CLI upload  --fqbn esp32:esp32:esp32:PartitionScheme=huge_app -p COM5 firmware\sorynth_node1_sender

& $CLI compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware\sorynth_node2_gateway
& $CLI upload  --fqbn esp32:esp32:esp32:PartitionScheme=huge_app -p COM6 firmware\sorynth_node2_gateway
```

## 4. Serial Monitor Runtime Configuration (`115200` baud)

- **Node 1 (`COM5`)**: `SOS`, `SOS:Trapped hiker`, `LOC:12.914142,74.856012`, `STATUS`, `CLEAR_QUEUE`
- **Node 2 (`COM6`)**: `WIFI:MyHotspot,MyPassword`, `GW:ESP32_GW_01,<token>`, `STATUS`, `TEST_SOS`, `CLEAR_QUEUE`
