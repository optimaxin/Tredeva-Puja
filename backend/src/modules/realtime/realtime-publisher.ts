/**
 * ONE `REALTIME_PUBLISHER` token exists: slice 6a owns it (modules/notifications/realtime-publisher.ts, a delegate
 * that defaults to a no-op). This file re-exports it; RealtimeGateway calls `delegate.use(this)` when the Socket.IO
 * server attaches, so everything that injects REALTIME_PUBLISHER reaches the real server without an override.
 */
export {
  NoopRealtimePublisher,
  REALTIME_PUBLISHER,
  RealtimePublisherDelegate,
  RealtimePublisherModule,
  type RealtimePublisher,
} from '../notifications/realtime-publisher.js';

export const userRoom = (userId: string): string => `user:${userId}`;
export const bookingRoom = (bookingId: string): string => `booking:${bookingId}`;
