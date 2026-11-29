import type { CreateRoomInput, LiveKitServerApi, StartRecordingInput } from '../livekit-api.js';
import { LiveKitApiError } from '../livekit-api.js';

/** In-process LiveKit server API for dev and tests: records every call and can be told to fail. */
export class FakeLiveKitServerApi implements LiveKitServerApi {
  configured = true;
  readonly rooms: CreateRoomInput[] = [];
  readonly recordings: (StartRecordingInput & { egressId: string })[] = [];
  readonly stopped: string[] = [];
  failCreateRoom = 0;
  failStartRecording = 0;
  failStop = false;
  private seq = 0;

  isConfigured(): boolean {
    return this.configured;
  }

  createRoom(input: CreateRoomInput): Promise<void> {
    if (this.failCreateRoom > 0) {
      this.failCreateRoom--;
      return Promise.reject(new LiveKitApiError('boom', 503, 'unavailable'));
    }
    this.rooms.push(input);
    return Promise.resolve();
  }

  startRoomRecording(input: StartRecordingInput): Promise<{ egressId: string }> {
    if (this.failStartRecording > 0) {
      this.failStartRecording--;
      return Promise.reject(new LiveKitApiError('boom', 503, 'unavailable'));
    }
    const egressId = `EG_fake${++this.seq}`;
    this.recordings.push({ ...input, egressId });
    return Promise.resolve({ egressId });
  }

  stopEgress(egressId: string): Promise<void> {
    if (this.failStop) return Promise.reject(new LiveKitApiError('boom', 503, null));
    this.stopped.push(egressId);
    return Promise.resolve();
  }
}
