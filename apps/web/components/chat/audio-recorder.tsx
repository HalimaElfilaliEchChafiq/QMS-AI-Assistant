'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Loader2, Mic, MicOff, Square } from 'lucide-react';

/**
 * -------------------------------------------------------
 * Audio Recorder Component
 *
 * Uses the browser MediaRecorder API to capture audio,
 * then sends it to /api/chat/transcribe for STT.
 *
 * States: idle → recording → transcribing → idle
 * -------------------------------------------------------
 */

type RecordingState = 'idle' | 'recording' | 'transcribing';

export function AudioRecorder({
  onTranscribed,
  disabled,
}: {
  onTranscribed: (text: string) => void;
  disabled?: boolean;
}) {
  const [state, setState] = useState<RecordingState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const unmountedRef = useRef(false);
  // The transcript goes to the latest callback, not the one captured when recording started.
  const onTranscribedRef = useRef(onTranscribed);
  useEffect(() => {
    onTranscribedRef.current = onTranscribed;
  }, [onTranscribed]);

  // Leaving the page while recording releases the microphone and the timer.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (timerRef.current) clearInterval(timerRef.current);
      const recorder = mediaRecorderRef.current;
      if (recorder) recorder.onstop = null;
      if (recorder?.state === 'recording') recorder.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const startRecording = useCallback(async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate: 16000,
        },
      });
      streamRef.current = stream;

      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm',
      });

      chunksRef.current = [];
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      mediaRecorder.onstop = async () => {
        // Stop all tracks
        stream.getTracks().forEach((track) => track.stop());

        // Clear timer
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }

        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        if (blob.size < 100) {
          setState('idle');
          setError('Recording too short');
          return;
        }

        // Send to transcription API
        setState('transcribing');
        try {
          const formData = new FormData();
          formData.append('audio', blob, 'recording.webm');

          const res = await fetch('/api/chat/transcribe', {
            method: 'POST',
            body: formData,
          });

          const data = await res.json();

          if (unmountedRef.current) return;
          if (res.ok && data.text) {
            onTranscribedRef.current(data.text);
          } else {
            setError(data.error || 'Transcription failed');
          }
        } catch {
          setError('Network error during transcription');
        } finally {
          if (!unmountedRef.current) {
            setState('idle');
            setDuration(0);
          }
        }
      };

      mediaRecorder.start(250); // collect data every 250ms
      setState('recording');
      setDuration(0);

      // Start duration timer
      timerRef.current = setInterval(() => {
        setDuration((d) => d + 1);
      }, 1000);
    } catch {
      setError('Microphone access denied');
      setState('idle');
    }
  }, []);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  if (state === 'transcribing') {
    return (
      <div className="flex items-center gap-1.5">
        <div
          role="status"
          className="bg-info-subtle text-info flex h-9 items-center gap-1.5 rounded-md px-3"
        >
          <Loader2
            className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
          <span className="text-xs font-medium">Transcribing...</span>
        </div>
      </div>
    );
  }

  if (state === 'recording') {
    return (
      <div className="flex items-center gap-1.5">
        <div
          role="status"
          aria-label="Recording"
          className="bg-danger-subtle text-danger flex h-9 items-center gap-1.5 rounded-md px-3"
        >
          <span
            className="bg-danger h-2 w-2 animate-pulse rounded-full motion-reduce:animate-none"
            aria-hidden
          />
          <span className="text-xs font-medium tabular-nums">
            {formatDuration(duration)}
          </span>
        </div>
        <button
          onClick={stopRecording}
          type="button"
          className="bg-danger text-primary-foreground focus-visible:ring-ring flex h-9 w-9 items-center justify-center rounded-md hover:opacity-90 focus-visible:ring-2 focus-visible:outline-none"
          title="Stop recording"
          aria-label="Stop recording"
        >
          <Square className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <button
        onClick={startRecording}
        disabled={disabled}
        type="button"
        className="text-muted-foreground hover:bg-surface-sunken hover:text-foreground focus-visible:ring-ring flex h-9 w-9 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
        title="Ask by voice"
        aria-label="Ask by voice"
      >
        {error ? (
          <MicOff className="text-danger h-4 w-4" aria-hidden />
        ) : (
          <Mic className="h-4 w-4" aria-hidden />
        )}
      </button>
      {error && (
        <span
          role="alert"
          className="text-danger mt-0.5 max-w-32 text-center text-xs"
        >
          {error}
        </span>
      )}
    </div>
  );
}
