import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Circle,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L, { type Marker as LeafletMarker } from 'leaflet';
import {
  Crosshair,
  Maximize2,
  Shield,
  Filter,
  Layers,
  Navigation,
  RefreshCw,
  X,
  AlertTriangle,
  MapPin,
} from 'lucide-react';
import { useLiveLocation, type LiveLocationData } from '../../hooks/useLiveLocation';
import {
  toLeafletLatLng,
  parseCoordinate,
  calculateFitBoundsCoords,
  formatCoordinate,
} from '../../utils/coordinateUtils';
import { EmergencyStatusBadge, EmergencyTypeBadge } from '../common/StatusBadge';
import type { Emergency, RescueTeam } from '../../types';

interface TacticalMapProps {
  emergencies: Emergency[];
  rescueTeams: RescueTeam[];
  selectedEmergency: Emergency | null;
  onSelectEmergency: (emergency: Emergency | null) => void;
  heightClass?: string;
  focusTrigger?: number;
}

type MapLayerMode = 'tactical' | 'satellite' | 'terrain' | 'street';

const DEFAULT_CENTER: [number, number] = [12.9141, 74.856];

function createEmergencyIcon(status: Emergency['status'], isSelected: boolean): L.DivIcon {
  const color =
    status === 'RESOLVED'
      ? '#30d158'
      : status === 'IN_ACTION'
      ? '#0a84ff'
      : status === 'ACKNOWLEDGED'
      ? '#ff9f0a'
      : status === 'CANCELLED'
      ? '#8e8e93'
      : '#ff453a';

  const size = isSelected ? 24 : 18;
  const ring = isSelected ? '0 0 0 6px rgba(10,132,255,0.35)' : '0 0 0 3px rgba(255,69,58,0.22)';

  return L.divIcon({
    className: 'sorynth-sos-marker',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:2.5px solid #ffffff;box-shadow:${ring},0 4px 12px rgba(0,0,0,0.45);"></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2 + 4)],
  });
}

function createTeamIcon(): L.DivIcon {
  return L.divIcon({
    className: 'sorynth-team-marker',
    html: `<div style="width:18px;height:18px;border-radius:6px;background:#30d158;border:2px solid #ffffff;box-shadow:0 3px 10px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:#000;font-weight:800;font-size:10px;">R</div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -10],
  });
}

function createCurrentLocationIcon(isPoorAccuracy: boolean): L.DivIcon {
  const bg = isPoorAccuracy ? '#ff9f0a' : '#0a84ff';
  return L.divIcon({
    className: 'sorynth-operator-marker',
    html: `<div style="width:18px;height:18px;border-radius:9999px;background:${bg};border:3px solid #ffffff;box-shadow:0 0 0 6px rgba(10,132,255,0.28);"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -10],
  });
}

interface MapViewControllerProps {
  selectedEmergency: Emergency | null;
  focusTrigger: number;
  markerRefs: React.MutableRefObject<Map<string, LeafletMarker>>;
  fitCoords: [number, number][];
  fitTrigger: number;
  targetFly: { lat: number; lng: number; zoom: number; ts: number } | null;
  currentLocation: LiveLocationData | null;
  isPinMode: boolean;
  onPinSelect: (lat: number, lng: number) => void;
}

const MapViewController: React.FC<MapViewControllerProps> = ({
  selectedEmergency,
  focusTrigger,
  markerRefs,
  fitCoords,
  fitTrigger,
  targetFly,
  currentLocation,
  isPinMode,
  onPinSelect,
}) => {
  const map = useMap();

  useMapEvents({
    click(e) {
      if (isPinMode) {
        onPinSelect(e.latlng.lat, e.latlng.lng);
      }
    },
  });

  useEffect(() => {
    if (!selectedEmergency) return;
    const pt = toLeafletLatLng(selectedEmergency.latitude, selectedEmergency.longitude);
    if (!pt) return;

    const zoom = 16;
    const targetPoint = map.project(pt, zoom);
    const offsetPoint = L.point(targetPoint.x, targetPoint.y - 70);
    const adjustedCenter = map.unproject(offsetPoint, zoom);
    map.flyTo(adjustedCenter, zoom, { duration: 1.2 });

    const marker = markerRefs.current.get(selectedEmergency.id);
    if (marker) {
      marker.openPopup();
    }
  }, [selectedEmergency, focusTrigger, map]);

  useEffect(() => {
    if (!targetFly) return;
    map.flyTo([targetFly.lat, targetFly.lng], targetFly.zoom, { duration: 1.1 });
  }, [targetFly, map]);

  useEffect(() => {
    if (fitTrigger === 0) return;
    if (fitCoords.length > 0) {
      map.fitBounds(fitCoords, { padding: [48, 48], maxZoom: 15 });
    } else if (currentLocation) {
      map.flyTo([currentLocation.latitude, currentLocation.longitude], 14, { duration: 1.0 });
    }
  }, [fitTrigger, fitCoords, currentLocation, map]);

  return null;
};

export const TacticalMap: React.FC<TacticalMapProps> = ({
  emergencies,
  rescueTeams,
  selectedEmergency,
  onSelectEmergency,
  heightClass = 'h-[560px]',
  focusTrigger = 0,
}) => {
  const [mapLayer, setMapLayer] = useState<MapLayerMode>('tactical');
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [isPinMode, setIsPinMode] = useState<boolean>(false);
  const [filterActiveOnly, setFilterActiveOnly] = useState<boolean>(true);
  const [isolateSelected, setIsolateSelected] = useState<boolean>(true);
  const [showTeams, setShowTeams] = useState<boolean>(true);
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [targetFly, setTargetFly] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    ts: number;
  } | null>(null);

  const markerRefs = useRef<Map<string, LeafletMarker>>(new Map());

  useEffect(() => {
    if (selectedEmergency?.id) {
      setIsolateSelected(true);
    }
  }, [selectedEmergency?.id]);

  const {
    location: liveLocation,
    status: gpsStatus,
    errorMessage: gpsErrorMessage,
    retryInstructions: gpsRetryInstructions,
    isAcquiring,
    isWatching,
    isPoorAccuracy: isGpsPoorAccuracy,
    requestLocation,
    setManualLocation,
    toggleLiveTracking,
    clearError,
  } = useLiveLocation();

  const validEmergencies = useMemo(() => {
    if (selectedEmergency && isolateSelected) {
      return parseCoordinate(selectedEmergency.latitude, selectedEmergency.longitude)
        ? [selectedEmergency]
        : [];
    }
    return emergencies.filter((em) => {
      if (!parseCoordinate(em.latitude, em.longitude)) return false;
      if (filterActiveOnly && (em.status === 'RESOLVED' || em.status === 'CANCELLED')) {
        return false;
      }
      return true;
    });
  }, [emergencies, filterActiveOnly, selectedEmergency, isolateSelected]);

  const missingCoordsAlerts = useMemo(() => {
    return emergencies.filter((em) => {
      if (parseCoordinate(em.latitude, em.longitude)) return false;
      return em.status !== 'RESOLVED' && em.status !== 'CANCELLED';
    });
  }, [emergencies]);

  const validTeams = useMemo(() => {
    if (!showTeams) return [];
    return rescueTeams.filter((team) => parseCoordinate(team.latitude, team.longitude) !== null);
  }, [rescueTeams, showTeams]);

  const fitCoords = useMemo(
    () =>
      calculateFitBoundsCoords({
        emergencies: validEmergencies,
        rescueTeams: validTeams,
        showTeams,
        selectedEmergency,
        currentLocation: liveLocation,
      }),
    [validEmergencies, validTeams, showTeams, selectedEmergency, liveLocation]
  );

  const [initialCenter] = useState<[number, number]>(() => {
    if (selectedEmergency) {
      const selPt = toLeafletLatLng(selectedEmergency.latitude, selectedEmergency.longitude);
      if (selPt) return selPt;
    }
    if (fitCoords.length > 0) return fitCoords[0];
    return DEFAULT_CENTER;
  });

  const handleUseCurrentLocation = async () => {
    setIsPinMode(false);
    const loc = await requestLocation();
    if (loc) {
      setTargetFly({ lat: loc.latitude, lng: loc.longitude, zoom: 16, ts: Date.now() });
    }
  };

  const handlePinSelect = (lat: number, lng: number) => {
    const loc = setManualLocation(lat, lng);
    setIsPinMode(false);
    if (loc) {
      setTargetFly({ lat: loc.latitude, lng: loc.longitude, zoom: 16, ts: Date.now() });
    }
  };

  const handleToggleLiveTracking = () => {
    toggleLiveTracking();
  };

  return (
    <div className={`relative w-full ${heightClass} rounded-[22px] overflow-hidden border border-black/[0.08] dark:border-white/[0.12] bg-slate-900`}>
      {/* Floating Top Toolbar */}
      <div className="absolute top-3 left-3 right-3 z-[500] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            onClick={() => setFitTrigger((c) => c + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 dark:bg-[#161618]/90 backdrop-blur-md border border-black/[0.08] dark:border-white/[0.12] text-[11px] font-semibold text-slate-800 dark:text-white shadow-ios-pill hover:opacity-90"
          >
            <Maximize2 className="w-3.5 h-3.5 text-ios-blue" />
            <span>Fit All</span>
          </button>

          {selectedEmergency && (
            <button
              type="button"
              data-testid="isolate-selected-btn"
              onClick={() => setIsolateSelected((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-semibold shadow-ios-pill transition-all ${
                isolateSelected
                  ? 'bg-ios-red text-white border-ios-red'
                  : 'bg-white/90 dark:bg-[#161618]/90 border-black/[0.08] dark:border-white/[0.12] text-slate-800 dark:text-white'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>{isolateSelected ? `Only ${selectedEmergency.emergency_code}` : 'Showing Multiple'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setIsolateSelected(false);
              setFilterActiveOnly((prev) => !prev);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-semibold shadow-ios-pill transition-all ${
              filterActiveOnly && !(selectedEmergency && isolateSelected)
                ? 'bg-ios-red text-white border-ios-red'
                : 'bg-white/90 dark:bg-[#161618]/90 border-black/[0.08] dark:border-white/[0.12] text-slate-800 dark:text-white'
            }`}
          >
            <Filter className="w-3.5 h-3.5" />
            <span>{filterActiveOnly ? 'Active Only' : 'All Alerts'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTeams((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-semibold shadow-ios-pill transition-all ${
              showTeams
                ? 'bg-ios-green/90 text-black border-ios-green'
                : 'bg-white/90 dark:bg-[#161618]/90 border-black/[0.08] dark:border-white/[0.12] text-slate-800 dark:text-white'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Teams ({validTeams.length})</span>
          </button>

          <button
            type="button"
            data-testid="use-current-location-btn"
            onClick={handleUseCurrentLocation}
            disabled={isAcquiring}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ios-blue text-white border border-ios-blue/50 text-[11px] font-semibold shadow-ios-pill hover:bg-ios-blue/90 disabled:opacity-60"
          >
            <Crosshair className={`w-3.5 h-3.5 ${isAcquiring ? 'animate-spin' : ''}`} />
            <span>{isAcquiring ? 'Acquiring GPS...' : 'Use Current Location'}</span>
          </button>

          <button
            type="button"
            data-testid="live-tracking-toggle-btn"
            onClick={handleToggleLiveTracking}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md border text-[11px] font-semibold shadow-ios-pill transition-all ${
              isWatching
                ? 'bg-ios-green text-black border-ios-green'
                : 'bg-white/90 dark:bg-[#161618]/90 border-black/[0.08] dark:border-white/[0.12] text-slate-800 dark:text-white'
            }`}
          >
            <Navigation className={`w-3.5 h-3.5 ${isWatching ? 'animate-pulse' : ''}`} />
            <span>{isWatching ? 'Live GPS: ON' : 'Live GPS: OFF'}</span>
          </button>
        </div>

        {/* 4 Map Layer Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-full bg-white/90 dark:bg-[#161618]/90 backdrop-blur-md border border-black/[0.08] dark:border-white/[0.12] shadow-ios-pill pointer-events-auto">
          <Layers className="w-3.5 h-3.5 text-slate-400 ml-1.5 mr-0.5" />
          <button
            type="button"
            onClick={() => setMapLayer('tactical')}
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all ${
              mapLayer === 'tactical' ? 'bg-ios-blue text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Dark
          </button>
          <button
            type="button"
            onClick={() => setMapLayer('satellite')}
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all ${
              mapLayer === 'satellite' ? 'bg-ios-blue text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Satellite
          </button>
          <button
            type="button"
            onClick={() => setMapLayer('terrain')}
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all ${
              mapLayer === 'terrain' ? 'bg-ios-blue text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Terrain
          </button>
          <button
            type="button"
            onClick={() => setMapLayer('street')}
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all ${
              mapLayer === 'street' ? 'bg-ios-blue text-white' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Street
          </button>
          {mapLayer === 'satellite' && (
            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all border-l border-black/10 dark:border-white/10 pl-2.5 ${
                showLabels ? 'text-[#22D3EE]' : 'text-slate-500 dark:text-slate-400'
              }`}
              title="Toggle city, road, and place name labels"
            >
              Labels: {showLabels ? 'ON' : 'OFF'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsPinMode((v) => !v)}
            className={`px-2.5 py-1 rounded-full text-[10px] font-bold transition-all inline-flex items-center gap-1 border-l border-black/10 dark:border-white/10 pl-2.5 ${
              isPinMode ? 'bg-[#FF5500] text-white' : 'text-slate-600 dark:text-slate-300 hover:text-white'
            }`}
            title="Click anywhere on the map to set exact Command Post location"
          >
            <MapPin className="w-3 h-3" />
            <span>{isPinMode ? 'Click Map...' : 'Pin Post'}</span>
          </button>
        </div>
      </div>

      {/* GPS Status Banner */}
      <div
        data-testid="gps-status-banner"
        className={`absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-md z-[500] rounded-[16px] px-3.5 py-2.5 backdrop-blur-xl border shadow-lg text-xs transition-all ${
          gpsErrorMessage
            ? 'bg-ios-orange/90 text-black border-ios-orange'
            : liveLocation
            ? 'bg-white/90 dark:bg-[#0B1426]/95 text-slate-900 dark:text-white border-black/[0.08] dark:border-cyan-400/20'
            : 'hidden'
        }`}
      >
        {gpsErrorMessage ? (
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-2 font-semibold">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{gpsErrorMessage}</span>
              </div>
              <button
                type="button"
                data-testid="gps-dismiss-error-btn"
                onClick={clearError}
                className="p-0.5 rounded hover:bg-black/10"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {gpsRetryInstructions && (
              <p className="text-[11px] opacity-90">{gpsRetryInstructions}</p>
            )}
            <button
              type="button"
              data-testid="gps-retry-btn"
              onClick={handleUseCurrentLocation}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black text-white text-[10px] font-bold"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry GPS Lock</span>
            </button>
          </div>
        ) : liveLocation ? (
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-mono text-[11px] font-bold">
                OPERATOR COMMAND POST • {formatCoordinate(liveLocation.latitude, liveLocation.longitude, 5)}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-ios-secondary">
                GPS Precision: ±{Math.round(liveLocation.accuracy)}m (Never 100% exact) • Status: {gpsStatus}
              </p>
            </div>
            <button
              type="button"
              data-testid="gps-retry-btn"
              onClick={handleUseCurrentLocation}
              className="p-1.5 rounded-full bg-ios-blue/15 text-ios-blue hover:bg-ios-blue/25"
              title="Refresh Current Location"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="gps-dismiss-error-btn"
              onClick={clearError}
              className="hidden"
              aria-hidden="true"
            />
          </div>
        ) : null}
      </div>

      {/* Single Leaflet MapContainer */}
      <MapContainer
        center={initialCenter}
        zoom={13}
        className="w-full h-full z-10"
        zoomControl={true}
      >
        {mapLayer === 'tactical' && (
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            className="tactical-dark-tiles"
          />
        )}
        {mapLayer === 'satellite' && (
          <>
            <TileLayer
              attribution="Tiles &copy; Esri"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              className="tactical-satellite-tiles"
            />
            {showLabels && (
              <>
                <TileLayer
                  attribution="Roads &copy; Esri"
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}"
                  zIndex={350}
                  opacity={0.78}
                />
                <TileLayer
                  attribution="Places &copy; Esri"
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
                  zIndex={400}
                />
              </>
            )}
          </>
        )}
        {mapLayer === 'terrain' && (
          <TileLayer
            attribution="Map data &copy; OpenTopoMap"
            url="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png"
          />
        )}
        {mapLayer === 'street' && (
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
        )}

        <MapViewController
          selectedEmergency={selectedEmergency}
          focusTrigger={focusTrigger}
          markerRefs={markerRefs}
          fitCoords={fitCoords}
          fitTrigger={fitTrigger}
          targetFly={targetFly}
          currentLocation={liveLocation}
          isPinMode={isPinMode}
          onPinSelect={handlePinSelect}
        />

        {/* Operator Live Location Accuracy Circle + Marker */}
        {liveLocation && (
          <>
            <Circle
              center={[liveLocation.latitude, liveLocation.longitude]}
              radius={liveLocation.accuracy}
              pathOptions={{
                color: isGpsPoorAccuracy ? '#ff9f0a' : '#0a84ff',
                fillColor: isGpsPoorAccuracy ? '#ff9f0a' : '#0a84ff',
                fillOpacity: 0.14,
                weight: 1.5,
              }}
            />
            <Marker
              position={[liveLocation.latitude, liveLocation.longitude]}
              icon={createCurrentLocationIcon(isGpsPoorAccuracy)}
            >
              <Popup>
                <div className="text-xs space-y-1">
                  <p className="font-bold">OPERATOR COMMAND POST</p>
                  <p className="font-mono text-[11px]">
                    {formatCoordinate(liveLocation.latitude, liveLocation.longitude, 6)}
                  </p>
                  <p className="text-[11px] opacity-80">
                    GPS Precision: ±{Math.round(liveLocation.accuracy)}m (Never 100% exact)
                  </p>
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {/* SOS Emergency Markers */}
        {validEmergencies.map((em) => {
          const latLng = toLeafletLatLng(em.latitude, em.longitude);
          if (!latLng) return null;
          const isSelected = selectedEmergency?.id === em.id;

          return (
            <Marker
              key={em.id}
              position={latLng}
              icon={createEmergencyIcon(em.status, isSelected)}
              ref={(ref) => {
                if (ref) {
                  markerRefs.current.set(em.id, ref);
                } else {
                  markerRefs.current.delete(em.id);
                }
              }}
              eventHandlers={{
                click: () => onSelectEmergency(em),
              }}
            >
              <Popup>
                <div className="space-y-1.5 min-w-[200px] text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-extrabold">{em.emergency_code}</span>
                    <EmergencyStatusBadge status={em.status} size="sm" />
                  </div>
                  <EmergencyTypeBadge type={em.emergency_type} />
                  <p className="font-semibold">
                    {em.sender_name || (em.is_guest ? 'Guest Citizen' : 'Verified Sender')}
                  </p>
                  {em.custom_message && (
                    <p className="text-[11px] opacity-85">{em.custom_message}</p>
                  )}
                  {Array.isArray(em.relay_path) && em.relay_path.length > 0 && (
                    <p className="font-mono text-[10px] text-ios-cyan">
                      Relay: {em.relay_path.join(' → ')}
                    </p>
                  )}
                  <p className="font-mono text-[10px] opacity-75">
                    {formatCoordinate(em.latitude, em.longitude, 5)} • {em.communication_method}
                  </p>
                </div>
              </Popup>
            </Marker>
          );
        })}

        {/* Rescue Team Markers */}
        {validTeams.map((team) => {
          const latLng = toLeafletLatLng(team.latitude, team.longitude);
          if (!latLng) return null;

          return (
            <Marker
              key={team.id}
              position={latLng}
              icon={createTeamIcon()}
            >
              <Popup>
                <div className="space-y-1 text-xs min-w-[170px]">
                  <p className="font-bold">{team.team_name}</p>
                  <p className="text-[11px] opacity-80">Zone: {team.jurisdiction_zone}</p>
                  <p className="text-[11px] font-semibold">Status: {team.status}</p>
                  <p className="font-mono text-[10px] opacity-75">{team.contact_phone}</p>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>

      {missingCoordsAlerts.length > 0 && (
        <div className="absolute bottom-3 left-3 z-[500] px-3 py-1.5 rounded-full bg-ios-orange/90 text-black text-[11px] font-bold shadow-ios-pill flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>
            {missingCoordsAlerts.length} active alert(s) without GPS fix (unplotted)
          </span>
        </div>
      )}
    </div>
  );
};
