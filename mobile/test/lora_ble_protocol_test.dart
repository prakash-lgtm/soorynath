import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:sorynth/core/constants/app_constants.dart';
import 'package:sorynth/data/models/emergency_model.dart';
import 'package:sorynth/data/services/bluetooth_service.dart';

void main() {
  group('SorynthBleProtocol - CRC-16, Chunking, ACK & Relay Bridge', () {
    test('CRC-16/IBM matches ESP32 Node 1 reference test vectors', () {
      expect(
        SorynthBleProtocol.calculateCrc16Ibm(utf8.encode('123456789')),
        0x4B37,
      );
      expect(
        SorynthBleProtocol.calculateCrc16Ibm(utf8.encode('SORYNTH')),
        0x8B83,
      );
      expect(
        SorynthBleProtocol.calculateCrc16Ibm(const []),
        0xFFFF,
      );
    });

    test('Chunk framing splits payload into valid #SORYNTH# frames with CRC-16/IBM', () {
      const jsonPayload =
          '{"id":"SOR100001","t":"MEDICAL","lat":12.914142,"lng":74.856012,"acc":5,"hops":0,"g":1,"n":"Rohan","m":"Need oxygen"}';

      final frames = SorynthBleProtocol.buildChunkFrames(
        'SOR100001',
        jsonPayload,
        maxChunkBytes: 45,
      );

      expect(frames.length, greaterThan(1));

      final reconstructed = StringBuffer();
      for (int i = 0; i < frames.length; i++) {
        final frame = frames[i];
        expect(frame.startsWith('#SORYNTH#SOR100001#${i + 1}/${frames.length}#'), isTrue);

        final secondHash = frame.indexOf('#', frame.indexOf('#', 9) + 1);
        final lastHash = frame.lastIndexOf('#');
        final chunk = frame.substring(secondHash + 1, lastHash);
        final crcHex = frame.substring(lastHash + 1);

        final expectedCrc = SorynthBleProtocol.formatCrcHex(
          SorynthBleProtocol.calculateCrc16Ibm(utf8.encode(chunk)),
        );
        expect(crcHex, expectedCrc);
        reconstructed.write(chunk);
      }

      expect(reconstructed.toString(), jsonPayload);
    });

    test('Compact LoRa OTA envelope fits within SX1278 255-byte FIFO limit up to 5 hops', () {
      final em = EmergencyModel(
        emergencyId: 'SOR998877',
        personId: 'GUEST_A1B2C3',
        personName: 'Rohan Sharma Long Surname Here',
        phone: '+919876543210999999',
        latitude: 12.914142,
        longitude: 74.856012,
        accuracy: 6.4,
        emergencyType: EmergencyType.naturalDisaster,
        message: 'Landslide blocked highway near hill pass; 4 people stranded without signal.',
        communicationMethod: CommunicationMethod.bluetoothLora,
        status: EmergencyStatus.queuedLocally,
        timestamp: DateTime(2026, 11, 26, 12, 0),
        isGuest: true,
      );

      final blePayload = em.toLoRaPayload();
      // Node 1 strips redundant BLE fields ('ts', 'hops') and caps 'm' to fit 5-hop path
      final otaMap = <String, dynamic>{
        'id': blePayload['id'],
        't': blePayload['t'],
        'lat': blePayload['lat'],
        'lng': blePayload['lng'],
        'acc': blePayload['acc'],
        'g': blePayload['g'],
        if (blePayload['n'] != null) 'n': blePayload['n'],
        if (blePayload['p'] != null) 'p': blePayload['p'],
        'm': (blePayload['m'] as String).length > 28
            ? (blePayload['m'] as String).substring(0, 28)
            : blePayload['m'],
      };
      final compactJson = jsonEncode(otaMap);
      // Simulate worst-case 5-hop LoRa header:
      const worstCase5HopHeader =
          '<LORA_SOS2>#SOR998877#5#5#N1_A1B2#N1_A1B2,RL_1111,RL_2222,RL_3333,RL_4444,GW_5555#';
      final otaLength = utf8.encode(worstCase5HopHeader + compactJson).length;

      expect(otaLength, lessThanOrEqualTo(255));
    });

    test('Parses ESP32 text #ACK# events and legacy JSON LORA_ACK events', () {
      final chunkAck = SorynthBleProtocol.parseAckMessage('#ACK#SOR100001#2#OK');
      expect(chunkAck, isNotNull);
      expect(chunkAck!.isChunkAck, isTrue);
      expect(chunkAck.chunkSeq, 2);

      final crcErr = SorynthBleProtocol.parseAckMessage('#ACK#SOR100001#1#CRC_ERROR');
      expect(crcErr, isNotNull);
      expect(crcErr!.isCrcError, isTrue);

      final gwAck = SorynthBleProtocol.parseAckMessage('#ACK#SOR100001#NODE2_CONFIRMED#OK#GW_A1B2#2#-74');
      expect(gwAck, isNotNull);
      expect(gwAck!.isNode2Confirmed, isTrue);
      expect(gwAck.nodeId, 'GW_A1B2');
      expect(gwAck.hopCount, 2);
      expect(gwAck.rssi, -74);

      final backendAck = SorynthBleProtocol.parseAckMessage('#ACK#SOR100001#BACKEND_DELIVERED#OK');
      expect(backendAck, isNotNull);
      expect(backendAck!.isBackendDelivered, isTrue);

      final jsonAck = SorynthBleProtocol.parseAckMessage(
        '{"event":"LORA_ACK","emergency_id":"SOR100001","node_id":"ESP32_RELAY_4B","gateway_reached":true,"hop_count":2,"rssi":-82}',
      );
      expect(jsonAck, isNotNull);
      expect(jsonAck!.isBackendDelivered, isTrue);
      expect(jsonAck.hopCount, 2);
    });

    test('Parses #RELAY# packet pushed by Gateway or Relay node for BLE Phone bridge', () {
      const relayMsg =
          '#RELAY#SOR555111#2#N1_A1B2,GW_C3D4#{"id":"SOR555111","t":"FIRE","lat":12.91,"lng":74.85,"acc":10,"g":1,"n":"Asha","m":"Forest fire"}';

      final parsed = SorynthBleProtocol.parseRelayPush(relayMsg);
      expect(parsed, isNotNull);
      expect(parsed!.messageId, 'SOR555111');
      expect(parsed.hopCount, 2);
      expect(parsed.relayPath, ['N1_A1B2', 'GW_C3D4']);
      expect(parsed.payload['t'], 'FIRE');
      expect(parsed.payload['n'], 'Asha');
    });

    test('BLE device name filtering separates Node 1 Sender from Gateway/Relay nodes', () {
      expect(FlutterBluePlusBluetoothService.isVictimSenderNodeName('SORYNTH-NODE1'), isTrue);
      expect(FlutterBluePlusBluetoothService.isVictimSenderNodeName('SORYNTH-GW-NODE2'), isFalse);
      expect(FlutterBluePlusBluetoothService.isVictimSenderNodeName('SORYNTH-RL_4B12'), isFalse);

      expect(FlutterBluePlusBluetoothService.isRelayBridgeNodeName('SORYNTH-GW-NODE2'), isTrue);
      expect(FlutterBluePlusBluetoothService.isRelayBridgeNodeName('SORYNTH-RL_4B12'), isTrue);
      expect(FlutterBluePlusBluetoothService.isRelayBridgeNodeName('SORYNTH-NODE1'), isFalse);
    });
  });
}
