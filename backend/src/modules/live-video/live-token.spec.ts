import { signLiveKitServerToken, signLiveKitToken } from '../calls/livekit-token.js';

const decode = (t: string) =>
  JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString()) as {
    video: Record<string, unknown>;
  };
const base = {
  apiKey: 'k',
  apiSecret: 's'.repeat(32),
  identity: 'u',
  room: 'r',
  ttlSeconds: 1800,
  now: new Date('2026-12-03T04:30:00Z'),
};

describe('livekit-token extension (slice 8a)', () => {
  it('without publishSources the token is the Phase 6 audio token (microphone only)', () => {
    expect(decode(signLiveKitToken(base)).video['canPublishSources']).toEqual(['microphone']);
  });

  it('publishSources sets exactly the sources given and changes nothing else', () => {
    const audio = decode(signLiveKitToken(base)).video;
    const video = decode(
      signLiveKitToken({ ...base, publishSources: ['microphone', 'camera'] }),
    ).video;
    expect(video['canPublishSources']).toEqual(['microphone', 'camera']);
    expect({ ...video, canPublishSources: null }).toEqual({ ...audio, canPublishSources: null });
    expect(decode(signLiveKitToken({ ...base, publishSources: ['microphone'] })).video).toEqual(
      audio,
    );
  });

  it('server tokens are signed, short and grant exactly one thing', () => {
    const t = signLiveKitServerToken({
      apiKey: 'k',
      apiSecret: 's'.repeat(32),
      grant: 'roomCreate',
      ttlSeconds: 60,
      now: base.now,
    });
    expect(decode(t).video).toEqual({ roomCreate: true });
    expect(t.split('.')).toHaveLength(3);
  });
});
