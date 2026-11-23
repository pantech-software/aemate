# AE Global Attendance

Production-oriented attendance platform foundation for AE Global.

## Current implementation

- Technical architecture and Mermaid data-flow diagrams: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)
- Backend REST foundation with security headers, rate limiting, environment validation, MongoDB models, single-admin bootstrap, employee-ID login, RBAC, employee/office/shift endpoints, geofence verification, audit logs, immutable attendance events, and fail-closed face/liveness adapter.
- Biometric verification is implemented as a private Python service using InsightFace/ArcFace-compatible embeddings plus MiniFASNetV2-SE anti-spoofing. Attendance remains fail-closed until the service health check and model validation succeed.

## Local development

1. Copy `.env.example` to `backend/.env` and replace all secrets.
2. Start MongoDB.
3. Run `npm.cmd install`.
4. Run `npm.cmd run build`.
5. Run `npm.cmd --workspace backend run dev`.

## Production administrator roles

- `ADMIN` retains the existing management features.
- `SUPER_ADMIN` inherits admin access and can make audited attendance date/time corrections. Corrections preserve before/after values in the audit log and recalculate working minutes. Any generated, approved, or published payroll in an affected period is reopened as `GENERATED` and marked for review so stale salary slips are not exposed.
- The `SUPER_ADMIN` account is stored in MongoDB. Its password is stored only as an Argon2 hash and is not read from environment variables or source control.

For local biometric development, install Docker Desktop and run `docker compose up --build mongodb biometric api`. Set `FACE_PROVIDER=OPEN_SOURCE_AI`, `FACE_API_URL=http://biometric:8000`, a random `FACE_API_KEY`, and a random `BIOMETRIC_ENCRYPTION_KEY` in the API environment. The biometric image downloads and installs the pinned open-source model artifacts during its build; it is never exposed through a host port.

The employee flow is `/employee/face/register/direct` for registration, followed by `/attendance/punch-in` and `/attendance/punch-out`. Each request contains a camera image captured by the browser; the server ignores any client verification flags and performs face count, quality, liveness, embedding, similarity, geofence, and attendance authorization checks itself.

Both employee and admin login now use an ID only. Admin login ID is `vospl2098`. This is intentionally less secure than password-based authentication and should not be exposed publicly without an additional SSO, network restriction, or strong biometric/provider gate.
