# GSL Conference Room audio — Phase 2 spec only (Dec 20, 2026)

Not built in preview. Build only after text post/read connectivity proof.

- Voice notes per thread: record in browser, private Supabase bucket,
  member-only signed playback, max duration and file size caps.
- Speech-to-text transcript stored on the message; transcript is the
  searchable/auditable record. Audio never replaces structured fields.
- Read-aloud (TTS) for long handoffs, per-message play control.
- Dictation for Carlos compose box.
- Approvals still require Carlos recorded Approve/Decline/Defer tap.
  A voice saying yes is not authorization.
- Secret/client-data scan runs on transcript before save; reject on hit.
- Retention, delete/hide by Carlos only, audit log on upload/play/export.
- Accessibility: captions/transcript always visible, playback speed control.
