import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  toApiVideo,
  listVideos,
  getVideoById,
  insertVideo,
  updateVideoDuration,
  updateVideoTitle,
  deleteVideo,
  toApiJob,
  insertJob,
  getLatestJobForVideo,
  updateJob,
  failStaleJobs,
} from "./db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_DIR = path.join(__dirname, "storage");
const PORT = process.env.PORT || 4000;
const CV_SERVICE_URL = process.env.CV_SERVICE_URL || "http://localhost:8000";
const CV_POLL_INTERVAL_MS = 1500;
const CV_POLL_TIMEOUT_MS = 30 * 60 * 1000; // 30 min — full match at faster-than-realtime
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4GB — generous for full match footage
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

// Run ffmpeg with the given args; resolves on exit 0, rejects otherwise.
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject); // e.g. ffmpeg not installed
    proc.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`))
    );
  });
}

fs.mkdirSync(STORAGE_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: STORAGE_DIR,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || "";
      cb(null, `${randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    cb(null, file.mimetype.startsWith("video/"));
  },
});

const app = express();
app.use(cors());
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/videos", (_req, res) => {
  res.json(listVideos().map(toApiVideo));
});

app.post("/api/videos", upload.single("video"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No video file uploaded (or file was not a video)." });
  }
  const row = {
    id: randomUUID(),
    title: (req.body.title || req.file.originalname || "Untitled match").trim(),
    filename: req.file.filename,
    mime_type: req.file.mimetype,
    size_bytes: req.file.size,
    duration_seconds: null,
    created_at: new Date().toISOString(),
  };
  insertVideo(row);
  res.status(201).json(toApiVideo(row));
});

app.patch("/api/videos/:id", (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: "Video not found" });

  if (typeof req.body.durationSeconds === "number") {
    updateVideoDuration(video.id, req.body.durationSeconds);
  }
  if (typeof req.body.title === "string" && req.body.title.trim()) {
    updateVideoTitle(video.id, req.body.title.trim());
  }
  res.json(toApiVideo(getVideoById(video.id)));
});

app.get("/api/videos/:id/stream", (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).end();

  const filePath = path.join(STORAGE_DIR, video.filename);
  if (!fs.existsSync(filePath)) return res.status(404).end();

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  if (range) {
    const [startStr, endStr] = range.replace(/bytes=/, "").split("-");
    const start = parseInt(startStr, 10);
    const end = endStr ? parseInt(endStr, 10) : fileSize - 1;

    if (Number.isNaN(start) || start >= fileSize) {
      res.writeHead(416, { "Content-Range": `bytes */${fileSize}` });
      return res.end();
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": video.mime_type,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": video.mime_type,
      "Accept-Ranges": "bytes",
    });
    fs.createReadStream(filePath).pipe(res);
  }
});

app.delete("/api/videos/:id", (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).end();

  const filePath = path.join(STORAGE_DIR, video.filename);
  fs.unlink(filePath, () => {});
  deleteVideo(video.id);
  res.status(204).end();
});

// --- CV analysis ---

// Drives one analysis job against the Python CV service: enqueue, poll, store.
async function processAnalysis(jobId, videoPath) {
  const started = Date.now();
  try {
    const createRes = await fetch(`${CV_SERVICE_URL}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ video_id: jobId, video_path: videoPath }),
    });
    if (!createRes.ok) throw new Error(`CV service returned ${createRes.status}`);
    const { job_id: cvJobId } = await createRes.json();
    updateJob(jobId, { status: "running" });

    while (Date.now() - started < CV_POLL_TIMEOUT_MS) {
      await new Promise((r) => setTimeout(r, CV_POLL_INTERVAL_MS));
      const statusRes = await fetch(`${CV_SERVICE_URL}/jobs/${cvJobId}`);
      if (statusRes.status === 404) {
        throw new Error("CV service lost the job (it likely restarted) — please re-run the analysis.");
      }
      if (!statusRes.ok) throw new Error(`CV status check failed (${statusRes.status})`);
      const status = await statusRes.json();
      updateJob(jobId, { progress: status.progress ?? 0 });

      if (status.status === "error") throw new Error(status.error || "CV job failed");
      if (status.status === "done") {
        const resultRes = await fetch(`${CV_SERVICE_URL}/jobs/${cvJobId}/result`);
        if (!resultRes.ok) throw new Error(`CV result fetch failed (${resultRes.status})`);
        const result = await resultRes.json();
        updateJob(jobId, {
          status: "done",
          progress: 1,
          summary_json: JSON.stringify(result),
          finished_at: new Date().toISOString(),
        });
        return;
      }
    }
    throw new Error("CV job timed out");
  } catch (err) {
    const message =
      err instanceof Error && err.message.includes("fetch")
        ? `Could not reach CV service at ${CV_SERVICE_URL} (is it running?)`
        : err instanceof Error
          ? err.message
          : "Analysis failed";
    updateJob(jobId, { status: "error", error: message, finished_at: new Date().toISOString() });
  }
}

app.post("/api/videos/:id/analyze", (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: "Video not found" });

  const existing = getLatestJobForVideo(video.id);
  if (existing && (existing.status === "queued" || existing.status === "running")) {
    return res.status(202).json(toApiJob(existing));
  }

  const job = {
    id: randomUUID(),
    video_id: video.id,
    status: "queued",
    progress: 0,
    error: null,
    summary_json: null,
    created_at: new Date().toISOString(),
    finished_at: null,
  };
  insertJob(job);

  const videoPath = path.join(STORAGE_DIR, video.filename);
  processAnalysis(job.id, videoPath); // fire-and-forget; frontend polls status
  res.status(202).json(toApiJob(getLatestJobForVideo(video.id)));
});

app.get("/api/videos/:id/analysis", (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: "Video not found" });
  const job = getLatestJobForVideo(video.id);
  if (!job) return res.json({ status: "none" });
  res.json(toApiJob(job));
});

// Per-frame tracks written by the CV service alongside the video (large, so
// served from disk rather than embedded in the analysis JSON).
app.get("/api/videos/:id/tracks", (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: "Video not found" });
  const tracksFile = path.join(STORAGE_DIR, `${path.parse(video.filename).name}.tracks.json`);
  if (!fs.existsSync(tracksFile)) return res.status(404).json({ error: "No tracks for this video" });
  res.type("application/json").sendFile(tracksFile);
});

// Cut a highlights reel: one clip per moment (pre/post seconds around it),
// concatenated into a single mp4 and streamed back for download.
app.post("/api/videos/:id/clips", async (req, res) => {
  const video = getVideoById(req.params.id);
  if (!video) return res.status(404).json({ error: "Video not found" });
  const filePath = path.join(STORAGE_DIR, video.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: "Video file missing" });

  const { moments, pre = 4, post = 4 } = req.body ?? {};
  if (!Array.isArray(moments) || moments.length === 0) {
    return res.status(400).json({ error: "Provide at least one moment to clip." });
  }
  const times = moments
    .map((m) => Number(m.t))
    .filter((t) => Number.isFinite(t) && t >= 0)
    .sort((a, b) => a - b);
  if (times.length === 0) return res.status(400).json({ error: "No valid moment times." });

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ftb-clips-"));
  try {
    const segments = [];
    for (let i = 0; i < times.length; i++) {
      const start = Math.max(0, times[i] - pre);
      const seg = path.join(workDir, `seg${i}.mp4`);
      // Fast seek + stream copy; -avoid_negative_ts keeps the concat clean.
      await runFfmpeg(["-y", "-ss", String(start), "-i", filePath, "-t", String(pre + post),
        "-c", "copy", "-avoid_negative_ts", "make_zero", seg]);
      if (fs.existsSync(seg) && fs.statSync(seg).size > 0) segments.push(seg);
    }
    if (segments.length === 0) throw new Error("No clips could be produced.");

    const listFile = path.join(workDir, "list.txt");
    fs.writeFileSync(listFile, segments.map((p) => `file '${p}'`).join("\n"));
    const out = path.join(workDir, "highlights.mp4");
    await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", out]);

    res.download(out, "highlights.mp4", () => fs.rmSync(workDir, { recursive: true, force: true }));
  } catch (err) {
    fs.rmSync(workDir, { recursive: true, force: true });
    const msg = err && err.code === "ENOENT" ? "ffmpeg is not installed on the server." : err.message;
    res.status(500).json({ error: msg || "Clip export failed." });
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError || err) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: "Unexpected server error" });
});

// Clear any jobs orphaned by a previous shutdown before accepting requests.
const cleared = failStaleJobs();
if (cleared > 0) {
  console.log(`Reconciled ${cleared} stale analysis job(s) left over from a previous run.`);
}

app.listen(PORT, () => {
  console.log(`Football tactics board API listening on http://localhost:${PORT}`);
});
