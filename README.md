# SORYNTH (`soorynath`)

> **SIGNAL BEYOND BOUNDARIES** — Hybrid Internet, Bluetooth LE Mesh & 433 MHz LoRa Emergency SOS System

SORYNTH is a multi-tier emergency SOS platform designed for disaster zones and dead-network environments. When cellular or Wi-Fi connectivity is unavailable, distress alerts and GPS coordinates fall back seamlessly across phone-to-phone Bluetooth Low Energy (BLE) Store-Carry-Forward mesh relays and ESP32 + SX1278 LoRa radio nodes until reaching an internet-enabled gateway and the Rescue Command Dashboard.

---

## System Architecture

```text
[Victim Phone (Flutter App)]
   ├── Online ──────────────────────────────► [Supabase Cloud RPC: submit_sos_alert] ──► [Rescue Command Dashboard]
   └── Offline Failover (BLE GATT 6E400001 + CRC-16/IBM #SORYNTH# chunks)
         ├──► [Nearby SORYNTH Phone] (Android Foreground BLE GATT Server + Headless Uploader / DTN Queue)
         └──► [ESP32 Node 1 Sender] ──(433 MHz LoRa SF12)──► [Relay Node] ──► [ESP32 Node 2 Gateway]
                                                                                  ├── Wi-Fi Direct ──► [Supabase]
                                                                                  └── BLE #RELAY#  ──► [Nearby Online Phone] ──► [Supabase]
```

### Delivery & Failover Tiers
1. **Direct Cloud Dispatch**: Uploads SOS coordinates, accuracy (`±m`), emergency type, and notes straight to Supabase (`submit_sos_alert`).
2. **Phone-to-Phone BLE Mesh (`SorynthMeshForegroundService`)**: Every SORYNTH phone runs an Android Foreground Service hosting a BLE GATT Server + Advertiser (`PH_XXXX`). Offline phones push CRC-16/IBM chunked SOS packets to nearby SORYNTH phones; online peers upload headlessly even if the app UI is closed, while offline peers store packets in a durable DTN transit queue for later sync or relay.
3. **433 MHz LoRa Multi-Hop Radio Mesh (`firmware/`)**: Hardware ESP32 + SX1278 nodes (`Node 1` → `Relay` → `Node 2 Gateway`) carry compact SOS payloads over long-range `SF12 / 125 kHz / CR 4/8 / +20 dBm` LoRa radio with hop tracking (`TTL=5`), duplicate suppression, and `<LORA_ACK>` / `<LORA_BACKEND_ACK>` verification.

---

## Repository Structure

```text
SORYNTH/
├── mobile/                     # Flutter Android app + Kotlin BLE Mesh Foreground Service
│   ├── lib/                    # Riverpod state, GoRouter navigation, GPS/BLE/DTN services
│   ├── android/                # AndroidManifest, MainActivity, SorynthMeshForegroundService
│   ├── test/                   # Unit & widget test suite
│   └── README.md               # Mobile architecture & BLE/LoRa details
│
├── dashboard/                  # React 19 + TypeScript + Vite Rescue Command Dashboard
│   ├── src/components/         # Tactical Leaflet Map, KPI Grid, LoRa Monitor, Drawers
│   ├── src/pages/              # Overview, Live Emergencies, Map, Network, Teams, Admin/Operator
│   ├── src/sql/                # Supabase RBAC & trigger SQL migrations
│   └── README.md               # Dashboard modules & backend setup
│
└── firmware/                   # Arduino/ESP32 sketches for SX1278 433 MHz LoRa mesh
    ├── sorynth_node1_sender/   # Victim field node (BLE GATT + button/serial SOS + NVS DTN queue)
    ├── sorynth_relay_node/     # Intermediate LoRa repeater + BLE relay handoff
    ├── sorynth_node2_gateway/  # LoRa-to-Supabase Wi-Fi gateway + BLE #RELAY# server
    └── README.md               # Hardware pinout, RF profile & arduino-cli upload guide
```

---

## Quick Start

### 1. Rescue Command Dashboard (`dashboard/`)
Requirements: Node.js 18+, npm 9+

```bash
cd dashboard
npm install
npm run dev -- --port 5173
```

Other scripts:
```bash
npm run lint
npm run test
npm run build
```

### 2. Mobile Application (`mobile/`)
Requirements: Flutter SDK, Android SDK

> **Note:** `mobile/lib/core/config/supabase_credentials.dart` and signing keystores are gitignored—provide your Supabase credentials configuration locally before building.

```bash
cd mobile
flutter pub get
flutter analyze --no-fatal-infos
flutter test
flutter build apk --release -Pkotlin.incremental=false
```

The release APK is generated at `mobile/build/app/outputs/flutter-apk/app-release.apk`.

### 3. ESP32 + SX1278 Firmware (`firmware/`)
Use `PartitionScheme=huge_app` with `arduino-cli` (or Arduino IDE) for ESP32 DevKit V1 + SX1278 + SSD1306:

```powershell
$CLI = "$env:LOCALAPPDATA\Programs\Arduino IDE\resources\app\lib\backend\resources\arduino-cli.exe"
& $CLI compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware\sorynth_node1_sender
& $CLI compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware\sorynth_relay_node
& $CLI compile --fqbn esp32:esp32:esp32:PartitionScheme=huge_app firmware\sorynth_node2_gateway
```

See [firmware/README.md](firmware/README.md) for wiring pins, Serial Monitor commands (`WIFI:`, `GW:`, `SOS`, `LOC:`), and upload flags.

---

## Component Documentation

- [Mobile Application README](mobile/README.md)
- [Rescue Command Dashboard README](dashboard/README.md)
- [ESP32 LoRa Firmware README](firmware/README.md)
