import { Mic, MicOff, PhoneOff, Send, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Message } from '@pa/shared-types';
import { Button, ErrorNote } from '../components/ui';
import { transcribe, useRecorder, useSpeaker } from '../hooks/useVoice';
import { messageOf } from '../services/api';
import { stopChat } from '../stores/chat';

type Phase = 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'paused';
const TEXT: Record<Phase, string> = {
  listening: 'Listening',
  transcribing: 'Turning speech into text',
  thinking: 'Thinking',
  speaking: 'Speaking',
  paused: 'Paused',
};

/** Hands-free loop: listen, transcribe, answer, speak, then listen again. */
export function VoiceMode({ send, onClose }: { send: (text: string) => Promise<Message | null>; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>('listening');
  const [error, setError] = useState('');
  const { record, stop: stopRecording, muted, setMuted } = useRecorder();
  const { speak, stop: stopSpeaking } = useSpeaker();
  const live = useRef(0);
  const sendRef = useRef(send);
  sendRef.current = send;

  const loop = useCallback(async () => {
    const mine = ++live.current;
    const on = () => live.current === mine;
    setError('');
    try {
      while (on()) {
        setPhase('listening');
        const audio = await record(true);
        if (!on()) return;
        if (!audio) {
          setPhase('paused');
          return;
        }
        setPhase('transcribing');
        const text = await transcribe(audio);
        if (!on()) return;
        if (!text) continue;
        setPhase('thinking');
        const reply = await sendRef.current(text);
        if (!on()) return;
        if (!reply) {
          setPhase('paused');
          return;
        }
        setPhase('speaking');
        await speak(reply.content);
      }
    } catch (e) {
      if (!on()) return;
      setError(e instanceof Error && e.name === 'Error' ? e.message : messageOf(e));
      setPhase('paused');
    }
  }, [record, speak]);
  useEffect(() => {
    void loop();
    return () => {
      live.current++; // eslint-disable-line react-hooks/exhaustive-deps -- a counter, not a DOM node
      stopRecording(true);
      stopSpeaking();
    };
  }, [loop, stopRecording, stopSpeaking]);

  return (
    <section aria-label="Voice conversation" className="rounded-2xl border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`flex size-10 items-center justify-center rounded-full ${phase === 'listening' && !muted ? 'animate-pulse bg-accent text-on-accent' : 'bg-sunken text-muted'}`}
        >
          {muted ? <MicOff size={18} /> : <Mic size={18} />}
        </span>
        <p role="status" className="flex-1 font-medium">
          {phase === 'listening' && muted ? 'Muted' : TEXT[phase]}
        </p>
        {phase === 'listening' && (
          <Button icon={Send} onClick={() => stopRecording()}>
            Send now
          </Button>
        )}
        {phase === 'listening' && (
          <Button icon={muted ? Mic : MicOff} onClick={() => setMuted(!muted)}>
            {muted ? 'Unmute' : 'Mute'}
          </Button>
        )}
        {phase === 'thinking' && (
          <Button icon={Square} onClick={stopChat}>
            Stop
          </Button>
        )}
        {phase === 'speaking' && (
          <Button icon={Square} onClick={stopSpeaking}>
            Interrupt
          </Button>
        )}
        {phase === 'paused' && (
          <Button variant="primary" icon={Mic} onClick={() => void loop()}>
            Resume
          </Button>
        )}
        <Button variant="danger" icon={PhoneOff} onClick={onClose}>
          End
        </Button>
      </div>
      {error && (
        <div className="mt-3">
          <ErrorNote error={error} />
        </div>
      )}
    </section>
  );
}
