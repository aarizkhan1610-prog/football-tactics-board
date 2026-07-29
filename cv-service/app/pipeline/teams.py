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


def embed_crops(crops: list["object"]):
    """crops: list of HxWx3 player crops. Returns an (N, D) embedding array."""
    import numpy as np

    if not crops:
        return np.zeros((0, 0))
    model, processor, torch = _load_embedder()
    inputs = processor(images=crops, return_tensors="pt")
    with torch.no_grad():
        feats = model.get_image_features(**inputs)
    return feats.cpu().numpy()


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
