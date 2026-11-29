import { buildFfmpegArgs } from './ffmpeg-args.js';
import { ffprobeArgs, parseFfprobe, PermanentTranscodeError } from './ffprobe.js';
import { buildMasterPlaylist } from './master-playlist.js';
import { gopFrames, outputFps, planRenditions } from './renditions.js';
import { probeJson } from './testing/fake-runner.js';

describe('parseFfprobe', () => {
  it('reads duration (rounded up), size, fps, audio and codec', () => {
    const p = parseFfprobe(probeJson());
    expect(p).toMatchObject({
      durationSeconds: 755,
      width: 1920,
      height: 1080,
      hasAudio: true,
      videoCodec: 'h264',
    });
    expect(p.fps).toBeCloseTo(29.97, 2);
  });

  it('swaps width and height for a rotated phone video', () => {
    const p = parseFfprobe(probeJson({ width: 1920, height: 1080, rotate: -90 }));
    expect(p).toMatchObject({ width: 1080, height: 1920 });
  });

  it('reports no audio, and skips cover art as the video stream', () => {
    expect(parseFfprobe(probeJson({ audio: false })).hasAudio).toBe(false);
    const withCover = {
      streams: [
        { codec_type: 'video', width: 600, height: 600, disposition: { attached_pic: 1 } },
        { codec_type: 'video', width: 1280, height: 720, avg_frame_rate: '25/1' },
      ],
      format: { duration: '10' },
    };
    expect(parseFfprobe(withCover)).toMatchObject({ width: 1280, height: 720, fps: 25 });
  });

  it('falls back to r_frame_rate, then 25 fps, and to the stream duration', () => {
    const j = {
      streams: [
        { codec_type: 'video', width: 640, height: 360, r_frame_rate: '24/1', duration: '3.2' },
      ],
    };
    expect(parseFfprobe(j)).toMatchObject({ fps: 24, durationSeconds: 4 });
    const k = {
      streams: [
        { codec_type: 'video', width: 640, height: 360, avg_frame_rate: '0/0', duration: '3' },
      ],
    };
    expect(parseFfprobe(k).fps).toBe(25);
  });

  it.each([
    ['not an object', null],
    ['no streams', {}],
    ['audio only', probeJson({ video: false })],
    ['no duration', { streams: [{ codec_type: 'video', width: 10, height: 10 }], format: {} }],
    ['zero duration', probeJson({ duration: '0' })],
    ['NaN duration', probeJson({ duration: 'N/A' })],
    ['too long', probeJson({ duration: String(7 * 3600) })],
  ])('refuses permanently: %s', (_n, json) => {
    expect(() => parseFfprobe(json)).toThrow(PermanentTranscodeError);
  });

  it('builds an ffprobe argv with the path as the last element', () => {
    const a = ffprobeArgs('/tmp/x/source.mp4');
    expect(a[a.length - 1]).toBe('/tmp/x/source.mp4');
    expect(a).toContain('json');
  });
});

describe('planRenditions (never upscale)', () => {
  const probe = (height: number, width = Math.round((height * 16) / 9 / 2) * 2) =>
    parseFfprobe(probeJson({ width, height }));

  it('1080p source: 480, 720 and 1080 with even widths', () => {
    const plan = planRenditions(probe(1080));
    expect(plan.map((r) => [r.name, r.width, r.height])).toEqual([
      ['v480', 854, 480],
      ['v720', 1280, 720],
      ['v1080', 1920, 1080],
    ]);
  });

  it('720p source skips 1080; 900p source stops at 720; 2160p source stops at 1080', () => {
    expect(planRenditions(probe(720)).map((r) => r.name)).toEqual(['v480', 'v720']);
    expect(planRenditions(probe(900)).map((r) => r.name)).toEqual(['v480', 'v720']);
    expect(planRenditions(probe(2160)).map((r) => r.name)).toEqual(['v480', 'v720', 'v1080']);
  });

  it('480p source gets exactly one rendition', () => {
    expect(planRenditions(probe(480)).map((r) => r.name)).toEqual(['v480']);
  });

  it('a source below 480 keeps its own height in the v480 slot with a scaled bitrate', () => {
    const [r, ...rest] = planRenditions(probe(360, 640));
    expect(rest).toHaveLength(0);
    expect(r).toMatchObject({ name: 'v480', height: 360, width: 640 });
    expect(r!.videoKbps).toBeLessThan(1000);
    expect(r!.videoKbps).toBeGreaterThanOrEqual(150);
    expect(planRenditions(probe(101, 99))[0]!.height % 2).toBe(0);
  });

  it('never plans a rendition taller than the source, whatever the source', () => {
    for (const h of [100, 240, 360, 479, 480, 481, 719, 720, 1000, 1079, 1080, 1440, 4320]) {
      for (const r of planRenditions(probe(h)))
        expect(r.height).toBeLessThanOrEqual(Math.max(h, 2));
    }
  });

  it('declares a peak above the average and no audio bitrate without audio', () => {
    const [r] = planRenditions(parseFfprobe(probeJson({ audio: false })));
    expect(r!.audioKbps).toBe(0);
    expect(r!.bandwidth).toBeGreaterThan(r!.averageBandwidth);
  });

  it('uses a constant frame rate in 15..30 and a GOP of exactly one segment', () => {
    expect(outputFps(29.97)).toBe(30);
    expect(outputFps(25)).toBe(25);
    expect(outputFps(60)).toBe(30);
    expect(outputFps(5)).toBe(15);
    expect(gopFrames(30)).toBe(180);
    expect(gopFrames(25)).toBe(150);
  });
});

describe('buildFfmpegArgs', () => {
  const rendition = planRenditions(parseFfprobe(probeJson()))[1]!; // v720
  const args = buildFfmpegArgs({
    inputPath: '/work/source.mp4',
    outDir: '/work/out/v720',
    rendition,
    sourceFps: 29.97,
    hasAudio: true,
  });
  const after = (flag: string) => args[args.indexOf(flag) + 1];

  it('encodes H.264 Main + AAC 128k to 6 s VOD HLS with a GOP of one segment', () => {
    expect(after('-c:v')).toBe('libx264');
    expect(after('-profile:v')).toBe('main');
    expect(after('-c:a')).toBe('aac');
    expect(after('-b:a')).toBe('128k');
    expect(after('-vf')).toBe('scale=-2:720');
    expect(after('-b:v')).toBe('2500k');
    expect(after('-r')).toBe('30');
    expect(after('-g')).toBe('180');
    expect(after('-keyint_min')).toBe('180');
    expect(after('-sc_threshold')).toBe('0');
    expect(after('-hls_time')).toBe('6');
    expect(after('-hls_playlist_type')).toBe('vod');
    expect(after('-hls_list_size')).toBe('0');
    expect(after('-hls_segment_filename')).toBe('/work/out/v720/seg_%05d.ts');
    expect(args[args.length - 1]).toBe('/work/out/v720/index.m3u8');
  });

  it('takes the input right after -i and every value is a separate argv element (no shell string)', () => {
    expect(after('-i')).toBe('/work/source.mp4');
    expect(args.every((a) => typeof a === 'string')).toBe(true);
    const weird = buildFfmpegArgs({
      inputPath: '/work/a b; rm -rf $HOME/source.mp4',
      outDir: '/work/out/v720',
      rendition,
      sourceFps: 25,
      hasAudio: true,
    });
    expect(weird[weird.indexOf('-i') + 1]).toBe('/work/a b; rm -rf $HOME/source.mp4');
  });

  it('maps no audio and says -an when the source has none', () => {
    const silent = buildFfmpegArgs({
      inputPath: '/w/s.mp4',
      outDir: '/w/out/v480',
      rendition: planRenditions(parseFfprobe(probeJson({ audio: false })))[0]!,
      sourceFps: 25,
      hasAudio: false,
    });
    expect(silent).toContain('-an');
    expect(silent).not.toContain('0:a:0');
    expect(silent).not.toContain('aac');
  });
});

describe('buildMasterPlaylist', () => {
  const planned = planRenditions(parseFfprobe(probeJson()));
  const text = buildMasterPlaylist(planned, { hasAudio: true, sourceFps: 29.97 });

  it('lists every rendition with relative URIs, lowest bandwidth first', () => {
    const uris = text.split('\n').filter((l) => l.endsWith('.m3u8'));
    expect(uris).toEqual(['v480/index.m3u8', 'v720/index.m3u8', 'v1080/index.m3u8']);
    expect(uris.every((u) => !u.startsWith('/') && !u.includes('://'))).toBe(true);
    const bw = [...text.matchAll(/BANDWIDTH=(\d+),AVERAGE/g)].map((m) => Number(m[1]));
    expect(bw).toEqual([...bw].sort((a, b) => a - b));
  });

  it('declares resolution, codecs and frame rate', () => {
    expect(text.startsWith('#EXTM3U\n')).toBe(true);
    expect(text).toContain('RESOLUTION=1920x1080');
    expect(text).toContain('CODECS="avc1.4d4028,mp4a.40.2"');
    expect(text).toContain('FRAME-RATE=30.000');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('drops the audio codec when there is no audio', () => {
    expect(buildMasterPlaylist(planned, { hasAudio: false, sourceFps: 25 })).toContain(
      'CODECS="avc1.4d4028",',
    );
  });
});
