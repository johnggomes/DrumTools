const BASE = "/api";

export interface Job {
  id: string;
  youtube_url: string | null;
  title: string | null;
  thumbnail_url: string | null;
  status: "pending" | "processing" | "completed" | "failed";
  error_message: string | null;
  duration: number | null;
  bpm: number | null;
  created_at: string;
  completed_at: string | null;
}

export interface Section {
  id: number;
  job_id: string;
  label: string;
  start_time: number;
  end_time: number;
}

export interface JobDetail extends Job {
  sections: Section[];
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listJobs: () => apiFetch<Job[]>("/jobs"),

  getJob: (id: string) => apiFetch<JobDetail>(`/jobs/${id}`),

  getWaveform: (id: string) => apiFetch<number[]>(`/jobs/${id}/waveform`),

  createJob: (youtube_url: string) =>
    apiFetch<Job>("/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ youtube_url }),
    }),

  uploadFile: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return apiFetch<Job>("/jobs/upload", { method: "POST", body: fd });
  },

  deleteJob: (id: string) => fetch(`${BASE}/jobs/${id}`, { method: "DELETE" }),
};

export const stemUrl = (jobId: string, stem: "drums" | "harmonic" | "original") =>
  `/files/${jobId}/${stem}.mp3`;
