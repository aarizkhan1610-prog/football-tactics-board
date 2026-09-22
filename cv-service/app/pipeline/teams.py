"""Stage 5 — team classification via SigLIP embeddings → UMAP → KMeans(2).

Far more robust than raw jersey-color clustering (what the browser tool does):
SigLIP embeddings are lighting/pose invariant, and clustering happens once per
match over all collected crops rather than per frame.
"""
from __future__ import annotations

_embedder = None


def _load_embedder():
    global _embedder
    if _embedder is None:
        import torch  # type: ignore
        # Image processor only — SigLIP's full AutoProcessor also loads the text
        # tokenizer (needs SentencePiece), which we never use: team clustering
        # runs purely on image embeddings via get_image_features.
        from transformers import AutoImageProcessor, AutoModel  # type: ignore

        model = AutoModel.from_pretrained("google/siglip-base-patch16-224")
        processor = AutoImageProcessor.from_pretrained("google/siglip-base-patch16-224")
        _embedder = (model, processor, torch)
    return _embedder


# Crops per forward pass. A full match's tracks run to thousands of crops, and
# preprocessing them in one call materializes every 224x224x3 tensor at once —
# gigabytes before the model has seen anything.
EMBED_BATCH = 64


def embed_crops(crops: list["object"]):
    """crops: list of HxWx3 player crops. Returns an (N, D) embedding array."""
    import numpy as np

    if not crops:
        return np.zeros((0, 0))
    model, processor, torch = _load_embedder()
    batches = []
    with torch.no_grad():
        for i in range(0, len(crops), EMBED_BATCH):
            inputs = processor(images=crops[i : i + EMBED_BATCH], return_tensors="pt")
            batches.append(model.get_image_features(**inputs).cpu().numpy())
    return np.concatenate(batches)


def dominant_hex(crops: list["object"]) -> str:
    """Median jersey color of a set of RGB crops, as a #rrggbb hex string.

    Samples the torso band (central width, upper-middle height) of each crop to
    avoid grass/skin, then takes the median across crops so a few odd frames
    don't skew the color. Falls back to grey if crops are unusable.
    """
    import numpy as np

    torso = []
    for c in crops:
        if c is None or getattr(c, "size", 0) == 0:
            continue
        h, w = c.shape[:2]
        if h < 4 or w < 4:
            continue
        band = c[int(0.20 * h):int(0.55 * h), int(0.25 * w):int(0.75 * w)]
        if band.size == 0:
            continue
        torso.append(band.reshape(-1, 3).mean(axis=0))
    if not torso:
        return "#888888"
    r, g, b = np.median(np.stack(torso), axis=0).astype(int).clip(0, 255)
    return f"#{r:02x}{g:02x}{b:02x}"


def cluster_two_teams(embeddings) -> list[int]:
    """Reduce with UMAP then KMeans(2). Returns a team label (0/1) per crop."""
    import numpy as np

    n = len(embeddings)
    if n == 0:
        return []
    if n < 2:
        return [0] * n

    from sklearn.cluster import KMeans  # type: ignore
    import umap  # type: ignore

    reduced = umap.UMAP(n_components=8, n_neighbors=min(15, n - 1)).fit_transform(embeddings)
    labels = KMeans(n_clusters=2, n_init=10, random_state=0).fit_predict(reduced)
    return [int(x) for x in labels]


def hex_distance(a: str, b: str) -> float:
    """Squared RGB distance between two #rrggbb colors (for label alignment)."""
    ar, ag, ab = int(a[1:3], 16), int(a[3:5], 16), int(a[5:7], 16)
    br, bg, bb = int(b[1:3], 16), int(b[3:5], 16), int(b[5:7], 16)
    return (ar - br) ** 2 + (ag - bg) ** 2 + (ab - bb) ** 2


class TeamClassifier:
    """Fit two kits once on a sample of crops, then label any crop by kit.

    Fitting on a subset and predicting the rest is what lets per-frame team
    assignment scale to a full match without embedding every crop through UMAP
    fresh — the reducer + KMeans are reused. Labels are arbitrary (0/1); callers
    align them to Team A/B via jersey colour.
    """

    def __init__(self) -> None:
        self._reducer = None
        self._kmeans = None
        self._single = False  # degenerate: everything is one team

    def fit(self, crops: list["object"]) -> "TeamClassifier":
        from sklearn.cluster import KMeans  # type: ignore
        import umap  # type: ignore

        emb = embed_crops(crops)
        n = len(emb)
        if n < 4:
            self._single = True
            return self
        self._reducer = umap.UMAP(n_components=8, n_neighbors=min(15, n - 1)).fit(emb)
        self._kmeans = KMeans(n_clusters=2, n_init=10, random_state=0).fit(self._reducer.transform(emb))
        return self

    def predict(self, crops: list["object"]) -> list[int]:
        if not crops:
            return []
        if self._single or self._reducer is None or self._kmeans is None:
            return [0] * len(crops)
        reduced = self._reducer.transform(embed_crops(crops))
        return [int(x) for x in self._kmeans.predict(reduced)]
