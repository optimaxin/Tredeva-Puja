"use client";

import { Component, lazy, Suspense, useSyncExternalStore, type ReactNode } from "react";
import type { AddressMapProps } from "./address-map";

/** The only import of the heavy map module: the chunk loads on first render of the form. */
const AddressMap = lazy(() => import("./address-map"));

const subscribe = () => () => {};

/** Catches a failed chunk load (offline, blocked) and hands control to the text fallback. */
class MapBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Client-only, lazily loaded map. Renders `fallback` on the server and until the chunk is
 * ready; renders nothing if it fails (the parent shows its own text-only message).
 */
export function LazyAddressMap({
  fallback,
  ...props
}: AddressMapProps & { fallback: ReactNode }) {
  const isClient = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  if (!isClient) return <>{fallback}</>;
  return (
    <MapBoundary onError={props.onError}>
      <Suspense fallback={fallback}>
        <AddressMap {...props} />
      </Suspense>
    </MapBoundary>
  );
}
