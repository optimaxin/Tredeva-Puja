"use client";

/**
 * MapLibre pin picker. This module is only ever reached through React.lazy from
 * ./address-map-lazy, so maplibre-gl (about 800 KB) and its CSS load only on the address form
 * and never touch any other page's bundle. Tiles: OpenFreeMap (no API key).
 */
import "maplibre-gl/dist/maplibre-gl.css";
import { Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import {
  circleRing,
  getMapStyle,
  openFreeMapStyle,
  ringBounds,
  serviceAreaGeoJson,
  type MapStyleConfig,
} from "@/lib/maps";

const AREA_SOURCE = "service-area";

/** Geographic centre of India, used before a pin exists. */
const INDIA_CENTER: [number, number] = [78.9629, 20.5937];
const PIN_ZOOM = 15;
/** Give up (and let the form fall back to text entry) if the style has not loaded by then. */
const LOAD_TIMEOUT_MS = 15_000;

let workerConfigured = false;
/**
 * maplibre-gl 6 finds its worker next to its own script, which breaks once a bundler has moved
 * the code into a chunk. Point it at the file the bundler emits for this URL instead.
 */
function configureWorker() {
  if (workerConfigured) return;
  workerConfigured = true;
  try {
    setWorkerUrl(
      new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString(),
    );
  } catch {
    // Keep the library default.
  }
}

export interface AddressMapProps {
  latitude: number | null;
  longitude: number | null;
  /** User clicked the map or dragged the pin. */
  onPick: (latitude: number, longitude: number) => void;
  /** The map could not start or load: the parent shows the text-only fallback. */
  onError: () => void;
  /** Accessible name of the map region. */
  label: string;
  /**
   * Draws a service-area circle of this radius (km) around the pin and keeps it in view when the
   * radius changes. Leave undefined for the plain pin picker.
   */
  radiusKm?: number | null;
  /** Fly the camera to a point (for example after an address lookup). Re-fires when `id` changes. */
  focus?: { latitude: number; longitude: number; zoom: number; id: number } | null;
}

export default function AddressMap({
  latitude,
  longitude,
  onPick,
  onError,
  label,
  radiusKm,
  focus = null,
}: AddressMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const placeMarkerRef = useRef<((lng: number, lat: number) => void) | null>(null);
  // Always call the latest callbacks without rebuilding the map.
  const callbacks = useRef({ onPick, onError });
  useEffect(() => {
    callbacks.current = { onPick, onError };
  });
  // The latest pin, so a map that is rebuilt (provider fallback) starts where the user's pin is.
  const latest = useRef({ latitude, longitude, radiusKm });
  useEffect(() => {
    latest.current = { latitude, longitude, radiusKm };
  });
  const drawAreaRef = useRef<(() => void) | null>(null);
  // AWS Maps when a key is configured; if it cannot load (blocked domain, quota) fall back to
  // OpenFreeMap before giving up on the map altogether.
  const [mapStyle, setMapStyle] = useState<MapStyleConfig>(() => getMapStyle());

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let loaded = false;
    let disposed = false;
    let map: MapLibreMap;

    const fail = () => {
      if (disposed || loaded) return;
      if (mapStyle.provider === "aws") {
        setMapStyle(openFreeMapStyle());
        return;
      }
      callbacks.current.onError();
    };

    try {
      configureWorker();
      const { latitude: lat, longitude: lng } = latest.current;
      const hasPin = lat !== null && lng !== null;
      map = new MapLibreMap({
        container: el,
        style: mapStyle.styleUrl,
        transformRequest: mapStyle.transformRequest,
        center: hasPin ? [lng, lat] : INDIA_CENTER,
        zoom: hasPin ? PIN_ZOOM : 4,
        attributionControl: { compact: true },
        // Two-finger pan on touch screens so the map never traps page scrolling.
        cooperativeGestures: true,
      });
    } catch {
      // No WebGL, blocked worker, etc.
      callbacks.current.onError();
      return;
    }
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");

    const placeMarker = (lng: number, lat: number) => {
      if (!markerRef.current) {
        const marker = new Marker({ draggable: true, color: "#7a5c0e" })
          .setLngLat([lng, lat])
          .addTo(map);
        marker.on("dragend", () => {
          const p = marker.getLngLat();
          callbacks.current.onPick(p.lat, p.lng);
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLngLat([lng, lat]);
      }
    };

    placeMarkerRef.current = placeMarker;
    if (latest.current.latitude !== null && latest.current.longitude !== null) {
      placeMarker(latest.current.longitude, latest.current.latitude);
    }

    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    // The service-area circle: one GeoJSON source, a soft fill and an outline.
    const drawArea = () => {
      if (disposed || !map.isStyleLoaded()) return;
      const { latitude: lat, longitude: lng, radiusKm: km } = latest.current;
      if (km === undefined) return; // plain pin picker
      const data = serviceAreaGeoJson(lat, lng, km) as never;
      const source = map.getSource(AREA_SOURCE);
      if (source && "setData" in source) {
        (source as { setData: (d: never) => void }).setData(data);
        return;
      }
      map.addSource(AREA_SOURCE, { type: "geojson", data });
      map.addLayer({
        id: `${AREA_SOURCE}-fill`,
        type: "fill",
        source: AREA_SOURCE,
        paint: { "fill-color": "#c9a84c", "fill-opacity": 0.18 },
      });
      map.addLayer({
        id: `${AREA_SOURCE}-line`,
        type: "line",
        source: AREA_SOURCE,
        paint: { "line-color": "#7a5c0e", "line-width": 2 },
      });
    };
    drawAreaRef.current = drawArea;

    map.on("load", () => {
      loaded = true;
      clearTimeout(timer);
      drawArea();
    });
    map.on("error", fail);
    map.on("click", (event) => {
      placeMarker(event.lngLat.lng, event.lngLat.lat);
      callbacks.current.onPick(event.lngLat.lat, event.lngLat.lng);
    });

    return () => {
      disposed = true;
      clearTimeout(timer);
      markerRef.current?.remove();
      markerRef.current = null;
      placeMarkerRef.current = null;
      drawAreaRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [mapStyle]);

  // Keep the marker in step with the coordinate fields.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (latitude === null || longitude === null) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    const current = markerRef.current?.getLngLat();
    // Clicks and drags report coordinates rounded to 6 places; ignore that round trip.
    if (
      current &&
      Math.abs(current.lat - latitude) < 1e-5 &&
      Math.abs(current.lng - longitude) < 1e-5
    ) {
      return;
    }
    placeMarkerRef.current?.(longitude, latitude);
    // Typed coordinates: bring the pin into view only if it is not already visible.
    if (!map.getBounds().contains([longitude, latitude])) {
      map.easeTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom(), 12) });
    }
  }, [latitude, longitude]);

  // Redraw the service-area circle when the pin or radius changes; keep the whole circle in
  // view when the radius changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || radiusKm === undefined) return;
    drawAreaRef.current?.();
    if (
      latitude !== null &&
      longitude !== null &&
      radiusKm !== null &&
      Number.isFinite(radiusKm) &&
      radiusKm > 0 &&
      map.isStyleLoaded()
    ) {
      map.fitBounds(ringBounds(circleRing(latitude, longitude, radiusKm, 16)), {
        padding: 32,
        duration: 300,
        maxZoom: 15,
      });
    }
    // The camera follows the radius only; moving the pin must not zoom the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radiusKm]);
  useEffect(() => {
    drawAreaRef.current?.();
  }, [latitude, longitude]);

  // Camera moves requested by the parent (an address lookup found a place).
  const focusId = focus?.id;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    map.easeTo({
      center: [focus.longitude, focus.latitude],
      zoom: focus.zoom,
      duration: 900,
    });
    // Only when a new lookup result arrives, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  return (
    <div
      ref={container}
      role="group"
      aria-label={label}
      className="h-64 w-full overflow-hidden rounded-lg border border-ctx-line bg-cream sm:h-80"
    />
  );
}
