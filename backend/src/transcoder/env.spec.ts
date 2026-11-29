import { loadTranscoderEnv, TranscoderEnvError } from './env.js';
import { SpawnRunner } from './runner.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@h:6543/db',
  REDIS_URL: 'redis://localhost:6379',
  R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_ACCESS_KEY_ID: 'k',
  R2_SECRET_ACCESS_KEY: 's',
  LIBRARY_BUCKET: 'tredeva-library',
};

describe('transcoder env', () => {
  it('applies the documented defaults', () => {
    const env = loadTranscoderEnv(base);
    expect(env).toMatchObject({
      APP_ENV: 'dev',
      TRANSCODER_CONCURRENCY: 1,
      FFMPEG_PATH: 'ffmpeg',
      FFPROBE_PATH: 'ffprobe',
      TRANSCODER_MAX_HOURS: 6,
    });
    expect(env.TRANSCODER_TMP_DIR).toContain('tredeva-transcode');
  });

  it('lists every missing variable at once', () => {
    try {
      loadTranscoderEnv({});
      throw new Error('should fail');
    } catch (err) {
      expect(err).toBeInstanceOf(TranscoderEnvError);
      const msg = (err as Error).message;
      for (const k of [
        'DATABASE_URL',
        'REDIS_URL',
        'R2_ACCOUNT_ID',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
        'LIBRARY_BUCKET',
      ]) {
        expect(msg).toContain(k);
      }
    }
  });

  it('bounds the concurrency', () => {
    expect(() => loadTranscoderEnv({ ...base, TRANSCODER_CONCURRENCY: '9' })).toThrow(
      TranscoderEnvError,
    );
  });
});

describe('SpawnRunner (a real child process, no ffmpeg)', () => {
  it('captures stdout and the exit code, and passes argv without a shell', async () => {
    const r = await new SpawnRunner().run(process.execPath, [
      '-e',
      'console.log(process.argv[1]); process.exit(3)',
      'a b; echo hacked',
    ]);
    expect(r).toMatchObject({ code: 3 });
    expect(r.stdout.trim()).toBe('a b; echo hacked');
  });

  it('kills a process that runs past the timeout and rejects a missing binary', async () => {
    await expect(
      new SpawnRunner().run(process.execPath, ['-e', 'setTimeout(()=>{}, 10000)'], {
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/timed out/);
    await expect(new SpawnRunner().run('/no/such/binary-xyz', [])).rejects.toThrow();
  });
});
