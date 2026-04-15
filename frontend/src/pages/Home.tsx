import { useState } from "react";
import { useLocation } from "wouter";
import { Upload, Youtube, ArrowRight, Loader2, Music } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";

export default function Home() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const qc = useQueryClient();

  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [isUploading, setIsUploading] = useState(false);

  const { data: jobs, isLoading: isJobsLoading } = useQuery({
    queryKey: ["jobs"],
    queryFn: api.listJobs,
  });

  const createJob = useMutation({
    mutationFn: (url: string) => api.createJob(url),
    onSuccess: (job) => {
      qc.invalidateQueries({ queryKey: ["jobs"] });
      setLocation(`/jobs/${job.id}`);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to submit YouTube URL", variant: "destructive" });
    },
  });

  const handleYoutubeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!youtubeUrl) return;
    createJob.mutate(youtubeUrl);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const job = await api.uploadFile(file);
      qc.invalidateQueries({ queryKey: ["jobs"] });
      setLocation(`/jobs/${job.id}`);
    } catch {
      toast({ title: "Upload Error", description: "Failed to upload audio file", variant: "destructive" });
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-6 md:p-10 space-y-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Studio Input</h1>
        <p className="text-muted-foreground">Load a track to extract isolated drum stems and analyze sections.</p>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Youtube className="w-5 h-5 text-red-500" />
              YouTube Import
            </CardTitle>
            <CardDescription>Paste a link to any YouTube video</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleYoutubeSubmit} className="space-y-4">
              <Input
                placeholder="https://youtube.com/watch?v=..."
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                className="bg-background"
              />
              <Button type="submit" className="w-full" disabled={!youtubeUrl || createJob.isPending}>
                {createJob.isPending ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <ArrowRight className="w-4 h-4 mr-2" />
                )}
                Process Link
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Upload className="w-5 h-5 text-primary" />
              Direct Upload
            </CardTitle>
            <CardDescription>Upload an MP3, WAV, or FLAC file</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="relative">
              <input
                type="file"
                accept="audio/*"
                onChange={handleFileUpload}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                disabled={isUploading}
              />
              <div className="border-2 border-dashed border-border rounded-lg p-8 flex flex-col items-center justify-center text-center space-y-3 bg-background/50 transition-colors hover:bg-background/80">
                {isUploading ? (
                  <Loader2 className="w-8 h-8 animate-spin text-primary" />
                ) : (
                  <Upload className="w-8 h-8 text-muted-foreground" />
                )}
                <div className="text-sm font-medium">
                  {isUploading ? "Uploading..." : "Click or drag file to upload"}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4 pt-6">
        <h2 className="text-xl font-semibold">Recent Sessions</h2>
        {isJobsLoading ? (
          <div className="h-32 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        ) : jobs?.length === 0 ? (
          <div className="text-center p-8 border border-dashed border-border rounded-lg text-muted-foreground">
            No tracks processed yet.
          </div>
        ) : (
          <div className="grid gap-3">
            {jobs?.slice(0, 3).map((job) => (
              <div
                key={job.id}
                onClick={() => setLocation(`/jobs/${job.id}`)}
                className="flex items-center gap-4 p-4 rounded-lg border border-border bg-card/30 hover:bg-secondary cursor-pointer transition-colors"
              >
                <div className="w-12 h-12 bg-secondary rounded flex items-center justify-center shrink-0 overflow-hidden">
                  {job.thumbnail_url ? (
                    <img src={job.thumbnail_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Music className="w-5 h-5 text-muted-foreground" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{job.title || "Untitled Track"}</div>
                  <div className="text-xs text-muted-foreground font-mono mt-1">
                    {new Date(job.created_at).toLocaleDateString()}
                  </div>
                </div>
                <Badge variant={job.status === "completed" ? "default" : job.status === "failed" ? "destructive" : "secondary"}>
                  {job.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
