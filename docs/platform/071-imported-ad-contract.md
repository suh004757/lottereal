# Migration 071 — imported ad publication contract

`pf_admin_publish_imported_ad(p_id uuid, p_facts jsonb, p_expected_updated_at timestamptz) -> uuid`

- Caller: authenticated JWT with `app_metadata.role = admin`; anon, ordinary members, and `service_role` have no grant.
- `p_id`: a `pf_imported_listings` row still in `waiting`.
- `p_expected_updated_at`: exact value last read by the admin UI. A changed waiting row raises SQLSTATE `LR711` (`IMPORT_STALE`).
- `p_facts`: the existing `memberLegalFacts` snake_case object plus `transaction_type` (`매매`, `전세`, or `월세`) and optional `field_provenance` (field names mapped to `register` or `review`). The server strips metadata, validates display fields and returns missing field keys in `DETAIL`. The admin preview compares using the existing building-register lookup; provenance carries no alternate values or unit identifiers.
- Management fee uses the existing 만원 unit. A fixed fee of 10만원 or more without itemization uses `비목별 금액을 확인할 수 없음`.
- `floor <= total_floors` is enforced by the existing validator. Unit keys/text, source IDs, title, original description, and caller-supplied description are rejected.
- Return: newly created listing UUID. An exact retry returns the same UUID even with the original expected timestamp; a changed retry payload raises `LR071`.
- Publication creates tier/stage `ad_unconfirmed`, not owner confirmation. Title and description are generated only from validated facts. Images are empty and optional.
- Audit is private and immutable in `pf_imported_ad_publications`: exact reason `외부 광고를 옮김, 집주인 재확인 전`, actual admin actor UUID, and publication timestamp.
- Public `imported_field_provenance` contains only field names, bounded source labels, observed date, and (when real owner-check evidence exists) confirmation date. It never contains alternate ad values, unit, or staff identity.
- A real insert into the existing `pf_owner_confirmations` promotes the stage to `owner_confirmed`; no owner evidence is synthesized. Setting `property_listings.closed_at` withdraws public visibility and marks the retained publication `withdrawn`.
- Rollback drops only the issuance RPC. Published rows, audit/provenance, stage constraint, public semantics, and lifecycle triggers are retained; reapply restores issuance without replacing retained records.
- The existing imported-list admin RPC marks active unconfirmed ads due exactly 168 hours after publication; it does not schedule or send anything.

Locking: the RPC takes a row lock on the imported row before checking waiting/stale state. Inserts and status/link updates occur in the same transaction. The tier constraint change takes a brief `ACCESS EXCLUSIVE` table lock; deployment uses a 2-second lock timeout.
