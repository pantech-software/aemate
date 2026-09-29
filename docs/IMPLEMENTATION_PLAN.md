# AE Global Attendance Platform

## Architecture

- `backend`: TypeScript, Express, MongoDB/Mongoose, Zod, Argon2, JWT access/refresh tokens.
- `web`: React + Vite, responsive employee/admin SPA and PWA shell.
- `mobile`: Expo React Native employee application.
- `packages/shared`: shared API contracts, enums, attendance types, and validation primitives.
- External biometric/liveness provider integration is isolated behind a `FaceVerificationProvider` interface. The default adapter is fail-closed; production deployment must configure a provider and encrypted object storage according to its compliance requirements.

## Delivery phases

1. Foundation: workspace, shared contracts, environment validation, API health checks, database connection, security middleware.
2. Authentication and identity: single seeded admin, employee-ID-only login, password change/activation, refresh-token rotation, role guards.
3. Administration: employees, offices, shifts, settings, audit logs.
4. Verification services: Haversine geofence checks, configurable GPS accuracy, biometric provider adapter and verification records.
5. Attendance: centralized `verifyAttendance`, immutable events, daily record upsert, duplicate/state protection, server timestamps.
6. Reporting: daily/monthly/yearly aggregations and export service.
7. Web application: admin dashboard and employee attendance flows with camera/GPS permission handling.
8. Mobile application: Expo screens, permission-aware capture flow, secure token storage.
9. Hardening: automated tests, rate limits, deployment manifests, observability, retention policies, and provider-specific compliance review.

## Data flow

```mermaid
flowchart LR
    A[Admin / Employee Web] -->|JWT| API[REST API]
    M[Expo Android App] -->|JWT| API
    API --> AUTH[Auth + RBAC]
    API --> ATT[Attendance Decision Engine]
    ATT --> GEO[Server Haversine Geofence]
    ATT --> FACE[Face/Liveness Provider Adapter]
    ATT --> DB[(MongoDB)]
    AUTH --> DB
    API --> AUDIT[Immutable Audit Log]
    AUDIT --> DB
    DB --> REPORT[Report Aggregations]
    REPORT --> API
```

## Attendance verification sequence

```mermaid
sequenceDiagram
    participant E as Employee client
    participant API as REST API
    participant G as Geolocation service
    participant F as Face/liveness provider
    participant DB as MongoDB
    E->>API: punch-in/out + GPS + verification token
    API->>API: authenticate employee and load active shift/office
    API->>G: calculate distance and accuracy decision
    API->>F: verify provider result / face match / liveness
    API->>DB: transaction: attendance event + daily record + audit log
    DB-->>API: committed result
    API-->>E: verified attendance status
```

## Production decisions

- The backend never trusts client distance, status, or timestamps.
- Raw biometric images are not stored in MongoDB. A provider reference/template is stored only when the provider contract permits it; provider retention and deletion are explicit configuration.
- Continuous location tracking is out of scope for attendance events; the system stores location at verification events and labels the admin view as last verified.
- The one-admin invariant is enforced in code and database indexes. Admin creation is not exposed through normal UI.
- Manual corrections use a separate admin endpoint, mandatory reason, immutable audit event, and never rewrite the original event history.
