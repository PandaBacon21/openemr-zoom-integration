# Zoomly Internal Integration Reference

Internal developer notes for the Zoom <-> OpenEMR bridge.  
This is a working reference for model contracts, webhook payload expectations, and integration-specific code mappings.

Related planning:

- [Architecture & Deployment Handoff](../../ARCHITECTURE.md) is the top-level system view — service topology, network segmentation, data flow sequences, env var inventory, and the K8s migration must / should / preserve summary.
- [Implementation Setup Guide](implementation-setup-guide.md) explains repo-based deployment, required credentials, and first-run setup.
- The Phase 2 sprint plan (Sprints 7-13; 9, 10 and 11 were skipped) and the tech-debt items referenced below (`TD-01` etc.) live in gitignored internal planning docs under `docs/internal/zcc/`, so they are not in the repo.

## Data Models

### `zoom_accounts` (`ZoomAccount`)

| Column                              | Type                         | Required | Notes                                                          |
| ----------------------------------- | ---------------------------- | -------- | -------------------------------------------------------------- |
| `account_id`                        | `String(128)`                | yes      | Zoom account-level identifier, primary key                     |
| `key_version`                       | `Integer`                    | yes      | Encryption key version used for row-level secrets              |
| `nickname`                          | `String(128)`                | no       | Optional display name for the registration/config UI           |
| `client_id`                         | `String(128)`                | yes      | Zoom OAuth client ID                                           |
| `client_secret`                     | `EncryptedType(String(256))` | yes      | Zoom OAuth client secret (encrypted at rest)                   |
| `webhook_secret`                    | `EncryptedType(String(256))` | no       | Zoom webhook secret (encrypted at rest)                        |
| `tenant_id`                         | `String(10)`                 | no       | Zoom EHR Context tenant ID used in `X-Tenant-ID`               |
| `ehr_context_username`              | `String(128)`                | no       | Basic Auth username for Zoom EHR Context token exchange        |
| `ehr_context_password_hash`         | `String(256)`                | no       | Hashed EHR Context Basic Auth password                         |
| `zoom_access_token`                 | `EncryptedType(Text)`        | no       | Cached Zoom token (encrypted at rest)                          |
| `zoom_token_expires_at`             | `DateTime(timezone=True)`    | no       | Zoom token expiry                                              |
| `openemr_client_id`                 | `String(256)`                | no       | Dynamic registration client ID from OpenEMR                    |
| `openemr_client_secret`             | `EncryptedType(String(256))` | no       | OpenEMR dynamic registration client secret (encrypted at rest) |
| `openemr_registration_access_token` | `EncryptedType(Text)`        | no       | Registration management token (encrypted at rest)              |
| `openemr_registration_client_uri`   | `String(512)`                | no       | Registration management URI                                    |
| `openemr_access_token`              | `EncryptedType(Text)`        | no       | Cached OpenEMR access token (encrypted at rest)                |
| `openemr_token_expires_at`          | `DateTime(timezone=True)`    | no       | OpenEMR token expiry                                           |
| `private_key_path`                  | `String(512)`                | no       | Filesystem path to per-account private key                     |
| `kid`                               | `String(256)`                | no       | JWKS key id used for private_key_jwt                           |
| `epic_kid`                          | `String(64)`                 | no       | Per-account Epic-ZCC JWKS key id                               |
| `epic_zcc_bearer_token`             | `EncryptedType(Text)`        | no       | Current opaque Epic-ZCC bearer token, encrypted at rest        |
| `epic_zcc_bearer_token_expires_at`  | `DateTime(timezone=True)`    | no       | Expiry for the Epic-ZCC bearer token                           |
| `is_active`                         | `Boolean`                    | yes      | Soft-active registration state                                 |
| `created_at`                        | `DateTime(timezone=True)`    | yes      | Created timestamp (UTC)                                        |
| `updated_at`                        | `DateTime(timezone=True)`    | yes      | Updated timestamp (UTC)                                        |

Relationships:

- `config` -> `AccountConfig | None`
- `user_mappings` -> `UserMapping[]`
- `appointment_type_filters` -> `AppointmentTypeFilter[]`
- `meeting_records` -> `MeetingRecord[]`

### `account_configs` (`AccountConfig`)

| Column                                | Type                      | Required | Notes                                                                                                            |
| ------------------------------------- | ------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `account_id`                          | `String(128, FK)`         | yes      | Primary key and FK to `zoom_accounts.account_id`                                                                 |
| `timezone`                            | `String(64)`              | yes      | Account-level IANA timezone, used as the *fallback* for Zoom meeting scheduling when a mapped provider has no `UserMapping.zoom_user_timezone` set. Also used for EHR appointment window conversion. Default `America/New_York` |
| `demo_patient_email_override_enabled` | `Boolean`                 | yes      | Enables demo patient email override                                                                              |
| `demo_patient_email_override`         | `String(256)`             | no       | Optional demo override for patient email communications                                                          |
| `demo_patient_phone_override_enabled` | `Boolean`                 | yes      | Enables demo patient phone override                                                                              |
| `demo_patient_phone_override`         | `String(32)`              | no       | Optional demo override for patient phone/SMS communications                                                      |
| `note_writeback_mode`                 | `String(32)`              | yes      | Controls note writeback target: `both`, `clinical_note_only`, or `soap_only`; default `both`                     |
| `epic_zcc_enabled`                    | `Boolean`                 | yes      | Enables account-scoped Epic-ZCC CTI endpoints; disabled accounts return 404                                      |
| `epic_zcc_connection_name`            | `String(256)`             | no       | Display/config name for the ZCC CTI connection                                                                   |
| `epic_zcc_backend_url`                | `String(256)`             | no       | ZCC Epic CTI backend used for outbound `initiate-call`                                                           |
| `epic_zcc_background_user_id`         | `String(128)`             | no       | Background user ID value entered in ZCC CTI config                                                               |
| `epic_zcc_background_user_id_type`    | `String(64)`              | no       | Background user ID type                                                                                          |
| `epic_zcc_phone_system_id`            | `String(128)`             | no       | Phone system ID value entered in ZCC CTI config                                                                  |
| `epic_zcc_phone_system_id_type`       | `String(64)`              | no       | Phone system ID type                                                                                             |
| `epic_zcc_recipient_id_type`          | `String(64)`              | yes      | Recipient ID type sent by ZCC; default `Phone`                                                                   |
| `created_at`                          | `DateTime(timezone=True)` | no       | Created timestamp (UTC)                                                                                          |
| `updated_at`                          | `DateTime(timezone=True)` | no       | Updated timestamp (UTC)                                                                                          |

### `user_mappings` (`UserMapping`)

| Column                           | Type                      | Required | Notes                                                                  |
| -------------------------------- | ------------------------- | -------- | ---------------------------------------------------------------------- |
| `id`                             | `Integer`                 | yes      | Primary key                                                            |
| `zoom_account_id`                | `String(128, FK)`         | yes      | FK to `zoom_accounts.account_id`                                       |
| `is_provider`                    | `Boolean`                 | yes      | Provider-role flag; requires provider fields when true                 |
| `is_zcc_agent`                   | `Boolean`                 | yes      | ZCC-agent-role flag; requires `zcc_user_id` when true                  |
| `openemr_user_id`                | `String(128)`             | no       | OpenEMR `users.id`; used by provider and ZCC-agent roles              |
| `openemr_fhir_id`                | `String(128)`             | no       | OpenEMR practitioner FHIR id; required when `is_provider=true`         |
| `openemr_provider_npi`           | `String(10)`              | no       | Provider NPI used by filter pipeline; required when `is_provider=true` |
| `openemr_provider_name`          | `String(256)`             | no       | Provider display name                                                  |
| `openemr_facility_id`            | `Integer`                 | no       | OpenEMR `users.facility_id` captured at mapping creation               |
| `openemr_facility_name`          | `String(255)`             | no       | OpenEMR facility display name captured at mapping creation             |
| `zoom_user_email`                | `String(256)`             | yes      | Zoom host/agent email                                                  |
| `zoom_user_name`                 | `String(256)`             | no       | Zoom display name                                                      |
| `zoom_user_id`                   | `String(128)`             | no       | Zoom user id                                                           |
| `zoom_user_type`                 | `Integer`                 | no       | Zoom license/type                                                      |
| `zoom_user_timezone`             | `String(64)`              | no       | IANA timezone from the mapped Zoom user's profile                      |
| `default_alternative_host_email` | `String(256)`             | no       | Default alternative host; not yet wired                                |
| `zcc_user_id`                    | `String(128)`             | no       | ZCC user id used for CTI recipient/agent routing                       |
| `agent_role`                     | `String(64)`              | no       | Optional agent role (`billing`, `intake`, `scheduling`, etc.)          |
| `is_active`                      | `Boolean`                 | yes      | Active mapping flag                                                    |
| `created_at`                     | `DateTime(timezone=True)` | no       | Created timestamp (UTC)                                                |

### `appointment_type_filters` (`AppointmentTypeFilter`)

| Column              | Type                      | Required | Notes                                                 |
| ------------------- | ------------------------- | -------- | ----------------------------------------------------- |
| `id`                | `Integer`                 | yes      | Primary key                                           |
| `zoom_account_id`   | `String(128, FK)`         | yes      | FK to `zoom_accounts.account_id`                      |
| `openemr_type_id`   | `String(128)`             | yes      | OpenEMR appointment category/list option id           |
| `openemr_type_name` | `String(256)`             | yes      | OpenEMR appointment category/list option display name |
| `integration`       | `String(16)`              | yes      | `epic` (default) or `veradigm` — see below            |
| `created_at`        | `DateTime(timezone=True)` | no       | Created timestamp (UTC)                               |

`integration` decides which pipeline an appointment type feeds:

- `epic` — the existing Zoom-meeting + clinical-note writeback pipeline. Only these rows form the allowlist in `filter_appointment_event`.
- `veradigm` — surfaced only on the external Veradigm appointment page. `filter_appointment_event` hard-drops these appointments with reason `veradigm_excluded`, so they never create a `MeetingRecord` and never get a note writeback.

The server default is `epic`, so rows created before the column existed keep their original behaviour.

### `meeting_records` (`MeetingRecord`)

| Column                   | Type                      | Required | Notes                                                                      |
| ------------------------ | ------------------------- | -------- | -------------------------------------------------------------------------- |
| `zoom_meeting_id`        | `String(128)`             | yes      | Zoom meeting ID, primary key                                               |
| `zoom_account_id`        | `String(128, FK)`         | yes      | FK to `zoom_accounts.account_id`                                           |
| `zoom_start_url`         | `String(1024)`            | no       | Host/alt-host start URL                                                    |
| `zoom_join_url`          | `String(1024)`            | no       | Patient join URL                                                           |
| `alternative_host_email` | `String(256)`             | no       | Captured alternative host                                                  |
| `openemr_appointment_id` | `String(128)`             | yes      | OpenEMR appointment/event id                                               |
| `openemr_user_id`        | `String(128)`             | yes      | OpenEMR provider/user id (`users.id`)                                      |
| `openemr_appt_status`    | `String(16)`              | no       | OpenEMR `apptstat`/`pc_apptstatus` code                                    |
| `status`                 | `String(64)`              | yes      | Internal progression status (for workflow orchestration)                   |
| `meeting_started_at`     | `DateTime(timezone=True)` | no       | Timestamp for when the Zoom meeting/arrival flow marks the meeting started |
| `created_at`             | `DateTime(timezone=True)` | no       | Created timestamp (UTC)                                                    |
| `updated_at`             | `DateTime(timezone=True)` | no       | Updated timestamp (UTC)                                                    |

Relationships:

- `patients` -> `MeetingPatient[]`
- `clinical_note` -> `ClinicalNoteRecord | None`

### `meeting_patients` (`MeetingPatient`)

| Column               | Type                      | Required | Notes                                                         |
| -------------------- | ------------------------- | -------- | ------------------------------------------------------------- |
| `id`                 | `Integer`                 | yes      | Primary key                                                   |
| `zoom_meeting_id`    | `String(128, FK)`         | yes      | FK to `meeting_records.zoom_meeting_id` (`ON DELETE CASCADE`) |
| `openemr_patient_id` | `String(128)`             | yes      | OpenEMR patient id                                            |
| `created_at`         | `DateTime(timezone=True)` | no       | Created timestamp (UTC)                                       |

### `clinical_note_records` (`ClinicalNoteRecord`)

| Column                  | Type                      | Required | Notes                                                         |
| ----------------------- | ------------------------- | -------- | ------------------------------------------------------------- |
| `id`                    | `Integer`                 | yes      | Primary key                                                   |
| `zoom_meeting_id`       | `String(128, FK)`         | yes      | FK to `meeting_records.zoom_meeting_id` (`ON DELETE CASCADE`) |
| `zoom_note_id`          | `String(128)`             | yes      | Zoom note identifier (unique)                                 |
| `zoom_note_title`       | `String(256)`             | no       | Note title                                                    |
| `note_content`          | `Text`                    | no       | Note body                                                     |
| `received_at`           | `DateTime(timezone=True)` | no       | Receipt timestamp                                             |
| `written_to_openemr_at` | `DateTime(timezone=True)` | no       | OpenEMR write timestamp                                       |
| `completed_in_zoom_at`  | `DateTime(timezone=True)` | no       | Zoom completion timestamp                                     |
| `is_written_to_openemr` | `Boolean`                 | yes      | Write success marker                                          |
| `is_completed_in_zoom`  | `Boolean`                 | yes      | Completion success marker                                     |
| `error_message`         | `Text`                    | no       | Error details                                                 |

### `veradigm_meetings` (`VeradigmMeeting`)

| Column                     | Type                      | Required | Notes                                             |
| -------------------------- | ------------------------- | -------- | ------------------------------------------------- |
| `openemr_appointment_id`   | `String(128)`             | yes      | OpenEMR appointment id, primary key               |
| `zoom_account_id`          | `String(128, FK)`         | yes      | FK to `zoom_accounts.account_id`                  |
| `openemr_provider_user_id` | `String(128)`             | no       | OpenEMR provider (`users.id`) the meeting was minted for |
| `zoom_meeting_id`          | `String(128)`             | yes      | Zoom meeting ID                                   |
| `start_url`                | `String(1024)`            | no       | Host start URL                                    |
| `join_url`                 | `String(1024)`            | no       | Patient join URL                                  |
| `created_at`               | `DateTime(timezone=True)` | no       | Created timestamp (UTC)                           |

Deliberately separate from `MeetingRecord`. The note-writeback pipeline and the appointment-status state machine both key off `MeetingRecord`, so keeping Veradigm meetings in their own table is what keeps them out of those flows. Rows are created on demand when a provider clicks Start/Join on the Veradigm page. Keying on the appointment id makes repeat clicks and reloads reuse the same meeting.

### `audit_log` (`AuditLog`)

| Column                     | Type                      | Required | Notes                  |
| -------------------------- | ------------------------- | -------- | ---------------------- |
| `id`                       | `Integer`                 | yes      | Primary key            |
| `event_type`               | `String(128)`             | yes      | Event category         |
| `zoom_account_id`          | `String(128)`             | no       | Context field          |
| `openemr_appointment_id`   | `String(128)`             | no       | Context field          |
| `openemr_encounter_number` | `String(128)`             | no       | Context field          |
| `openemr_user_id`          | `String(128)`             | no       | Context field          |
| `openemr_patient_id`       | `String(128)`             | no       | Context field          |
| `zoom_meeting_id`          | `String(128)`             | no       | Context field          |
| `zoom_note_id`             | `String(128)`             | no       | Context field          |
| `success`                  | `Boolean`                 | no       | Outcome marker         |
| `error_message`            | `Text`                    | no       | Error detail           |
| `detail`                   | `Text`                    | no       | Extra JSON/detail blob |
| `occurred_at`              | `DateTime(timezone=True)` | yes      | Event timestamp        |

## Admin API Auth Contract

The React config UI authenticates through `POST /api/auth/login`:

- Request body: `{"password": "..."}`
- Password is compared against `CONFIG_ADMIN_PASSWORD`
- Successful login returns an HS256 JWT signed with `CONFIG_JWT_SECRET`
- Token payload uses `sub = admin` and a 12-hour expiration

`GET /api/auth/verify` validates the same bearer token and returns `{"ok": true}` when valid.

Protected blueprints require:

```http
Authorization: Bearer <jwt>
```

JWT-protected blueprints:

- `/config/*`
- `/openemr/*`
- `/zoom/*`, except OpenEMR-signed note endpoints
- `/audit/*`

Webhook routes keep their own signature contracts and do not use the config JWT.

## Registration API Contract

`POST /config/register` creates a Zoom account registration.

Required JSON fields:

- `zoom_account_id`
- `zoom_client_id`
- `zoom_client_secret`
- `zoom_webhook_secret`
- `contact_email`

Optional JSON fields:

- `nickname`
- `timezone` (defaults to `America/New_York`)
- `ehr_context_username`
- `ehr_context_password`

Registration returns the saved `ZoomAccount` identity fields plus the created `AccountConfig.timezone` and default `AccountConfig.note_writeback_mode`. EHR Context credentials are stored on `ZoomAccount`; timezone, note writeback mode, demo override settings, and Epic-ZCC behavior/settings are stored on `AccountConfig`.

The registration flow auto-enables the dynamically registered OpenEMR client. After the RFC 7591 registration succeeds, Flask runs `UPDATE oauth_clients SET is_enabled = 1 WHERE client_id = :client_id` against the OpenEMR database. This removes the manual "Enable Client" step from the SE demo flow.

Rollback fires on either of two failure modes so the OpenEMR side never ends up with an enabled-but-orphaned client:

- **Auto-enable failure** (UPDATE raises, or matches 0 rows): registration aborts; the OpenEMR client is deregistered via the RFC 7591 management URI and the local keypair is deleted. Surfaced by `openemr.client_enabled` (success) / `openemr.client_enable_failed` (raises) audit events.
- **Flask DB-persist failure** (commit on the `ZoomAccount` / `AccountConfig` rows raises): same cleanup chain — `_deregister_from_openemr` + `delete_keypair` — so the (already-enabled) OpenEMR client doesn't outlive a Flask account that never persisted.

`_deregister_from_openemr` swallows its own errors, so a simultaneously-unavailable OpenEMR during cleanup never compounds the original failure.

`PATCH /config/register/<zoom_account_id>` updates editable registration and account config fields. Only fields sent with non-null values are updated; `false` is valid for boolean settings.

Editable JSON fields:

- `nickname`
- `zoom_client_secret`
- `zoom_webhook_secret`
- `ehr_context_username`
- `ehr_context_password`
- `timezone`
- `demo_patient_email_override_enabled`
- `demo_patient_email_override`
- `demo_patient_phone_override_enabled`
- `demo_patient_phone_override`
- `note_writeback_mode` (`both`, `clinical_note_only`, or `soap_only`)

`GET /config/registrations` includes `nickname`, `tenant_id`, EHR Context username, token status, `AccountConfig.timezone`, and the split demo patient contact override flags/values in each registration summary. `POST /config/register/<zoom_account_id>/verify` includes `nickname`, OpenEMR verification, Zoom verification, and a combined status message.

## Lookup And Audit API Contracts

JWT-protected lookup helpers:

- `GET /openemr/providers?zoom_account_id=...&search=...&id=...`
- `GET /openemr/appointment-types?zoom_account_id=...`
- `GET /zoom/users?zoom_account_id=...&search=...`
- `GET /zoom/zcc/users?zoom_account_id=...&search=...`

All four require an active `ZoomAccount` for the supplied `zoom_account_id`. OpenEMR provider responses include `user_id`, the OpenEMR `users.id` value that should be stored on `UserMapping.openemr_user_id` for webhook matching, EHR Context appointment lookups, and CTI agent bootstrap matching.

JWT-protected appointment-type filter configuration:

- `POST /config/appointment-types` accepts an optional `integration` (`epic` by default, or `veradigm`). Any other value is rejected.
- `GET /config/appointment-types?zoom_account_id=...&integration=...` returns each row's `integration`. Pass `integration` to get only that integration's rows. The admin UI uses this to render separate Epic and Veradigm sections.
- `DELETE /config/appointment-types/<type_id>` removes a filter row.

JWT-protected audit log endpoint:

- `GET /audit/logs`

Supported filters:

- `zoom_account_id`
- `event_type`
- `openemr_appointment_id`
- `openemr_encounter_number`
- `openemr_user_id`
- `openemr_patient_id`
- `zoom_meeting_id`
- `zoom_note_id`
- `success` (`true` or `false`)
- `date_from` / `date_to` ISO datetimes
- `page` / `per_page` pagination (`per_page` max 200)

Response shape:

```json
{
  "total": 1,
  "page": 1,
  "per_page": 50,
  "pages": 1,
  "logs": []
}
```

## Zoom EHR Context API Contract

These `/rest/*` routes are called by Zoom's EHR integration and are not config-JWT protected.

> **Gotcha:** The endpoint URLs configured on the Zoom Marketplace app's
> EHR Context tab must have no leading or trailing whitespace. Zoom silently
> drops the call (no webhook history entry on Zoom's side, no inbound request
> on Flask's side) if the URL has a stray space — a particularly hard failure
> to diagnose because Postman against the same URL works fine. If a session
> doesn't trigger `gettoken` even though identical config works for another
> account, character-by-character compare the URL fields first.

`GET /rest/auth/gettoken`

- Requires `X-Tenant-ID: <tenant_id>`
- Requires Basic Auth credentials matching `ZoomAccount.ehr_context_username` and `ehr_context_password_hash`
- Returns `{"token": "...", "token_type": "Bearer", "expires_in": 3600}`
- Token is an HS256 JWT signed with Flask `SECRET_KEY` and includes `sub` and `tid` claims set to the tenant ID

`POST /rest/openendpoint/service/getAppointments`

- Requires the same `X-Tenant-ID`
- Requires `Authorization: Bearer <token-from-gettoken>`
- Body: `{"dateTime": "2026-04-27T16:00:00", "zoomUserId": "..."}` where `dateTime` is UTC
- Resolves `zoomUserId` through `UserMapping.zoom_user_id`
- Requires `UserMapping.openemr_user_id`
- Converts the UTC query time into `AccountConfig.timezone`, queries OpenEMR appointments within +/- 2 hours, and returns Zoom's expected appointment list wrapper:

```json
{
  "status": 200,
  "response": [
    {
      "appointmentId": "391",
      "providerId": "10",
      "patientId": "109",
      "startTime": "2026-04-27T16:00:00Z",
      "endTime": "2026-04-27T16:30:00Z",
      "serviceType": "Zoom Telehealth",
      "name": "Aisha Johnson",
      "dob": "1993-01-25",
      "gender": "Female",
      "appointmentType": "Telehealth Zoom"
    }
  ]
}
```

## OpenEMR Appointment Webhook Contract

OpenEMR listener sends JSON payloads to `POST /webhooks/openemr` signed with:

- Header `X-Zoomly-Signature`
- Value `hex(hmac_sha256(raw_body, OPENEMR_FLASK_SECRET))`

`appointment.set` payload fields:

- `event` (`appointment.set`)
- `eid`
- `pid`
- `provider_id`
- `category_id`
- `appointment_date`
- `appointment_time`
- `duration_minutes`
- `appt_status`
- `facility_id`
- `title`
- `room`
- `comments`
- `fired_at`

`appointment.deleted` payload fields:

- `event` (`appointment.deleted`)
- `eid`
- `fired_at`

Current bridge behavior:

- Validates signature and minimal payload shape
- For `appointment.set`:
  - filters by `UserMapping.openemr_user_id` and the appointment-type allowlist (`integration='epic'` rows only)
  - drops Veradigm-typed appointments with reason `veradigm_excluded`, even when the provider is mapped, so they never create a meeting
  - creates new meetings when no `MeetingRecord` exists
  - updates existing meetings when `MeetingRecord` exists and Zoom meeting is still present
  - recreates meetings when `MeetingRecord` exists but Zoom meeting was deleted
  - writes meeting links back to OpenEMR appointment row:
    - `pc_website` = `<start_url>`
  - writes `MeetingRecord` and `MeetingPatient` rows
  - returns one of: `ok`, `partial`, `error`, `dropped`
- For `appointment.deleted`:
  - finds `MeetingRecord` rows by `eid`
  - deletes Zoom meetings
  - branches on local state: removes the `MeetingRecord` (cascade clears `MeetingPatient` rows) when no `ClinicalNoteRecord` exists, or preserves the row with `status="cancelled"` when a `ClinicalNoteRecord` exists so the chart-data audit trail is retained
  - returns one of: `deleted`, `no_record`, `error`

Audit event taxonomy is canonical in the `write_audit_log()` docstring at `server/app/services/audit.py` — read that before adding or referencing event types. As of Sprint 7 cleanup, coverage spans appointment lifecycle, meeting lifecycle, clinical-note pipeline (async + manual fetch), encounter create/claim, and Zoom completion outcomes. Categories at a glance:

- `appointment.*` — webhook receipt, drop reasons (`detail.reason` of `missing_provider_id`, `provider_unmapped`, `account_inactive`, `veradigm_excluded`, `type_mismatch`), patient arrival, delete-no-record
- `meeting.*` — create/update/recreate/delete success and failure, `meeting.started`, `meeting.cancelled` (appointment deleted but local row preserved because a `ClinicalNoteRecord` exists; `detail.preserved=True`, `detail.reason="clinical_note_present"`)
- `openemr.url_writeback_*` — appointment URL writeback outcomes
- `note.*` — receipt, async scheduling, content fetch (including `note.fetched_after_retry`, `note.content_empty`, `note.fetch_error`), record creation, write success/failure, drop/context-missing paths, async safety nets (`note.handler_error`, `note.async_job_error`), and manual fetch (`note.manual_fetch_requested`, `note.manual_fetch_failed` with `detail.reason`)
- `encounter.*` — `encounter.created` (with `detail.trigger`), `encounter.create_failed`, `encounter.claimed` (manual-fallback match path, S7-01). The tracker-path stamp of a UI-created encounter (see Encounter resolution below) is logged, not audited.
- `zoom.completion_*` — completion success, skipped (idempotent), error
- `zoom.webhook_signature_failed` — Zoom HMAC mismatch
- `jwks.fetched` — `/.well-known/jwks.json` endpoint hit; `detail.client_ip`, `detail.active_accounts`, `detail.keys_served`. Useful for diagnosing OpenEMR JWKS cache behavior (S7-08)
- `openemr.token_refresh_failed` — `get_openemr_token` failure; HTTPError carries `detail.status_code`, `detail.oauth_error`, `detail.body_snippet`; otherwise `detail.stage="network"` or `"assertion"`. Pairs with `openemr.token_verify_failed` on the UI verify path
- `openemr.token_verify_*` — UI verify endpoint outcomes (`success` / `failed`). `failed` carries `detail.status_code` on HTTPError or `detail.stage="unexpected"` otherwise
- `zoom.token_refresh_failed` — `_fetch_zoom_token` failure; HTTPError carries `detail.status_code`, `detail.zoom_error`, `detail.body_snippet`; otherwise `detail.stage="network"` or `"fetch"`. Pairs with `zoom.credentials_validation_failed` on the registration path
- `zoom.credentials_*` — registration-time validation outcomes (`validated` with `detail.scopes` / `validation_failed` with `detail.status_code`)
- `zoom.webhook_account_mismatch` — payload account_id didn't match the URL path account_id on a per-account webhook (`/webhooks/zoom/<account_id>`)
- `demo.*` — Hydrate Demo Data orchestrator and past-encounter seeder events (Sprint 13): `hydrate_started`, `hydrate_completed`, `hydrate_request_failed`, `hydrate_provider_skipped` (with `detail.reason`), `future_appointment_created`, `future_appointment_create_failed`, `future_meeting_created`, `future_meeting_backfilled`, `past_encounter_seeded`, `past_encounter_skipped` (with `detail.reason`), `past_encounter_failed` (with `detail.stage`), `veradigm_appointment_created`. Full taxonomy + detail field shapes in `services/audit.py`.
- `veradigm.*` — on-demand Veradigm meeting minting: `veradigm.meeting_created` and `veradigm.meeting_create_failed` (emitted from `services/veradigm/meeting.py`; not yet listed in the `write_audit_log()` docstring).
- `epic_zcc.*` — Epic-ZCC CTI auth, PatientLookUp, ReceiveCommunication3, screen-pop dispatch, and outbound initiate-call events. Full taxonomy + detail field shapes in `services/audit.py`.

`note.written` and `note.write_failed` include `openemr_encounter_number` and `detail.content_blank`; manual-fetch flows carry `detail.trigger=manual_fetch`.

## Zoom Webhook Contract

Zoom sends signed webhook payloads to the per-account URL `POST /webhooks/zoom/<account_id>`. The path `account_id` is the only way to pick the right `webhook_secret` during CRC URL validation, because that payload carries no account id. Every other event cross-checks `payload.account_id` against the path. A mismatch is audited as `zoom.webhook_account_mismatch` and returns 400.

Current supported Zoom events:

- `endpoint.url_validation` returns Zoom's CRC `plainToken` / `encryptedToken` response
- `clinical_notes.note_created` records note receipt and schedules an immediate async fetch (delay=0). If Zoom serves empty content on the first read, the fetcher retries up to 3 times with 15s between attempts (handles a historical Zoom bug that has since been resolved but the retry stays in place as a safety net). Writes to OpenEMR using `AccountConfig.note_writeback_mode`.
- `meeting.started` marks the `MeetingRecord` as `started`, stamps `meeting_started_at`, and helps EHR Context resolve shared Zoom user mappings. Also flips the OpenEMR appointment to In Exam Room (`<`).
- `meeting.ended` flips the OpenEMR appointment to Checked Out (`>`).
- `meeting.participant_jbh_waiting` is the patient-arrived signal — fires when a participant clicks the join URL before the host starts the meeting. Updates the OpenEMR appointment status to Arrived (`@`) and attempts encounter creation. `meeting.participant_joined_waiting_room` stays in the dispatcher as a defensive fallback only. Under our settings it fires only after the host has joined, so it is not the arrival signal.

Encounter resolution (`find_encounter_for_appointment` / `ensure_encounter_for_appointment`) tries three sources in order:

1. `patient_tracker.encounter`, the canonical pointer the Flow Board reads
2. `form_encounter.external_id = 'zoom_eid_{eid}'`
3. the guarded manual fallback for a UI-created encounter on the same date

When the tracker path adopts an encounter with an empty `external_id`, it stamps `zoom_eid_{eid}` on it via `_claim_encounter()`. That is the normal case for an encounter created through OpenEMR's UI. Every downstream Zoom-link check reads that marker: `complete_zoom_note` refuses with `not_zoom_encounter` without it, and `forms.php` hides the Retrieve Zoom Note button. Non-empty values are never overwritten, which protects another appointment's `zoom_eid_*` and the seeded `zpanel_h*` ids.

Manual note endpoints under `/zoom/encounter/<encounter_number>/...` are OpenEMR-signed, JWT-exempt routes:

- `fetch_zoom_note` resolves a `note_id` via `MeetingRecord.clinical_note.zoom_note_id`. When multiple `ClinicalNoteRecord` rows exist for one meeting (e.g. a failed/empty note followed by a real one), the relationship returns the most-recently-received note (`order_by="ClinicalNoteRecord.received_at.desc()"`). Form dedup is encounter-scoped, so repeated retrieves on the same encounter update the existing SOAP + Clinical Notes forms in place. **Limitation:** recurring Zoom meetings that share a `zoom_meeting_id` across multiple appointments are not yet supported — the schema forces 1 MeetingRecord per Zoom meeting. Tracked as TD-01.
- `complete_zoom_note` marks the stored Zoom note complete; the route is idempotent and returns 200 for valid skip/error outcomes so OpenEMR UI actions are not blocked

## Epic-ZCC CTI API Contract

These routes are registered only when `ENABLE_EPIC_ZCC=true`. Account lookup
is done from the path. Unknown, inactive, or CTI-disabled accounts return 404.

External account-scoped base path:

```text
/zoomly/<zoom_account_id>/interconnect-amcurprd-oauth
```

JWT-protected admin configuration endpoints:

- `GET /config/account/<zoom_account_id>/epic-zcc`
- `PATCH /config/account/<zoom_account_id>/epic-zcc`
- `POST /config/account/<zoom_account_id>/epic-zcc/initialize`

Configuration response fields include the global Epic client ID from
`EPIC_ZCC_CLIENT_ID`, the per-account `epic_kid`, the generated instance URL,
the generated JWKS URL, and the `AccountConfig.epic_zcc_*` settings.

External ZCC/Epic-shaped endpoints:

- `POST /oauth2/token` — validates Zoom's JWT client assertion and issues a stored opaque bearer token.
- `GET /oauth2/keys/1/<epic_kid>` — serves the single per-account JWKS used by outbound CTI assertions.
- `POST /api/epic/2012/EMPI/Patient/PATIENTLOOKUP/Lookup` — XML PatientLookUp; OR-searches by supported patient criteria and caches results by normalized caller phone number for the later ReceiveCommunication3 event.
- `GET /api/FHIR/R4/Practitioner` — FHIR R4 Practitioner search by `identifier`, `_id`, `name`, or `family`/`given`.
- `POST /api/epic/2023/Common/Utility/RECEIVECOMMUNICATION3/ReceiveCommunication3` — accepts XML or JSON, resolves the ZCC recipient through `UserMapping`, and dispatches OpenEMR screen-pop events.
- `GET /screenpop/stream` — account/user-scoped SSE stream for browser navigation events.
- `POST /cti/initiate-call` — OpenEMR HMAC-signed click-to-dial route (invoked from the Demographics contact section) that calls ZCC's Epic initiate-call API. The resulting outbound RC3 (`ContactType=Outgoing`) pops a small "Calling…" confirmation modal for the dialing agent — no PatientLookUp cache preload, no chart navigation.

OpenEMR-facing helper:

- `POST /zoomly/epic-zcc/screenpop/bootstrap` — HMAC-signed PHP helper that returns stream URLs for active agent mappings belonging to the logged-in OpenEMR user. OpenEMR treats a non-empty stream response as the session's ZCC-agent capability flag.

Operational notes:

- OpenEMR click-to-call controls are session-gated. `cti_subscriber_inject.php` writes `$_SESSION['zoomly_is_zcc_agent']` from the bootstrap result; `main.php`/`cti_panel.php` load the CTI assets, and click-to-call phone links render only on the patient **Demographics contact section** for sessions with active ZCC-agent streams. Click-to-call was removed from the Patient Finder and the calendar event popout. Non-ZCC users see plain phone numbers.
- Demo seed phone numbers ending in `555-####` are intentionally left unlinked by `cti_phone_inject.js`, preventing synthetic demo numbers from being dialed through ZCC.
- PatientLookUp results are held in a short process-local cache for ReceiveCommunication3. The cache is keyed by account + normalized phone number, is single-use once consumed by ReceiveCommunication3, and uses the same short TTL as PatientLookUp.
- Outbound click-to-dial does not preload any cache. After ZCC accepts the initiate-call request it echoes an RC3 with `ContactType=Outgoing`, which Zoomly turns into an `outbound_call` SSE event → a small "Calling…" confirmation modal for the dialing agent (no chart navigation).
- Gunicorn currently runs one worker, so the process-local cache is consistent inside one Flask process. A future multi-worker or multi-replica deployment would need a shared cache or a different screen-pop correlation strategy.

## Veradigm Telehealth API Contract

A deliberately lean integration, in contrast to the embedded Epic path. It is read-only against OpenEMR: no writeback, no CTI, no note pipeline, no Flow Board changes. The blueprint is always registered (no feature flag) under `/veradigm`.

### Auth: two contexts

The blueprint's `before_request` guard calls `resolve_context()` (`blueprints/veradigm/veradigm_auth.py`) on every route except the three that authenticate themselves (`launch`, `ehr-login`, `nav-bootstrap`). The context is chosen like this:

| Request carries                                         | Context | Scope                                               |
| ------------------------------------------------------- | ------- | --------------------------------------------------- |
| No `Authorization: Bearer` header + valid `veradigm_session` cookie | `ehr`   | Launching provider's account; page defaults to that provider |
| Valid admin JWT (bearer header or `admin_token` cookie) | `admin` | Account named by `zoom_account_id`; all providers   |
| Neither                                                 | —       | `401 {"error": "unauthorized"}`                     |

The bearer-header check comes first for a reason. The admin console and the EHR page share the Flask origin, so a browser logged into the admin console also sends `admin_token` on the EHR page. The admin axios client always sends a bearer header and the EHR page never does, so the header is what tells the two apart.

`veradigm_session` is an HS256 JWT signed with `SECRET_KEY` (`ctx="veradigm"`, `provider_id`, `account_id`). It lives for 1 hour and is set `httponly`, `secure`, `samesite=Lax`.

### Endpoints

`GET /veradigm/launch?u=<openemr_user_id>&ts=<unix>&sig=<hex>`

- `sig` = `hex(hmac_sha256("{u}:{ts}", OPENEMR_FLASK_SECRET))`, built by `veradigm_nav_button.php`
- `ts` must be no more than 300 s old (60 s of clock-skew tolerance)
- `u` must have an active provider-role `UserMapping`
- Success sets `veradigm_session` and returns 302 to `/healthcare/veradigm/appointments`. Any failure returns 302 to `OPENEMR_PUBLIC_URL`, the EHR login.

`GET /veradigm/ehr-login` is a public 302 back to `OPENEMR_PUBLIC_URL`. The SPA sends users here on a 401.

`GET /veradigm/appointments[?zoom_account_id=...]` (dual auth; admin context requires `zoom_account_id`, otherwise 400; unknown or inactive account returns 404)

Returns the page payload for every Veradigm-mapped provider across last, this and next week. Only appointments whose type is an `integration='veradigm'` filter are included.

```json
{
  "today": "2026-12-14",
  "default_provider_id": "12",
  "providers": [{ "id": "12", "name": "Dr. Example" }],
  "appointments": [
    {
      "appointment_id": "512",
      "patient_id": "130",
      "patient_name": "Jane Doe",
      "provider_id": "12",
      "provider_name": "Dr. Example",
      "appointment_type": "Veradigm Telehealth Visit",
      "start_time": "2026-12-15T11:00:00",
      "end_time": "2026-12-15T11:30:00",
      "status": "-",
      "has_meeting": false,
      "start_url": null,
      "join_url": null
    }
  ]
}
```

`default_provider_id` is the launching provider in EHR context and `null` in admin context.

`POST /veradigm/appointments/<eid>/meeting` (dual auth; admin context takes `zoom_account_id` as a query or body field)

Returns the existing `VeradigmMeeting` for the appointment, or creates one with `create_zoom_meeting()`. It never calls `create_meeting_for_appointment()` and never touches `MeetingRecord` or `pc_website`.

- `200 {"meeting_id", "start_url", "join_url", "reused"}`
- Errors (`{"error": "<reason>"}`): `appointment_not_found` 404, `not_veradigm_appointment` 400, `provider_not_mapped` 409, `zoom_create_failed` 502, `account_not_found` 404

`POST /veradigm/nav-bootstrap` (OpenEMR HMAC body-signed, `X-Zoomly-Signature`)

- Body: `{"openemr_user_id": "12"}`; missing → 400
- Returns `{"is_provider": bool, "provider_id": str | null, "account_id": str | null}` from the active provider-role `UserMapping`

### Hydration

`POST /config/demo/hydrate` also creates **2 Veradigm-typed appointments per mapped provider**: one at 11:00 on each of the next two weekdays, with no Zoom meeting. They go in the `Zoomly Veradigm Clinic` facility, which is looked up by name (id 5 in the seed); if it isn't found, the provider's own facility is used. It is idempotent per (date, 11:00) slot. The summary reports them as `veradigm_appointments_created`, and each one is audited as `demo.veradigm_appointment_created`. The seed does not create Veradigm appointments.

## OpenEMR Patch Module (PHP)

Patch files under `openemr/patches/zoom_appointment_listener` currently wire two events:

- `AppointmentSetEvent` -> `AppointmentListener::onAppointmentSet` for create/update webhook payloads
- `AppointmentDialogCloseEvent` -> `DialogCloseListener::onDialogClose` for delete webhook payloads

Patch files under `openemr/patches/clinical_note_fetcher` provide OpenEMR encounter-page proxies:

- `fetch_zoom_note.php` signs and forwards "Retrieve Zoom Note" requests to Flask
- `complete_zoom_note.php` signs and forwards Zoom note completion requests. It uses session auth only, with no `clinical:notes:write` ACL check: it fires after a successful eSign, which already required write permission.
- `forms.php` contains the encounter-page "Retrieve Zoom Note" button. The button renders only when the encounter is Zoom-linked (`external_id LIKE 'zoom_eid_%'`) and not yet eSign-locked. The page also has the live `notifyZoomNoteComplete()` trigger, which calls `complete_zoom_note.php` (via `window.location.origin`, to avoid a 301) after a SOAP form, Clinical Notes form or the encounter is eSigned and locked.

Patch files under `openemr/patches/epic_cti` provide the OpenEMR-side Epic-ZCC screen-pop shell:

- `cti_panel.php` renders the optional callbar iframe when `ZOOMLY_EPIC_ZCC_CLIENT_URL` is configured and stream URLs are present
- `cti_subscriber_inject.php` calls `/zoomly/epic-zcc/screenpop/bootstrap`, injects account/user-scoped SSE stream URLs for the logged-in OpenEMR user, and sets `$_SESSION['zoomly_is_zcc_agent']` from the result
- `cti_subscriber.js` listens for `navigate` events and opens the patient chart, patient picker, patient finder, or Address Book entry (`target="address_book"`), and shows the "Calling…" modal for `outbound_call` events
- `cti_phone_inject.js` centralizes OpenEMR phone-link click-to-call behavior and suppresses demo seed phone numbers ending in `555-####`

Patch files under `openemr/patches/veradigm` add the Veradigm nav icon (no writeback):

- `veradigm_nav_inject.php` runs in `main.php`'s `<head>`. It calls `/veradigm/nav-bootstrap` via `ZoomBridge.php` and sets `$_SESSION['zoomly_is_provider']`.
- `veradigm_nav_button.php` renders the top-right "V" icon. The icon shows only when the session is provider-mapped **and** the user hasn't turned it off on Demo Preferences: `zhr_show_veradigm`, where no row means show and only `'0'` hides it. The key is written as a literal so the patch still works if the ZHR Prefs module is disabled; a test keeps it in sync with `PreferenceCatalog::SHOW_VERADIGM`. The icon links to `ZOOMLY_BRIDGE_PUBLIC_URL/veradigm/launch` with a signed `u`/`ts`/`sig`. It needs `ZOOMLY_BRIDGE_PUBLIC_URL` and `OPENEMR_FLASK_SECRET` in the OpenEMR container and renders nothing if either is missing.

`openemr/patches/oe-module-zhr-prefs` is a full OpenEMR module (namespace `Zoomly\ZhrPrefs\`), not a file override. It provides per-user UI skins (stock / Epic-style) and the Demo Preferences page:

- The image bakes it in, and the `zoom-module-init` container registers and activates it with a guarded `INSERT` into `modules`, so there is no Modules Manager step. In dev the override bind-mounts the whole module **directory**. A single-file mount binds an inode and breaks on `git checkout`.
- Skins are data, not code: `public/skins/<id>/skin.json` + CSS/JS. Every rule is scoped under `html[data-zhr-skin="<id>"]`, so the stock skin renders exactly like upstream.
- Preferences are stored in OpenEMR's `user_settings`, with `setting_user = 0` as the install default, so the module adds no table. Resolution order: the user's own choice, then the install default, then stock.
- `public/snapshot.php` returns read-only patient snapshot JSON for the Epic Schedule panel and storyboard rail. Its ACL mirrors `demographics.php`, and blocks the caller may not see are omitted, not returned empty.

Current listener behavior highlights:

- Drops all-day events early (`form_allday = 1`)
- Sends `duration_minutes`, `title`, and `room` in `appointment.set`
- Sends compact `appointment.deleted` payload for delete actions
- Signs all webhook payloads with HMAC-SHA256 using `OPENEMR_FLASK_SECRET`

`openemr/patches/RsaSha384Signer.php` overrides `src/Common/Auth/OpenIDConnect/JWT/RsaSha384Signer.php` to fix a multi-client JWT verification bug (S7-08). Upstream's `verify()` reads kid from `$this->headers['kid']`, which is only populated during signing — during verification kid was always null, causing `JsonWebKeySet::getJSONWebKey()` to return the first RSA key in the JWKS regardless of which client's token was being validated. The patch extracts kid from the JWT header bytes in `$payload` (the signed segment Lcobucci passes into `verify()`). Baked into the custom OpenEMR image via `openemr/Dockerfile`.

## OpenEMR Appointment Status (`appt_status`) Mapping

These are the internal integration meanings we are targeting:

| Code | Label          | Intended integration behavior                         |
| ---- | -------------- | ----------------------------------------------------- |
| `^`  | Pending        | Appointment created; meeting should exist/be prepared |
| `@`  | Arrived        | Patient arrived; keep meeting active                  |
| `<`  | In exam room   | Rooming started; alternative host logic most relevant |
| `>`  | Checked out    | Visit complete; closeout/completion workflow          |
| `x`  | Canceled       | Cancel appointment; delete/cleanup Zoom meeting       |
| `%`  | Canceled < 24h | Cancel appointment; delete/cleanup Zoom meeting       |
| `?`  | No show        | Patient did not arrive; no-show cleanup flow          |

Important: OpenEMR option codes are configurable per deployment.  
Verify your actual status codes in your OpenEMR DB:

```sql
SELECT option_id, title, seq
FROM list_options
WHERE list_id = 'apptstat' AND activity = 1
ORDER BY seq;
```

## Migration Notes

Current migration chain:

- `0d3e2936f4b1_initial_schema` (baseline/stamp)
- `5ecd2a942ca3_current_schema_with_string_primary_keys`
- `77ba73f9eedb_add_account_config_table_move_config_`
- `d7de11bd0c97_split_demo_patient_override_enabled_`
- `585c85c5c79c_add_ehr_auth_fields_to_zoom_accounts`
- `18c6821766b3_add_meeting_started_at_to_meeting_`
- `8e1a97239ec2_add_note_writeback_mode_to_account_`
- `a3f4e1c92b04_add_openemr_facility_to_provider_`
- `c1d2e3f4a5b6_add_zoom_user_timezone_to_provider_`
- `b4f7c2a91e83_add_cascade_to_clinical_note_records_fk`
- `db55813136ea_add_epic_zcc_config_columns`
- `c4ce55279557_add_epic_zcc_bearer_token_cache_to_zoom_`
- `fadc607b7921_rename_provider_mappings_to_user_`
- `e1f2a3b4c5d6_drop_epic_zcc_client_id_from_zoom_accounts`
- `f1a2b3c4d5e6_add_integration_to_appointment_type_filters`
- `a1b2c3d4e5f7_add_veradigm_meetings`

The current schema migration uses natural string primary keys for the core integration relationships:

- `zoom_accounts.account_id`
- `meeting_records.zoom_meeting_id`
- foreign keys from provider mappings, appointment filters, meeting records, patients, and clinical notes point at those natural IDs.
  The provider mapping table has since been renamed to `user_mappings`, but older migration names still carry the original wording.

Recent config/auth migrations:

- move per-account scheduling/demo settings from `zoom_accounts` to `account_configs`
- split the old single demo patient override flag into separate email and phone enabled flags
- add EHR Context tenant ID, username, and password hash fields to `zoom_accounts`
- add the unique `zoom_accounts.tenant_id` index and nullable `meeting_records.meeting_started_at`
- add `account_configs.note_writeback_mode` with default `both`
- add provider facility/timezone fields, then rename `provider_mappings` to `user_mappings`
- add Epic-ZCC account config fields, persisted bearer-token cache fields, and drop the retired `zoom_accounts.epic_zcc_client_id` column in favor of the global `EPIC_ZCC_CLIENT_ID` config value plus per-account `epic_kid`
- add `appointment_type_filters.integration` (`server_default='epic'`, so existing rows stay on the Epic pipeline), then the isolated `veradigm_meetings` table for the Veradigm demo

## Test Coverage Pointers

Primary files for this integration slice:

- `server/tests/test_blueprint_audit.py`
- `server/tests/test_blueprint_auth.py`
- `server/tests/test_blueprint_webhooks.py`
- `server/tests/test_blueprint_ehr_context.py`
- `server/tests/test_blueprint_openemr.py`
- `server/tests/test_blueprint_zoom.py`
- `server/tests/test_zoom_webhook_audit.py`
- `server/tests/test_services_appointment_processor.py`
- `server/tests/test_services_appointment_filters.py`
- `server/tests/test_services_audit.py`
- `server/tests/test_services_openemr.py`
- `server/tests/test_services_openemr_note.py`
- `server/tests/test_services_providers.py`
- `server/tests/test_services_keys.py`
- `server/tests/test_services_registration.py`
- `server/tests/test_services_reg_verification.py`
- `server/tests/test_services_zoom.py`
- `server/tests/test_blueprint_config.py`
- `server/tests/test_blueprint_epic_config.py`
- `server/tests/test_blueprint_epic_communication.py`
- `server/tests/test_blueprint_epic_outbound.py`
- `server/tests/test_blueprint_epic_patient.py`
- `server/tests/test_blueprint_epic_practitioner.py`
- `server/tests/test_blueprint_epic_screenpop.py`
- `server/tests/test_blueprint_epic_token.py`
- `server/tests/test_epic_oauth_reuse.py`
- `server/tests/test_blueprint_veradigm.py`
- `server/tests/test_services_encounter.py`
- `server/tests/test_services_hydrate.py`
- `server/tests/test_services_past_encounter.py`
- `server/tests/test_zhr_prefs_module.py`
- `server/tests/test_jwks.py`
- `server/tests/test_jwt_assertion.py`
- `server/tests/test_routes.py`
- `server/tests/test_seed_data_sql.py`
- `server/tests/test_migration_timezone.py`
- `server/tests/test_migration_meeting_records.py`
- `server/tests/test_migration_provider_mappings.py`
- `server/tests/test_migration_demo_patient_overrides.py`
- `server/tests/test_migration_zoom_account_registration_updates.py`
- `server/tests/test_patch_zoom_listener_module.py`
