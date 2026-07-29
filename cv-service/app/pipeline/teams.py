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
        from transformers import AutoModel, AutoProcessor  # type: ignore

        model = AutoModel.from_pretrained("google/siglip-base-patch16-224")
        processor = AutoProcessor.from_pretrained("google/siglip-base-patch16-224")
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
