import { useEffect, useRef, useState } from "react";
import {
  deleteLibraryVideo,
  formatFileSize,
  getStreamUrl,
  listLibraryVideos,
  uploadLibraryVideo,
  startAnalysis,
  getAnalysis,
  type LibraryVideo,
  type AnalysisStatus,
} from "../api/videoLibrary";

interface Props {
  onLoad: (src: string, libraryId?: string) => void;
  onSkip: () => void;
}

function formatDuration(seconds: number | null) {
  if (seconds == null) return "—";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}`;
}

export function VideoLoader({ onLoad, onSkip }: Props) {
  const [url, setUrl] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const [library, setLibrary] = useState<LibraryVideo[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<Record<string, AnalysisStatus>>({});
  const pollers = useRef<Record<string, number>>({});

  const setStatus = (id: string, status: AnalysisStatus) =>
    setAnalysis((prev) => ({ ...prev, [id]: status }));

  const pollAnalysis = (id: string) => {
    if (pollers.current[id]) return;
    pollers.current[id] = window.setInterval(async () => {
      try {
        const status = await getAnalysis(id);
        setStatus(id, status);
        if (status.status === "done" || status.status === "error") {
          window.clearInterval(pollers.current[id]);
          delete pollers.current[id];
        }
      } catch {
        window.clearInterval(pollers.current[id]);
        delete pollers.current[id];
      }
    }, 1500);
  };

  const refreshLibrary = () => {
    listLibraryVideos()
      .then((vids) => {
        setLibrary(vids);
        vids.forEach((v) => {
          getAnalysis(v.id)
            .then((status) => {
              setStatus(v.id, status);
              if (status.status === "queued" || status.status === "running") pollAnalysis(v.id);
            })
            .catch(() => {});
        });
      })
      .catch(() => setLibraryError("Match library server isn't running (backend on :4000)."));
  };

  useEffect(() => {
    refreshLibrary();
    const active = pollers.current;
    return () => {
      Object.values(active).forEach((id) => window.clearInterval(id));
    };
  }, []);

  const handleAnalyze = async (id: string) => {
    setStatus(id, { status: "queued" });
    try {
      const status = await startAnalysis(id);
      setStatus(id, status);
      pollAnalysis(id);
    } catch (err) {
      setStatus(id, { status: "error", error: err instanceof Error ? err.message : "Analysis failed" });
    }
  };

  const renderAnalysisControl = (id: string) => {
    const a = analysis[id];
    if (!a || a.status === "none" || a.status === "error") {
      return (
        <button className="library-analyze-btn" title="Run CV analysis" onClick={() => handleAnalyze(id)}>
          {a?.status === "error" ? "Retry" : "Analyze"}
        </button>
      );
    }
    if (a.status === "queued" || a.status === "running") {
      return <span className="library-analysis-status">Analyzing {Math.round((a.progress ?? 0) * 100)}%</span>;
    }
    return <span className="library-analysis-status done">✓ Analyzed</span>;
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onLoad(URL.createObjectURL(file));
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (url.trim()) onLoad(url.trim());
  };

  const handleUploadPick = () => uploadInputRef.current?.click();

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIsUploading(true);
    setUploadError(null);
    try {
      await uploadLibraryVideo(file, uploadTitle.trim() || file.name);
      setUploadTitle("");
      refreshLibrary();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setIsUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteLibraryVideo(id).catch(() => {});
    refreshLibrary();
  };

  return (
    <div className="video-loader">
      <div className="video-loader-inner">
        <p className="video-loader-title">Load match footage</p>

        <div className="library-box">
          <p className="library-label">Match library</p>
          {libraryError && <p className="data-source-error">{libraryError}</p>}
          {library && library.length === 0 && !libraryError && (
            <p className="library-empty">No matches stored yet — upload one below.</p>
          )}
          {library && library.length > 0 && (
            <ul className="library-list">
              {library.map((v) => (
                <li key={v.id} className="library-row">
                  <button className="library-row-main" onClick={() => onLoad(getStreamUrl(v.id), v.id)}>
                    <span className="library-title">{v.title}</span>
                    <span className="library-meta">
                      {formatDuration(v.durationSeconds)} · {formatFileSize(v.sizeBytes)}
                    </span>
                  </button>
                  {renderAnalysisControl(v.id)}
                  <button className="moment-delete" title="Delete from library" onClick={() => handleDelete(v.id)}>
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          {!libraryError && (
            <div className="library-upload-form">
              <input
                type="text"
                placeholder="Match title…"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
              />
              <button className="btn" disabled={isUploading} onClick={handleUploadPick}>
                {isUploading ? "Uploading…" : "Upload to library"}
              </button>
              <input
                ref={uploadInputRef}
                type="file"
                accept="video/*"
                onChange={handleUploadFile}
                style={{ display: "none" }}
              />
            </div>
          )}
          {uploadError && <p className="data-source-error">{uploadError}</p>}
        </div>

        <div className="video-loader-divider">or</div>
        <button className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
          Choose local video file (not saved)
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          onChange={handleFile}
          style={{ display: "none" }}
        />
        <div className="video-loader-divider">or</div>
        <form onSubmit={handleUrlSubmit} className="video-loader-url-form">
          <input
            type="text"
            placeholder="Paste a video URL…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button className="btn" type="submit">Load</button>
        </form>
        <button className="btn btn-link" onClick={onSkip}>
          Skip — start with a blank tactics board
        </button>
      </div>
    </div>
  );
}
