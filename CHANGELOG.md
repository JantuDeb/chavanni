# Changelog

Notable, user-readable changes for each Chavanni release, newest first. Each version's section is also used as the GitHub Release notes.

## [0.3.1] - 2026-12-21

### Fixed
- Signed-in API requests no longer return `401` when the browser has an unrelated `localhost` cookie containing JSON, such as Google's `g_state` cookie.
