# URL-decode `doc_id` query param in `GET /api/rag` and `DELETE /api/rag`

**Status:** COMPLETE
**Priority:** HIGH

## Objective
Fix `GET /api/rag?doc_id=content%3Acontent%2Fwiki%2Fgetting-started.json` returning `501 Not Implemented` when clicking an auto-indexed `content/` document in the **Knowledge** tab.

## Root Cause
Route `36` (`GET /api/rag`) and route `37` (`DELETE /api/rag`) in `src/commune_http.jbo` manually rejected query values containing `%` (byte `37`) or `+` (byte `43`) instead of decoding them with `.cnative .read_query_param`.

## Fix
Use `.cnative .read_query_param` on both route `36` (`GET /api/rag?doc_id=...`) and route `37` (`DELETE /api/rag?doc_id=...`).

## Verification
Verify live on an isolated instance with `doc_id=content%3Acontent%2Fwiki%2Fgetting-started.json` returning `200 OK` on `GET` and `200 OK` on `DELETE`.
