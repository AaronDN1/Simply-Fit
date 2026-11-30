"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Mic, Square, X } from "lucide-react";
import { AI_ATTACHMENT_COUNT_MAX, AI_ATTACHMENT_DATA_URL_MAX, AI_VOICE_BITRATE, AI_VOICE_MAX_MS, fittedSize } from "@/lib/ai-attachments";
import { cn } from "@/lib/utils";

export type AiAttachment = {
  type: "image" | "audio";
  dataUrl: string;
  name: string;
};

export function AiInputTools({
  attachments,
  onChange,
  disabled,
}: {
  attachments: AiAttachment[];
  onChange: (attachments: AiAttachment[]) => void;
  disabled?: boolean;
}) {
  const imageRef = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stopTimer = useRef<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (stopTimer.current) window.clearTimeout(stopTimer.current);
      recorder.current?.stop();
    },
    []
  );

  async function addImages(files: FileList | null) {
    if (!files) return;
    setError(null);
    const room = AI_ATTACHMENT_COUNT_MAX - attachments.length;
    if (room <= 0) {
      setError("You can attach up to 3 files.");
      return;
    }
    const next: AiAttachment[] = [];
    for (const file of Array.from(files).slice(0, room)) {
      if (!file.type.startsWith("image/")) continue;
      try {
        next.push({ type: "image", dataUrl: await compressImage(file), name: file.name });
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Couldn't use that image.");
      }
    }
    if (next.length) onChange([...attachments, ...next]);
    if (imageRef.current) imageRef.current.value = "";
  }

  async function toggleRecording() {
    setError(null);
    if (recording) {
      recorder.current?.stop();
      return;
    }
    if (attachments.length >= AI_ATTACHMENT_COUNT_MAX) {
      setError("You can attach up to 3 files.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording isn't available in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = (() => {
        try {
          return new MediaRecorder(stream, { audioBitsPerSecond: AI_VOICE_BITRATE });
        } catch {
          return new MediaRecorder(stream);
        }
      })();
      recorder.current = r;
      chunks.current = [];
      r.ondataavailable = (event) => event.data.size && chunks.current.push(event.data);
      r.onstop = async () => {
        if (stopTimer.current) window.clearTimeout(stopTimer.current);
        stopTimer.current = null;
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks.current, { type: r.mimeType || "audio/webm" });
        const dataUrl = await readDataUrl(blob);
        if (dataUrl.length > AI_ATTACHMENT_DATA_URL_MAX) {
          setError("That recording is too long to send. Try a shorter note.");
        } else {
          onChange([...attachments, { type: "audio", dataUrl, name: "voice-note.webm" }]);
        }
        setRecording(false);
      };
      r.start();
      setRecording(true);
      stopTimer.current = window.setTimeout(() => {
        setError("Voice notes stop at 90 seconds so they can be sent.");
        if (recorder.current?.state === "recording") recorder.current.stop();
      }, AI_VOICE_MAX_MS);
    } catch {
      setError("Microphone access was declined. You can still type or attach a photo.");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <input ref={imageRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addImages(e.target.files)} />
      <button
        type="button"
        onClick={() => imageRef.current?.click()}
        disabled={disabled || recording}
        className="grid size-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-ink disabled:opacity-30"
        aria-label="Attach image"
        title="Attach image"
      >
        <ImagePlus className="size-4" />
      </button>
      <button
        type="button"
        onClick={toggleRecording}
        disabled={disabled}
        className={cn("grid size-8 place-items-center rounded-full text-muted hover:bg-sunken hover:text-ink disabled:opacity-30", recording && "bg-clay-soft text-clay")}
        aria-label={recording ? "Stop recording" : "Record voice note"}
        title={recording ? "Stop recording" : "Record voice note"}
      >
        {recording ? <Square className="size-3.5" fill="currentColor" /> : <Mic className="size-4" />}
      </button>
      {attachments.map((attachment, index) => (
        <span key={`${attachment.name}-${index}`} className="flex items-center gap-1 rounded-full bg-sunken px-2 py-1 text-[11px] text-muted">
          {attachment.type === "image" ? "Image" : "Voice note"}
          <button type="button" onClick={() => onChange(attachments.filter((_, i) => i !== index))} aria-label={`Remove ${attachment.type}`} className="text-faint hover:text-ink">
            <X className="size-3" />
          </button>
        </span>
      ))}
      {error && <span className="basis-full text-[11px] text-clay">{error}</span>}
    </div>
  );
}

async function compressImage(file: File) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("Couldn't read that image.");
  const { width, height } = fittedSize(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Couldn't prepare that image.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  let quality = 0.82;
  let blob = await canvasToBlob(canvas, quality);
  while (blob && dataUrlLength(blob.size) > AI_ATTACHMENT_DATA_URL_MAX && quality > 0.45) {
    quality -= 0.12;
    blob = await canvasToBlob(canvas, quality);
  }
  if (!blob) throw new Error("Couldn't prepare that image.");
  const dataUrl = await readDataUrl(blob);
  if (dataUrl.length > AI_ATTACHMENT_DATA_URL_MAX) throw new Error("That photo is still too large to send.");
  return dataUrl;
}

function dataUrlLength(bytes: number) {
  return Math.ceil((bytes * 4) / 3) + 32;
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality));
}

function readDataUrl(value: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Couldn't read that file."));
    reader.readAsDataURL(value);
  });
}
