import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, "data", "app.db");

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    duration_seconds REAL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS analysis_jobs (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    status TEXT NOT NULL,          -- queued | running | done | error
    progress REAL NOT NULL DEFAULT 0,
    error TEXT,
    summary_json TEXT,             -- populated when status = done
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
`);

export function toApiVideo(row) {
  return {
    id: row.id,
    title: row.title,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    durationSeconds: row.duration_seconds,
    createdAt: row.created_at,
  };
}

export function listVideos() {
  return db.prepare("SELECT * FROM videos ORDER BY created_at DESC").all();
}

export function getVideoById(id) {
  return db.prepare("SELECT * FROM videos WHERE id = ?").get(id);
}

export function insertVideo(row) {
  db.prepare(
    `INSERT INTO videos (id, title, filename, mime_type, size_bytes, duration_seconds, created_at)
     VALUES (@id, @title, @filename, @mime_type, @size_bytes, @duration_seconds, @created_at)`
  ).run(row);
}

export function updateVideoDuration(id, durationSeconds) {
  db.prepare("UPDATE videos SET duration_seconds = ? WHERE id = ?").run(durationSeconds, id);
}

export function updateVideoTitle(id, title) {
  db.prepare("UPDATE videos SET title = ? WHERE id = ?").run(title, id);
}

export function deleteVideo(id) {
  db.prepare("DELETE FROM videos WHERE id = ?").run(id);
  db.prepare("DELETE FROM analysis_jobs WHERE video_id = ?").run(id);
}

// --- Analysis jobs ---

export function toApiJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    videoId: row.video_id,
    status: row.status,
    progress: row.progress,
    error: row.error,
    summary: row.summary_json ? JSON.parse(row.summary_json) : null,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export function insertJob(row) {
  db.prepare(
    `INSERT INTO analysis_jobs (id, video_id, status, progress, error, summary_json, created_at, finished_at)
     VALUES (@id, @video_id, @status, @progress, @error, @summary_json, @created_at, @finished_at)`
  ).run(row);
}

export function getLatestJobForVideo(videoId) {
  return db
    .prepare("SELECT * FROM analysis_jobs WHERE video_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(videoId);
}

export function updateJob(id, fields) {
  const sets = Object.keys(fields)
    .map((k) => `${k} = @${k}`)
    .join(", ");
  db.prepare(`UPDATE analysis_jobs SET ${sets} WHERE id = @id`).run({ id, ...fields });
}

// Startup reconciliation: any job left "queued" or "running" is orphaned — the
// in-process poll loop that was driving it died with the previous server. Mark
// them failed so the frontend stops waiting forever and, crucially, so a new
// analysis can be started (a stuck job otherwise blocks re-analysis of that
// video). Returns the number of jobs cleared.
export function failStaleJobs() {
  const info = db
    .prepare(
      `UPDATE analysis_jobs
         SET status = 'error', error = @error, finished_at = @finished_at
       WHERE status IN ('queued', 'running')`
    )
    .run({
      error: "Interrupted by a server restart — please re-run the analysis.",
      finished_at: new Date().toISOString(),
    });
  return info.changes;
}
