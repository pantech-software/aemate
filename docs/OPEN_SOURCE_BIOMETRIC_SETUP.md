# Open-source biometric verification

The application no longer uses a hosted biometric service or cloud credentials. The provider boundary is `OPEN_SOURCE_AI`, and attendance remains fail-closed until the server has the exact local model artifacts and a validated inference adapter.

## Configuration

```dotenv
FACE_PROVIDER=disabled
FACE_MODEL_PATH=./models/face-embedding.onnx
LIVENESS_MODEL_PATH=./models/face-antispoof.onnx
FACE_MODEL_VERSION=arcface-compatible-v1
LIVENESS_MODEL_VERSION=minifasnetv2-se-v1
FACE_MATCH_THRESHOLD=0.72
LIVENESS_THRESHOLD=0.80
FACE_MAX_CAPTURE_FRAMES=5
```

Set `FACE_PROVIDER=OPEN_SOURCE_AI` only after the model files, preprocessing, output-shape checks, and real-camera tests have been completed. Do not store raw camera frames. Store only a normalized embedding, model versions, verification scores, and audit metadata.

The intended model candidates are an [Apache-2.0 ArcFace-compatible ONNX embedding model](https://github.com/onnx/models/blob/main/validated/vision/body_analysis/arcface/README.md) and the [Apache-2.0 MiniFASNetV2-SE anti-spoof model](https://github.com/facenox/face-antispoof-onnx). Model licenses and redistribution terms must be reviewed before deployment. Anti-spoofing is an attack classifier, not a guarantee against every replay, mask, screen, or synthetic-face attack; validate it with the cameras and lighting used at the office.

## Implemented deployment

The `biometric` service is private to the Docker network. `biometric/install-models.py` downloads InsightFace `buffalo_l` (SCRFD detector plus ArcFace-compatible recognition) and the Apache-2.0 MiniFASNetV2-SE ONNX anti-spoof model from the pinned upstream release locations during image build. The service exposes only authenticated `/health`, `/v1/register`, and `/v1/verify` endpoints to the Node API.

The Node API encrypts the normalized embedding with AES-256-GCM before storing it in `FaceProfile`; raw camera images are not persisted. A registration becomes `REGISTERED` only after exactly one face, quality, liveness, and embedding processing all succeed. Punch endpoints require the authenticated employee, active registered profile, fresh camera capture, liveness, similarity threshold, and server-side geofence.

Use `FACE_PROVIDER=disabled` until the private service is healthy. Set `OPEN_SOURCE_AI` only after `docker compose up --build` completes and `GET /health` through the API's admin status confirms both models are ready. InsightFace model-pack terms must be reviewed for the organization's intended use; the anti-spoof artifact is Apache-2.0. Anti-spoofing reduces replay risk but is not a universal guarantee against every attack.
