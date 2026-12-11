# Authentication and Authorization

The primer's [security](#security) section lists four basics — encrypt in transit and at rest, sanitize inputs, use parameterized queries, apply least privilege — and notes that it "could use some updates". Almost every design question involves users, so this lesson covers identity: how users prove who they are, how sessions and tokens work, OAuth 2.0 and OpenID Connect, service-to-service authentication, and authorization models.

## Authentication vs authorization

* **Authentication (authn)**: *who are you?* — passwords, passkeys, one-time codes, single sign-on.
* **Authorization (authz)**: *what are you allowed to do?* — roles, permissions, ownership checks.

## Storing passwords

* Never store passwords in plain text or with a fast hash such as SHA-256 alone. Use a **slow, salted password hashing function**: **Argon2id** (preferred), **scrypt** or **bcrypt**. The salt defeats precomputed tables; the deliberate slowness makes brute-forcing a stolen database expensive.
* Offer **multi-factor authentication** and support passkeys (WebAuthn) where possible.
* [Rate-limit](supp:rate-limiting) login and password-reset endpoints and lock out or slow down repeated failures.
* Do not reveal whether an email exists in error messages ("invalid email or password").

## Sessions

After login, the server creates a **session** and gives the browser a random session id in a cookie.

* The session data lives server-side. With [horizontal scaling](#horizontal-scaling), servers must stay stateless, so sessions go in a shared store such as Redis — exactly what the primer recommends.
* Cookie flags: `HttpOnly` (JavaScript cannot read it, limiting XSS damage), `Secure` (HTTPS only), `SameSite=Lax` or `Strict` (limits cross-site request forgery).
* Issue a **new** session id at login (so an id planted before login — session fixation — becomes useless).
* Logout and revocation are easy: delete the session.

## Tokens and JWTs

A **JSON Web Token** (RFC 7519) is a signed set of claims: `header.payload.signature`, each part base64url-encoded.

```text
{"alg": "RS256", "typ": "JWT"}
{"sub": "user-123", "scope": "pastes:write", "exp": 1765450800}
signature over the first two parts
```

* With an asymmetric algorithm such as RS256 or ES256, any service holding the issuer's **public** key can **verify** the token without a database lookup — useful across many services. (With HS256 every verifier needs the shared secret, which could also be used to forge tokens.)
* The payload is **signed, not encrypted**: anyone can read it. Never put secrets in it.
* **Revocation is hard**: a stolen token is valid until it expires. Use short lifetimes (minutes) plus **refresh tokens** that can be revoked server-side.
* Validate carefully: pin the expected algorithm (reject `alg: none`), check `exp`, `iss` and `aud`.

| | Server-side sessions | Self-contained tokens (JWT) |
|---|---|---|
| Lookup per request | Session store | None (signature check) |
| Revocation | Immediate | Wait for expiry or keep a deny-list |
| Size | Small cookie | Larger header |
| Best for | Web apps on one domain | APIs, mobile apps, many services |

## OAuth 2.0 and OpenID Connect

**OAuth 2.0** (RFC 6749) is for **delegated authorization**: letting an application access a user's data at another service without seeing the user's password ("allow this app to read your calendar").

Roles: the **resource owner** (user), the **client** (the app), the **authorization server** (issues tokens) and the **resource server** (the API).

**Authorization Code flow with PKCE** — the recommended flow for web, mobile and single-page apps:

```text
1. App → browser → authorization server: "log in and grant scope X" (+ PKCE code challenge)
2. User authenticates and consents
3. Authorization server → app (via redirect): one-time authorization code
4. App → authorization server: code + PKCE code verifier (+ client secret, if the app is a confidential client) → access token (+ refresh token)
5. App → resource server: API calls with "Authorization: Bearer <access token>"
```

PKCE (RFC 7636) stops an intercepted authorization code from being redeemed by an attacker: only the app that created the code challenge knows the matching verifier. The OAuth 2.0 Security Best Current Practice (RFC 9700, 2025) requires PKCE for public clients (mobile apps and single-page apps, which cannot keep a secret) and recommends it for all others; it says the older *implicit* flow should not be used and the *password* grant must not be used.

* **Client credentials flow**: a service authenticates as itself (no user) — machine-to-machine calls.
* **OpenID Connect** adds **authentication** on top of OAuth 2.0: an **ID token** (a JWT) tells the app who the user is. "Sign in with Google" uses OIDC. SAML is an older XML-based single-sign-on standard common in enterprises.

## Service-to-service authentication

* **Mutual TLS (mTLS)**: both sides present certificates, so each service knows exactly which service is calling. Service meshes automate certificate issuance and rotation ([containers and orchestration](supp:containers-and-orchestration)).
* **Signed tokens** with short lifetimes (client credentials flow).
* **API keys** identify a calling application and are useful for quotas, but they are long-lived shared secrets — not strong user authentication.

## Authorization models

* **RBAC** (role-based): users get roles (`admin`, `editor`, `viewer`); roles get permissions.
* **ABAC** (attribute-based): rules over attributes of the user, resource and context ("managers may approve expenses under $5,000 in their own department").
* **ACLs / ownership / relationship-based**: per-resource lists or relationships ("the owner and people the document is shared with").

**Broken object level authorization** is ranked first in the OWASP API Security Top 10 (both the 2019 and 2023 editions): the API checks that you are logged in, but not that the object you requested (`GET /invoices/1043`) belongs to you. Check ownership on **every** request on the server; never trust ids, roles or prices sent by the client. Sequential ids make this easy to exploit (see [Unique ID generation](supp:unique-id-generation)).

## Protecting data

* **TLS everywhere**, including internal traffic.
* **Encryption at rest** for databases, backups and [object storage](supp:blob-and-object-storage); keys held in a key management service (KMS) and rotated.
* **Secrets management**: credentials in a secrets manager or vault, never in source code or images.
* **Least privilege** for people, services and database accounts (the primer's principle).
* **Audit logs** for sensitive actions.

## Source(s) and further reading

* [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
* [OWASP API Security Top 10](https://owasp.org/API-Security/)
* [RFC 6749: The OAuth 2.0 Authorization Framework](https://www.rfc-editor.org/rfc/rfc6749), [RFC 7636: PKCE](https://www.rfc-editor.org/rfc/rfc7636) and [RFC 9700: Best Current Practice for OAuth 2.0 Security](https://www.rfc-editor.org/rfc/rfc9700)
* [RFC 7519: JSON Web Token](https://www.rfc-editor.org/rfc/rfc7519)
* [How OpenID Connect works](https://openid.net/developers/how-connect-works/)
* [API security checklist](https://github.com/shieldfy/API-Security-Checklist) — linked from the primer
