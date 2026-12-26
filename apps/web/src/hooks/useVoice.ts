import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

const MAX_MS = 120_000;
const micError = (e: unknown) => {
  const name = (e as DOMException).name;
  if (name === 'NotAllowedError') return 'Microphone access is blocked. Allow it in your browser’s site settings, then try again.';
  if (name === 'NotFoundError') return 'No microphone was found. Connect one and try again.';
  return 'The microphone could not be started. Another app may be using it.';
};

/** Records one utterance. With `autoStop` it ends by itself after the speaker pauses. */
export function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [muted, setMutedState] = useState(false);
  const active = useRef<{ recorder: MediaRecorder; stream: MediaStream; cancelled: boolean } | null>(null);

  const record = useCallback(async (autoStop: boolean): Promise<Blob | null> => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Voice input needs a secure (https) connection and a current browser.');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      throw new Error(micError(e), { cause: e });
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const session = { recorder, stream, cancelled: false };
    active.current = session;
    setMutedState(false);
    const chunks: Blob[] = [];
    let heard = !autoStop;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const began = Date.now();
    let quietSince = began;
    const watch = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const level = Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
      if (level > 0.015) {
        heard = true;
        quietSince = Date.now();
      }
      if (recorder.state === 'recording' && ((autoStop && heard && Date.now() - quietSince > 1400) || Date.now() - began > MAX_MS))
        recorder.stop();
    }, 100);
    try {
      return await new Promise<Blob | null>((resolve, reject) => {
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.onerror = () => reject(new Error('Recording failed. Try again.'));
        recorder.onstop = () =>
          resolve(session.cancelled || !heard || !chunks.length ? null : new Blob(chunks, { type: recorder.mimeType }));
        recorder.start(250);
        setRecording(true);
      });
    } finally {
      clearInterval(watch);
      void ctx.close();
      stream.getTracks().forEach((t) => t.stop());
      active.current = null;
      setRecording(false);
    }
  }, []);
  const stop = useCallback((cancel = false) => {
    const s = active.current;
    if (!s) return;
    s.cancelled = cancel;
    if (s.recorder.state !== 'inactive') s.recorder.stop();
  }, []);
  const setMuted = useCallback((m: boolean) => {
    active.current?.stream.getAudioTracks().forEach((t) => (t.enabled = !m));
    setMutedState(m);
  }, []);
  useEffect(() => () => stop(true), [stop]);
  return { recording, muted, record, stop, setMuted };
}

export const transcribe = (b: Blob) => api.voice.transcribe(b, 'speech').then((r) => r.text);

const plain = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, ' (code shown on screen) ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>`|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Plays a reply aloud. Resolves when playback ends or is interrupted. */
export function useSpeaker() {
  const [speaking, setSpeaking] = useState(false);
  const halt = useRef<(() => void) | null>(null);
  const stop = useCallback(() => halt.current?.(), []);
  const speak = useCallback(async (md: string) => {
    halt.current?.();
    const text = plain(md).slice(0, 4000);
    if (!text) return;
    const ctl = new AbortController();
    const audio = new Audio();
    let finish = () => {};
    const ended = new Promise<void>((r) => (finish = r));
    const mine = () => {
      ctl.abort();
      audio.pause();
      finish();
    };
    halt.current = mine;
    setSpeaking(true);
    let url = '';
    try {
      url = URL.createObjectURL(await api.voice.speak(text, ctl.signal));
      audio.src = url;
      audio.onended = audio.onerror = () => finish();
      if (!ctl.signal.aborted) await audio.play();
      await ended;
    } catch (e) {
      if (!ctl.signal.aborted) throw e;
    } finally {
      if (url) URL.revokeObjectURL(url);
      if (halt.current === mine) {
        halt.current = null;
        setSpeaking(false);
      }
    }
  }, []);
  useEffect(() => stop, [stop]);
  return { speaking, speak, stop };
}
