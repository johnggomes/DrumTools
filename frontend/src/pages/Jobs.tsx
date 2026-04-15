import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Music, Clock, Activity } from "lucide-react";
import { api } from "@/api/client";
import { Badge } from "@/components/ui/badge";

export default function Jobs() {
  const [, setLocation] = useLocation();
  const { data: jobs, isLoading } = useQuery({
    queryKey: ["jobs"],
    queryFn: api.listJobs,
  });

  return (
    <div className="max-w-5xl mx-auto p-6 md:p-10 space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Track Library</h1>
        <p className="text-muted-foreground">All processed stems and analysis.</p>
      </div>

      {isLoading ? (
        <div className="h-64 flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </div>
      ) : jobs?.length === 0 ? (
        <div className="text-center p-12 border border-dashed border-border rounded-lg text-muted-foreground">
          Your library is empty.
        </div>
      ) : (
        <div className="grid gap-4">
          {jobs?.map((job) => (
            <div
              key={job.id}
              onClick={() => setLocation(`/jobs/${job.id}`)}
              className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl border border-border bg-card/30 hover:bg-secondary cursor-pointer transition-colors group"
            >
              <div className="w-16 h-16 bg-background rounded-md flex items-center justify-center shrink-0 overflow-hidden border border-border">
                {job.thumbnail_url ? (
                  <img src={job.thumbnail_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  <Music className="w-6 h-6 text-muted-foreground" />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <div className="font-semibold text-lg truncate group-hover:text-primary transition-colors">
                  {job.title || "Untitled Track"}
                </div>
                <div className="flex items-center gap-4 text-sm text-muted-foreground mt-2">
                  <span className="font-mono text-xs">{new Date(job.created_at).toLocaleDateString()}</span>
                  {job.bpm && (
                    <span className="flex items-center gap-1">
                      <Activity className="w-3 h-3" />
                      <span className="font-mono">{Math.round(job.bpm)} BPM</span>
                    </span>
                  )}
                  {job.duration && (
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span className="font-mono">
                        {Math.floor(job.duration / 60)}:
                        {Math.floor(job.duration % 60).toString().padStart(2, "0")}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                <Badge
                  variant={
                    job.status === "completed" ? "default" :
                    job.status === "failed" ? "destructive" : "secondary"
                  }
                  className="font-mono"
                >
                  {job.status.toUpperCase()}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
