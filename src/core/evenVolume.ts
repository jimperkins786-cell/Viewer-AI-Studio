/**
 * Even volume: loud clips are turned down and quiet ones up, so the next one never blasts.
 *
 * The sound that is playing is only listened to. It is never sent through anything else, so when listening
 * is not possible (a host that does not allow it, an old WebView) the clip simply plays as it always did.
 */

/** Average level every clip is brought to, in dB below full scale. */
const TARGET_DB = -25;
const SILENCE_DB = -55;
/** Nothing is known about a new clip, so it starts as if it were loud and comes up within a second. */
export const FIRST_GAIN = 0.45;
const MIN_GAIN = 0.08;
const MAX_GAIN = 3;

const gainForLevel = (db: number) => Math.min(MAX_GAIN, Math.max(MIN_GAIN, 10 ** ((TARGET_DB - db) / 20)));

/** Works out the right volume from a level (in dB) that arrives ten times a second. */
export class LoudnessTracker {
  private power = 0;
  private weight = 0;
  private short = 0;
  gain: number;

  constructor(startGain?: number) {
    this.gain = startGain ?? FIRST_GAIN;
    this.known = startGain !== undefined;
  }

  /** True once enough was heard to start with this volume next time. */
  known: boolean;

  push(db: number): number {
    const p = 10 ** (db / 10);
    this.short += (p - this.short) * 0.4;
    // Pauses say nothing about how loud the clip is
    if (db > SILENCE_DB) {
      const keep = 0.985; // remembers about the last seven seconds of sound
      this.power = this.power * keep + p;
      this.weight = this.weight * keep + 1;
    }
    if (this.weight < 3) return this.gain;
    const average = 10 * Math.log10(this.power / this.weight);
    const now = 10 * Math.log10(this.short + 1e-12);
    // A sudden outburst counts at once, not only when the average has caught up
    const goal = gainForLevel(Math.max(average, now - 7));
    const speed = goal < this.gain ? 0.55 : this.known ? 0.06 : 0.3;
    this.gain += (goal - this.gain) * speed;
    if (this.weight > 12) this.known = true;
    return this.gain;
  }
}

/** The volume to give an element: never above full, whatever the clip would need. */
export const evenedVolume = (volume: number, gain: number) => Math.min(1, Math.max(0, volume * gain));

const CORS_HOSTS = /^(v\.redd\.it|i\.imgur\.com|([a-z0-9-]+\.)?redgifs\.com)$/;

/**
 * Listening is only allowed when the file was asked for in a certain way. Every place that loads the same
 * file has to ask in that way too, or the browser would hand out a copy that may not be listened to.
 */
export function listenable(url: string | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('blob:') || /^\/api\/(redgifs-video|reddit-audio|kept)\//.test(url)) return true;
  try {
    return CORS_HOSTS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Volume found for clips played earlier in this session. */
const heard = new Map<string, number>();

let context: AudioContext | null = null;
type Captures = HTMLMediaElement & { captureStream?: () => MediaStream };

export const canLevel = () =>
  typeof AudioContext !== 'undefined' &&
  typeof HTMLMediaElement !== 'undefined' &&
  'captureStream' in HTMLMediaElement.prototype;

/** Volume to start this clip with. */
export const firstGain = (key: string) => heard.get(key) ?? FIRST_GAIN;

/** Listens to a playing element and reports how much its volume should change. Returns a stop function. */
export function levelVolume(el: HTMLMediaElement, key: string, onGain: (gain: number) => void): () => void {
  const tracker = new LoudnessTracker(heard.get(key));
  let analyser: AnalyserNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let track: MediaStreamTrack | null = null;
  let buffer: Float32Array<ArrayBuffer> | null = null;
  let off = false;

  const disconnect = () => {
    source?.disconnect();
    analyser?.disconnect();
    track?.stop();
    source = null;
    analyser = null;
    track = null;
  };
  const giveUp = () => {
    disconnect();
    off = true;
    onGain(1);
  };
  const connect = () => {
    try {
      const stream = (el as Captures).captureStream!();
      stream.getVideoTracks().forEach((t) => t.stop());
      track = stream.getAudioTracks()[0] || null;
      if (!track) return;
      context ||= new AudioContext({ latencyHint: 'playback' });
      if (context.state === 'suspended') void context.resume().catch(() => {});
      source = context.createMediaStreamSource(new MediaStream([track]));
      // Ears hardly notice deep rumble, so it should not turn a clip down
      const ear = context.createBiquadFilter();
      ear.type = 'highpass';
      ear.frequency.value = 120;
      analyser = context.createAnalyser();
      analyser.fftSize = 4096;
      source.connect(ear).connect(analyser);
      buffer = new Float32Array(analyser.fftSize);
    } catch {
      giveUp();
    }
  };

  let waited = 0;
  const timer = setInterval(() => {
    if (off || el.paused || el.readyState < 3) return;
    if (!track || track.readyState !== 'live') {
      disconnect();
      connect();
      waited += 1;
      // No sound track after a second: a silent clip, or one that cannot be listened to
      if (!track && waited > 10) giveUp();
      return;
    }
    if (!analyser || !buffer) return;
    if (context?.state !== 'running') {
      waited += 1;
      if (waited > 10) onGain(1);
      return;
    }
    waited = 0;
    analyser.getFloatTimeDomainData(buffer);
    let sum = 0;
    for (const x of buffer) sum += x * x;
    const gain = tracker.push(10 * Math.log10(sum / buffer.length + 1e-12));
    if (tracker.known) {
      heard.delete(key);
      heard.set(key, gain);
      if (heard.size > 500) heard.delete(heard.keys().next().value as string);
    }
    onGain(gain);
  }, 100);

  return () => {
    clearInterval(timer);
    disconnect();
  };
}
