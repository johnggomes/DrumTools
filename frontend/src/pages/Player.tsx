import { useState, useEffect, useRef, useCallback } from "react";
import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Play, Pause, Square, Volume2, VolumeX, Repeat, Loader2, SlidersHorizontal, Download } from "lucide-react";
import { api, stemUrl } from "@/api/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";

type StemType = "drums" | "harmonic" | "original";

interface AudioEngine {
  elements: Record<StemType, HTMLAudioElement>;
}

export default function Player() {
  const { id } = useParams<{ id: string }>();

  const { data: job, isLoading } = useQuery({
    queryKey: ["job", id],
    queryFn: () => api.getJob(id!),
    refetchInterval: (query) => {
      const s = query.state.data?.status;
      return s === "pending" || s === "processing" ? 3000 : false;
    },
    enabled: !!id,
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isLooping, setIsLooping] = useState(false);
  const [volumes, setVolumes] = useState<Record<StemType, number>>({ drums: 1, harmonic: 0.5, original: 0 });
  const [muted, setMuted] = useState<Record<StemType, boolean>>({ drums: false, harmonic: false, original: true });
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const rafRef = useRef<number>();
  const currentSectionRef = useRef<{ start: number; end: number } | null>(null);

  // Initialize audio elements when job completes
  useEffect(() => {
    if (job?.status !== "completed" || !id) return;

    engineRef.current = {
      elements: {
        drums: new Audio(stemUrl(id, "drums")),
        harmonic: new Audio(stemUrl(id, "harmonic")),
        original: new Audio(stemUrl(id, "original")),
      },
    };

    api.getWaveform(id).then(setWaveformPeaks).catch(console.error);

    return () => {
      Object.values(engineRef.current?.elements ?? {}).forEach((el) => {
        el.pause();
        el.src = "";
      });
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [id, job?.status]);

  // Track current section for loop
  useEffect(() => {
    if (!job?.sections) return;
    const current = job.sections.find((s) => currentTime >= s.start_time && currentTime <= s.end_time);
    currentSectionRef.current = current ? { start: current.start_time, end: current.end_time } : null;
  }, [currentTime, job?.sections]);

  // Sync volume/rate to audio elements
  useEffect(() => {
    if (!engineRef.current) return;
    (Object.keys(engineRef.current.elements) as StemType[]).forEach((stem) => {
      engineRef.current!.elements[stem].volume = muted[stem] ? 0 : volumes[stem];
      engineRef.current!.elements[stem].playbackRate = playbackRate;
    });
  }, [volumes, muted, playbackRate]);

  const drawWaveform = useCallback(
    (time: number) => {
      const canvas = canvasRef.current;
      if (!canvas || waveformPeaks.length === 0 || !job) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);

      if (job.duration && job.sections) {
        const colors = [
          "rgba(245, 158, 11, 0.1)",
          "rgba(59, 130, 246, 0.1)",
          "rgba(16, 185, 129, 0.1)",
          "rgba(236, 72, 153, 0.1)",
        ];
        job.sections.forEach((section, i) => {
          const startX = (section.start_time / job.duration!) * width;
          const endX = (section.end_time / job.duration!) * width;
          ctx.fillStyle = colors[i % colors.length];
          ctx.fillRect(startX, 0, endX - startX, height);
        });
      }

      const barWidth = width / waveformPeaks.length;
      ctx.fillStyle = "rgba(255, 255, 255, 0.3)";
      waveformPeaks.forEach((peak, i) => {
        const h = peak * height;
        const y = (height - h) / 2;
        ctx.fillRect(i * barWidth, y, Math.max(1, barWidth - 1), h);
      });

      if (job.duration) {
        const progress = time / job.duration;
        const progressIdx = Math.floor(progress * waveformPeaks.length);
        ctx.fillStyle = "hsl(30 90% 55%)";
        waveformPeaks.slice(0, progressIdx).forEach((peak, i) => {
          const h = peak * height;
          const y = (height - h) / 2;
          ctx.fillRect(i * barWidth, y, Math.max(1, barWidth - 1), h);
        });
        ctx.fillStyle = "hsl(30 90% 55%)";
        ctx.fillRect(progress * width, 0, 2, height);
      }
    },
    [waveformPeaks, job]
  );

  const tick = useCallback(() => {
    if (!engineRef.current || !isPlaying) return;
    const time = engineRef.current.elements.drums.currentTime;
    setCurrentTime(time);

    if (isLooping && currentSectionRef.current) {
      if (time >= currentSectionRef.current.end) {
        Object.values(engineRef.current.elements).forEach((el) => {
          el.currentTime = currentSectionRef.current!.start;
        });
      }
    }

    drawWaveform(time);
    rafRef.current = requestAnimationFrame(tick);
  }, [isPlaying, isLooping, drawWaveform]);

  useEffect(() => {
    if (isPlaying) rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [isPlaying, tick]);

  useEffect(() => {
    if (waveformPeaks.length > 0) drawWaveform(currentTime);
  }, [waveformPeaks, drawWaveform, currentTime]);

  const togglePlay = () => {
    if (!engineRef.current) return;
    const { elements } = engineRef.current;
    if (isPlaying) {
      Object.values(elements).forEach((el) => el.pause());
      setIsPlaying(false);
    } else {
      const time = elements.drums.currentTime;
      Object.values(elements).forEach((el) => {
        el.currentTime = time;
        el.play().catch(console.error);
      });
      setIsPlaying(true);
    }
  };

  const stop = () => {
    if (!engineRef.current) return;
    Object.values(engineRef.current.elements).forEach((el) => { el.pause(); el.currentTime = 0; });
    setIsPlaying(false);
    setCurrentTime(0);
  };

  const seek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!engineRef.current || !job?.duration) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const newTime = ((e.clientX - rect.left) / rect.width) * job.duration;
    Object.values(engineRef.current.elements).forEach((el) => { el.currentTime = newTime; });
    setCurrentTime(newTime);
  };

  const jumpToSection = (startTime: number) => {
    if (!engineRef.current) return;
    Object.values(engineRef.current.elements).forEach((el) => { el.currentTime = startTime; });
    setCurrentTime(startTime);
  };

  const fmt = (s: number) => `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;

  if (isLoading || !job) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (job.status === "pending" || job.status === "processing") {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 space-y-4">
        <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        <h2 className="text-xl font-bold font-mono tracking-widest uppercase text-primary">Processing Audio</h2>
        <p className="text-muted-foreground">Separating stems and analyzing structure...</p>
      </div>
    );
  }

  if (job.status === "failed") {
    return (
      <div className="p-8 text-center text-destructive">
        <h2 className="text-xl font-bold">Processing Failed</h2>
        <p className="mt-2">{job.error_message || "An unknown error occurred"}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-background p-4 md:p-6 gap-6">
      {/* Header */}
      <div className="flex items-start gap-6">
        {job.thumbnail_url && (
          <img src={job.thumbnail_url} alt="" className="w-32 h-32 rounded-lg object-cover border border-border shadow-md" />
        )}
        <div className="flex-1 space-y-2">
          <h1 className="text-2xl md:text-3xl font-bold">{job.title || "Untitled"}</h1>
          <div className="flex items-center gap-3 font-mono text-sm text-primary">
            {job.bpm && <Badge variant="outline" className="text-primary border-primary/30 bg-primary/10">{Math.round(job.bpm)} BPM</Badge>}
            {job.duration && <span>{fmt(job.duration)}</span>}
          </div>
        </div>
      </div>

      <Card className="p-6 bg-card border-border shadow-xl flex flex-col gap-6">
        {/* Waveform */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-mono text-muted-foreground mb-1">
            <span>{fmt(currentTime)}</span>
            <span>{job.duration ? fmt(job.duration) : ""}</span>
          </div>
          <div className="relative h-32 bg-black/40 rounded-md overflow-hidden border border-border/50">
            <canvas ref={canvasRef} width={1000} height={128} className="w-full h-full cursor-pointer" onClick={seek} />
          </div>
          {job.sections && job.sections.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-2">
              {job.sections.map((section) => (
                <button
                  key={section.id}
                  onClick={() => jumpToSection(section.start_time)}
                  className="px-3 py-1 rounded text-xs font-mono font-medium bg-secondary text-secondary-foreground hover:bg-primary hover:text-primary-foreground transition-colors shrink-0"
                >
                  {section.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Transport */}
        <div className="flex items-center justify-between bg-black/20 p-4 rounded-lg border border-border/50">
          <div className="flex items-center gap-2">
            <Button size="icon" variant={isPlaying ? "default" : "secondary"} onClick={togglePlay} className="w-12 h-12 rounded-full">
              {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-1" />}
            </Button>
            <Button size="icon" variant="ghost" onClick={stop} className="text-muted-foreground hover:text-foreground">
              <Square className="w-4 h-4 fill-current" />
            </Button>
            <Button size="icon" variant={isLooping ? "default" : "ghost"} onClick={() => setIsLooping(!isLooping)} className={isLooping ? "" : "text-muted-foreground"}>
              <Repeat className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2 font-mono text-xs">
            {[0.5, 0.75, 1, 1.25].map((rate) => (
              <Button key={rate} size="sm" variant={playbackRate === rate ? "default" : "ghost"} onClick={() => setPlaybackRate(rate)} className="h-8 px-2">
                {rate}x
              </Button>
            ))}
          </div>
        </div>

        {/* Mixer */}
        <div className="grid md:grid-cols-3 gap-4">
          {(["drums", "harmonic", "original"] as StemType[]).map((stem) => (
            <div key={stem} className="bg-black/20 p-4 rounded-lg border border-border/50 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-muted-foreground" />
                  <span className="font-medium capitalize text-sm">{stem}</span>
                </div>
                <div className="flex items-center gap-1">
                  {(stem === "drums" || stem === "harmonic") && (
                    <a href={stemUrl(id!, stem)} download={`${stem}.mp3`}>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground">
                        <Download className="w-3 h-3" />
                      </Button>
                    </a>
                  )}
                  <Button
                    size="sm"
                    variant={muted[stem] ? "destructive" : "secondary"}
                    onClick={() => setMuted((m) => ({ ...m, [stem]: !m[stem] }))}
                    className="h-7 text-xs font-mono"
                  >
                    {muted[stem] ? <VolumeX className="w-3 h-3 mr-1" /> : <Volume2 className="w-3 h-3 mr-1" />}
                    MUTE
                  </Button>
                </div>
              </div>
              <div className="px-2">
                <Slider
                  value={[volumes[stem] * 100]}
                  max={100}
                  step={1}
                  onValueChange={([val]) => setVolumes((v) => ({ ...v, [stem]: val / 100 }))}
                  disabled={muted[stem]}
                  className={muted[stem] ? "opacity-50" : ""}
                />
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
