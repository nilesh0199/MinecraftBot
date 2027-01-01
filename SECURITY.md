# Security Policy

## Supported Versions
Only the latest commit on the `main` branch receives security fixes and updates.

## Reporting a Vulnerability
Please **do not** report security vulnerabilities through public GitHub issues.

Instead:
1. Use GitHub's **Private Vulnerability Reporting** feature on the repository's **Security** tab (`Security → Report a vulnerability`), if enabled.
2. Otherwise, open a minimal issue asking to coordinate a private report **without** posting exploit details, credentials, API keys, or affected server addresses.

We will acknowledge reports as quickly as possible and work with you on a fix before public disclosure.

## Built-in Protections
CraftBot includes SSRF filtering (blocking loopback, RFC1918 private subnets, cloud metadata IPs, and sensitive service ports by default), chat sanitization, inventory slot validation, rate limiting, a configurable memory watchdog, loopback-only widget control endpoints (`POST /api/widget/start` and `POST /api/widget/stop` verify `req.socket.remoteAddress`, returning `403` to LAN callers), and Android `network_security_config.xml` restricting cleartext HTTP strictly to `127.0.0.1` and `localhost`. See `server/src/security/validator.ts` and `server/tests/security-audit.ts` for details.
