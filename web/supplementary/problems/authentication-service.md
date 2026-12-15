# Design an Authentication and Single Sign-On Service

*A company runs a dozen web and mobile apps and wants one identity provider (IdP) for all of them. Users sign up once, log in once, and are signed in everywhere (single sign-on, SSO). Apps receive tokens their APIs can verify without calling home. Accounts must survive leaked password lists and stolen tokens, and the service must stay up, because when login is down, every product is down. The [authentication and authorization](supp:authentication-and-authorization) lesson explains the building blocks (password hashing, sessions, JWTs, OAuth 2.0 and OpenID Connect). This problem applies them to design the IdP itself.*

## Step 1: Outline use cases and constraints

> Gather requirements and scope the problem.
> Ask questions to clarify use cases and constraints.
> Discuss assumptions.

### Use cases

#### We'll scope the problem to handle only the following use cases

* **User** signs up with email and password, verifies the email, and logs in
* **User** logs in once and is signed in to every first-party app (SSO through the OIDC authorization code flow with PKCE)
* **App** gets short-lived access tokens and renews them with refresh tokens that **rotate**, with reuse detection
* **API** (resource server) verifies access tokens locally with keys published at a JWKS endpoint, and keys rotate without downtime
* **User** enrols TOTP multi-factor authentication (MFA) and recovers a lost account. **User or admin** logs out or revokes sessions on all devices
* **Service** resists brute-force and credential-stuffing attacks, and stays available across regions

#### Out of scope

* Authorization policy (who may do what): roles and permissions stay in each app
* Enterprise federation with SAML, and "sign in with another provider" (follow-ups)
* Identity proofing (checking passports) and customer support tooling

### Constraints and assumptions

#### State assumptions

* **100 million** registered users and **20 million** daily active users (DAU), on about 2 devices each
* SSO sessions last days, so a DAU types a password **0.5 times per day** on average, and signs in to **3 apps per day** through SSO redirects
* Access tokens live **10 minutes**. A DAU is active about 2 hours a day: **12 refreshes per day**
* Login (including SSO sign-ins) peaks at **5×** the average; refresh peaks at **3×**
* About **170,000 signups per day** (~2 per second)
* Argon2id with OWASP's minimum parameters costs about **50 ms of one CPU core** per hash (an assumption to measure)
* Credential-stuffing attacks send up to **10,000 login attempts per second** from rotating IP addresses
* Targets: login p99 under 500 ms (excluding MFA typing time), 99.99% availability

#### Calculate usage

**Clarify with your interviewer if you should run back-of-the-envelope usage calculations.**

* Password logins: 20 million × 0.5 = 10 million per day ≈ **116 per second**, ~580 at peak
* Hashing cost at peak: 580/s × 0.05 core-seconds = **29 cores** busy. Memory: ~29 concurrent hashes × 19 MiB ≈ **550 MiB**
* Hashing cost under attack, if every attempt were hashed: 10,000 × 0.05 = **500 cores**. Cheap filters must therefore reject most attack traffic *before* the hash
* SSO redirects: 20 million × 3 = 60 million per day ≈ **700 per second**, and the same number of code-for-token exchanges
* Refreshes: 20 million × 12 = 240 million per day ≈ **2,800 per second**, ~8,300 at peak. Each is one conditional database write
* Token signatures: each refresh signs an access token, each code exchange an access token and an ID token → 2,800 + 2 × 700 ≈ **4,200 per second**. At peak: 8,300 + 2 × 3,500 ≈ **15,000 per second**
* Token checks at APIs: 500 API calls per DAU per day = 10 billion per day ≈ **116,000 per second**, **none of which reach the IdP**
* Storage
    * Users: 100 million × ~1 KB = **100 GB**
    * Refresh-token families: ~60 million live (devices active within the 30-day refresh lifetime) × 300 B = **18 GB**
    * SSO sessions: ~40 million × 500 B = **20 GB** in memory
    * Security audit events: ~30 million per day × 500 B = **15 GB per day** ≈ 5.5 TB per year
* Bandwidth: ~8,300 refreshes/s × 2 KB ≈ 17 MB/s, small

Ordinary traffic is modest. The numbers that shape the design are the **attack hashing cost** and the **refresh write rate**.

## Step 2: Create a high level design

> Outline a high level design with all important components.

```diagram
{
  "title": "Authentication and SSO service: high-level design",
  "nodes": [
    { "id": "client", "type": "client", "label": "Browser / Mobile App", "x": 0, "y": 3 },
    { "id": "lb", "type": "lb", "label": "Load Balancer", "x": 1, "y": 3 },
    { "id": "idp", "type": "service", "label": "Login & OAuth API", "x": 3, "y": 3 },
    { "id": "risk", "type": "service", "label": "Risk & Rate Limits", "x": 3, "y": 5 },
    { "id": "mail", "type": "external", "label": "Email / SMS", "x": 3, "y": 7 },
    { "id": "users", "type": "sql", "label": "User DB", "x": 5, "y": 1 },
    { "id": "sessions", "type": "cache", "label": "SSO Session Store", "x": 5, "y": 3 },
    { "id": "tokens", "type": "service", "label": "Token Service", "x": 5, "y": 5 },
    { "id": "rt", "type": "sql", "label": "Refresh Token Store", "x": 7, "y": 5 },
    { "id": "kms", "type": "external", "label": "KMS / HSM", "x": 7, "y": 7 },
    { "id": "cdn", "type": "cdn", "label": "CDN: JWKS + discovery", "x": 7, "y": 1 },
    { "id": "api", "type": "service", "label": "Resource APIs", "x": 9, "y": 3 }
  ],
  "edges": [
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "idp", "label": "authorize, token" },
    { "from": "idp", "to": "risk" },
    { "from": "idp", "to": "mail", "label": "verify, reset" },
    { "from": "idp", "to": "users" },
    { "from": "idp", "to": "sessions", "label": "SSO cookie" },
    { "from": "idp", "to": "tokens" },
    { "from": "tokens", "to": "rt", "label": "rotate" },
    { "from": "tokens", "to": "kms", "label": "sign" },
    { "from": "cdn", "to": "idp", "label": "origin pull" },
    { "from": "client", "to": "api", "label": "Bearer token" },
    { "from": "api", "to": "cdn", "label": "fetch JWKS" }
  ]
}
```

* The **Login & OAuth API** serves the login pages and the OIDC endpoints (`/authorize`, `/token`, `/revoke`, discovery and `/jwks.json`).
* The **SSO Session Store** holds the IdP's own login sessions. The second app's redirect finds that session, so the user does not type the password again. The **User DB** holds accounts, password hashes and MFA enrolments.
* The **Token Service** signs tokens with keys held in a **KMS or HSM**, and rotates refresh tokens in the **Refresh Token Store**.
* **Resource APIs** verify access tokens with public keys from the JWKS endpoint, cached at the CDN. Ordinary API calls never touch the IdP.
* **Risk & Rate Limits** decides, before any password hash, whether an attempt is allowed, challenged or blocked.

## Step 3: Design core components

> Dive into details for each core component.

### Use case: User signs up and logs in

```sql
CREATE TABLE users (
  id                  UUID PRIMARY KEY,
  email_normalized    VARCHAR(320) NOT NULL UNIQUE,
  email_verified_at   TIMESTAMPTZ,
  password_hash       VARCHAR(200),          -- PHC string: $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
  mfa_totp_secret_enc BYTEA,                 -- encrypted with a KMS-held key; NULL if not enrolled
  mfa_last_step       BIGINT NOT NULL DEFAULT 0,
  status              VARCHAR(12) NOT NULL,  -- ACTIVE, LOCKED, DISABLED
  credentials_epoch   INT NOT NULL DEFAULT 0, -- bumped on password reset / "log out everywhere"
  created_at          TIMESTAMPTZ NOT NULL
);
CREATE TABLE one_time_tokens (               -- email verification and password reset
  token_hash CHAR(64) PRIMARY KEY,           -- SHA-256 of a 256-bit random value; the raw value is only in the email
  user_id    UUID NOT NULL,
  purpose    VARCHAR(16) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);
```

* **Hashing.** Use Argon2id with at least the OWASP Password Storage Cheat Sheet's minimum (19 MiB of memory, 2 iterations, parallelism 1), or scrypt (N = 2^17, r = 8, p = 1) where Argon2id is unavailable. Store the self-describing PHC string. When parameters are raised, re-hash at the user's next successful login, the only moment the plain password is available.
* **A separate hashing pool.** Hashing is deliberately expensive, so it runs on its own autoscaled pool with a bounded queue ([bulkheads](supp:resilience-patterns#bulkheads)). A login flood then cannot starve `/token` refreshes.
* **Signup** always answers "check your email", so the form cannot be used to enumerate accounts. The verification link carries a one-time token. Only its hash is stored, and it expires after 24 hours.
* **Login** creates an SSO session (`sid → user_id, auth_time, amr, credentials_epoch, expiry`) and sets a host-only `HttpOnly`, `Secure`, `SameSite=Lax` cookie that apps never see.

**Sessions or tokens?** Both, each where it fits ([comparison](supp:authentication-and-authorization#tokens-and-jwts)). The IdP and first-party web backends use **server-side sessions**, which are easy to revoke. APIs and mobile apps get **signed access tokens**, so they need not call the IdP per request. Refresh tokens are opaque and stored server-side, so they can be revoked.

### Use case: User signs in to an app with SSO (authorization code + PKCE)

The app (an OIDC *relying party*) redirects the browser to the IdP. The PKCE values below are the worked example from RFC 7636, Appendix B:

```
GET /authorize?response_type=code&client_id=notes-web
    &redirect_uri=https%3A%2F%2Fnotes.example.com%2Fcallback
    &scope=openid%20profile%20notes.read&state=af0ifjsldkj&nonce=n-0S6_WzA2Mj
    &code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256
→ 302 https://notes.example.com/callback?code=SplxlOBeZQQYbYS6WxSbIA&state=af0ifjsldkj

POST /token
grant_type=authorization_code&code=SplxlOBeZQQYbYS6WxSbIA&client_id=notes-web
&redirect_uri=https%3A%2F%2Fnotes.example.com%2Fcallback
&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk
→ { "access_token": "eyJ…", "id_token": "eyJ…", "refresh_token": "Zm9v.1.…",
    "token_type": "Bearer", "expires_in": 600 }
```

What the IdP does at each step:

1. **`/authorize`.** Require an **exact match** of `redirect_uri` against the client's registered list. Prefix or wildcard matching enables code theft. If the SSO cookie maps to a valid session that meets the app's requirements (`max_age`, MFA), skip the login page.
2. **Issue the code.** Store `code_hash → {client_id, user_id, sid, redirect_uri, code_challenge, nonce, scope}` with a 60-second TTL. RFC 6749 recommends a maximum of 10 minutes. Ours is shorter because the exchange is immediate.
3. **`/token`.** Read and delete the code atomically (`GETDEL`), so it is redeemed **once**. Check the client, the redirect URI, and `BASE64URL(SHA256(code_verifier)) == code_challenge` (RFC 7636). An attacker who intercepted the code lacks the verifier. If a code is presented twice, RFC 6749 says to deny the request and, where possible, revoke tokens already issued from it, so redeemed code hashes are remembered, with the refresh family they created, for their TTL.
4. **Mint tokens.** The ID token carries OIDC Core's required `iss`, `sub`, `aud`, `exp` and `iat`, plus the `nonce`, `auth_time` and `amr`. The access token is a JWT with `aud`, `scope`, `client_id`, `sid` and a 10-minute `exp`. The refresh token starts a new **family**.

The second app repeats step 1, finds the session, and gets a code without any user interaction. That is all SSO is.

### Use case: App refreshes tokens; rotation with reuse detection

A 30-day refresh token is worth stealing. With **rotation**, every refresh returns a new refresh token and invalidates the old one, and the server tracks the tokens of one login as a *family*. If an old token is presented again, the client or an attacker has a copy. The server cannot tell which, so it revokes the whole family. RFC 9700 (OAuth 2.0 Security Best Current Practice) requires public clients' refresh tokens to be either sender-constrained or rotated (§2.2.2, §4.14.2).

Remembering every token ever issued would cost 240 million rows a day. Instead, the token carries its family id and a **generation number**, and the server keeps one row per family: `refresh_families(family_id, user_id, client_id, sid, gen, current_hash, credentials_epoch, expires_at, revoked_at)`. Rotation is one conditional update, `UPDATE … SET gen = gen + 1, current_hash = :new WHERE family_id = :f AND gen = :g AND current_hash = :h AND revoked_at IS NULL`. A presented generation lower than the stored one is a reuse. An old generation should still be authenticated before revoking. The MAC-derived format allows this, or keep the previous hash (which authenticates only the generation just before the current one). Otherwise anyone who learns a `family_id`, from a log line for example, could log its owner out.

The code below uses the MAC-derived format, which Step 4 also relies on: a token's secret is an HMAC of `(family_id, generation)` under a server key, so the server can check any generation, current or old, without storing it.

```python
import hashlib
import hmac
import secrets


class RefreshTokens:
    """Refresh-token rotation with reuse detection, one record per token family."""

    def __init__(self):
        self.key = secrets.token_bytes(32)   # server MAC key (KMS-held in production)
        self.families = {}   # family id -> {"gen", "revoked"}

    def _token(self, family_id, gen):
        """MAC-derived format: the secret is HMAC(key, family id + generation)."""
        mac = hmac.new(self.key, f"{family_id}.{gen}".encode(), hashlib.sha256).hexdigest()
        return f"{family_id}.{gen}.{mac}"

    def issue(self):
        """Start a family at login. Its id is random, but it is not a secret."""
        family_id = secrets.token_urlsafe(16)
        self.families[family_id] = {"gen": 1, "revoked": False}
        return self._token(family_id, 1)

    def rotate(self, token):
        family_id, gen, _ = token.split(".", 2)
        fam = self.families.get(family_id)
        if fam is None or fam["revoked"] or not gen.isdigit():
            raise PermissionError("invalid_grant")
        if not hmac.compare_digest(token, self._token(family_id, int(gen))):
            raise PermissionError("invalid_grant")            # forged: must not revoke anything
        if int(gen) < fam["gen"]:                             # authentic but already rotated
            fam["revoked"] = True                             # revoke the whole family
            raise PermissionError("refresh token reuse detected")
        if int(gen) != fam["gen"]:
            raise PermissionError("invalid_grant")
        fam["gen"] += 1                                       # in SQL: UPDATE ... WHERE gen = :gen
        return self._token(family_id, fam["gen"])


if __name__ == "__main__":
    store = RefreshTokens()
    t1 = store.issue()
    t2 = store.rotate(t1)                                     # legitimate client
    t3 = store.rotate(t2)
    family_id = t1.split(".")[0]
    try:
        store.rotate(f"{family_id}.1.{'0' * 64}")            # forged old generation
        raise AssertionError("forged token accepted")
    except PermissionError as e:
        assert "reuse" not in str(e)                          # rejected without revoking
    t3 = store.rotate(t3)                                     # the family still works
    try:
        store.rotate(t1)                                      # attacker replays a stolen old token
        raise AssertionError("reuse not detected")
    except PermissionError as e:
        assert "reuse" in str(e)
    try:
        store.rotate(t3)                                      # the family is gone for everyone
        raise AssertionError("revoked family still works")
    except PermissionError:
        pass
    print("all refresh-rotation checks passed")
```

**The lost-response problem.** If the server rotates but the response is lost, the client retries with the old token, and reuse detection logs a legitimate user out. A common mitigation is a grace period of a few seconds, during which the previous generation returns the *same* successor instead of revoking. It slightly weakens detection, a trade-off worth naming. This needs either the successor kept encrypted for the grace window, or the MAC-derived token format used above, where the successor can be recomputed. RFC 9700 defines no grace period: its rule is that the server revokes the active refresh token when an invalidated one is presented (§4.14.2), so a grace period is a deliberate departure from it.

### Use case: Logout and revocation

* **Logout** deletes the SSO session and revokes every refresh family with that `sid`. Apps learn of it through OIDC front- or back-channel logout.
* **"Log out everywhere", password reset, account disabled.** Bump `users.credentials_epoch`. Sessions and families record the epoch they were created under, and a mismatch counts as revoked at next use.
* **Access tokens already issued** stay valid until they expire, the price of local verification, bounded by the 10-minute lifetime. For high-risk actions, APIs can call a token-introspection endpoint or consult a small **deny-list** of revoked `sid` values, pushed by the IdP over pub/sub and expiring with the tokens it covers.

### Use case: Signing-key rotation with JWKS

Tokens are signed with ES256 keys that never leave the KMS or HSM. Each key has a `kid`, written in the token header. `/jwks.json` publishes the public keys with a `Cache-Control` lifetime of about an hour, and a verifier that sees an unfamiliar `kid` fetches the JWKS again (OIDC Core §10.1.1).

1. **Pre-publish.** Add the new key K2 to the JWKS before using it. The lead time must cover the CDN's TTL plus the verifiers' own cache lifetime, because a verifier may have fetched a copy that had already sat at the CDN for a full TTL.
2. **Switch.** Sign new tokens with K2. Tokens signed with K1 still verify.
3. **Retire.** Remove K1 after the longest-lived token it signed has expired, plus a margin.

On a schedule (say every 90 days) this is invisible. After a **key compromise**, remove the key, purge the CDN, and push a key-revocation signal (or a short max-age for emergencies) so verifiers drop it from their caches. Until they do, forged tokens with that `kid` still verify, so the cache lifetime is your exposure window. Legitimate access tokens signed with the key then fail verification and clients simply refresh, while opaque refresh tokens are unaffected. Verifiers must rate-limit "unknown `kid`" re-fetches, or forged tokens become a way to hammer the JWKS endpoint.

### Use case: MFA with TOTP, and account recovery

**Enrolment.** Generate a 160-bit secret, show it as an `otpauth://` QR code, and enable MFA only after the user types one valid code. The secret must be readable for verification, so it is encrypted under a KMS key, not hashed. Issue ten single-use **recovery codes**, stored hashed.

**Verification** follows RFC 6238: 30-second steps, one step of tolerance either side for clock drift, and no code accepted twice (§5.2), so we store the last accepted step per user, with `UPDATE users SET mfa_last_step = :s WHERE id = :id AND mfa_last_step < :s`; 0 rows means a replay:

```python
import hashlib
import hmac
import secrets
import struct


def totp(secret: bytes, unix_time: int, digits=6, step=30, digest=hashlib.sha1) -> str:
    """RFC 6238 TOTP: HOTP (RFC 4226) over the number of 30-second steps since T0 = 0."""
    counter = unix_time // step
    mac = hmac.new(secret, struct.pack(">Q", counter), digest).digest()
    offset = mac[-1] & 0x0F                                   # dynamic truncation
    code = struct.unpack(">I", mac[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(code % 10 ** digits).zfill(digits)


def verify_totp(secret, code, unix_time, last_used_step, window=1):
    """Accept the current step +-window; refuse any step at or before the last one used."""
    now = unix_time // 30
    for step in range(now - window, now + window + 1):
        if step > last_used_step and hmac.compare_digest(totp(secret, step * 30), code):
            return step                                       # caller: conditional UPDATE above
    return None


if __name__ == "__main__":
    # RFC 6238 Appendix B test vectors (SHA-1, 8 digits).
    seed = b"12345678901234567890"
    for t, expected in [(59, "94287082"), (1111111109, "07081804"),
                        (1234567890, "89005924"), (2000000000, "69279037")]:
        assert totp(seed, t, digits=8) == expected

    secret = secrets.token_bytes(20)                          # 160-bit secret
    now = 1_765_000_000
    code = totp(secret, now)
    used = verify_totp(secret, code, now + 25, last_used_step=0)   # clock skew within the window
    assert used == now // 30
    assert verify_totp(secret, code, now + 25, last_used_step=used) is None   # replay refused
    assert verify_totp(secret, totp(secret, now - 300), now, last_used_step=0) is None
    print("all TOTP checks passed")
```

With ±1 step, 3 of the 10^6 possible codes are valid at any moment. A rate limit alone is not enough: at 5 failures per 15 minutes, an attacker who has the password gets 480 guesses a day, a 480 × 3 / 10^6 ≈ 0.14% daily chance that adds up over months. So also **throttle the second factor** with growing delays (for example, 5 failures then 15 minutes, doubling), accept recovery codes meanwhile, alert the user and force a password change, since the password has evidently leaked.

**Account recovery** is the weakest link, so treat it as a login:

* The reset link carries a 256-bit single-use token, stored hashed, that expires in about 30 minutes. The page answers the same way whether or not the email exists.
* A reset must **not bypass MFA**. Require a TOTP or recovery code. A user with MFA enrolled but who has lost both the authenticator and the recovery codes goes through a slower support process with a waiting period and a notice to the old address.
* After a reset, bump `credentials_epoch` (revoking all sessions and families) and notify the user.

### Use case: Brute force and credential stuffing

Attackers replay username and password pairs leaked from other sites, a few attempts per account, from thousands of IP addresses. Per-IP limits alone miss that, and hard per-account lockouts let anyone lock out a victim. Layer cheap defences **in front of** the expensive hash ([rate limiting](supp:rate-limiting#distributed-rate-limiting)):

| Layer | Mechanism | Cost per attempt |
|---|---|---|
| Edge | Per-IP and per-network token buckets; known-bad IP and bot signals | Microseconds |
| Risk score | New device, impossible travel, unusual client fingerprint → require a CAPTCHA or MFA step | ~1 ms |
| Per account | Exponential delay after failures (1 s, 2 s, 4 s …), counted per account, with a "known device" cookie exempt so the real user is not locked out | ~1 ms |
| Password check | Argon2id, only for attempts that passed the layers above | ~50 ms |
| Afterwards | Breached-password screening at signup and password change; alert users about new-device logins | Async |

This layering follows OWASP's credential stuffing guidance, which names MFA as by far the best single defence. "No such user" and "wrong password" get the same message, and unknown users still get a dummy hash, so timing does not reveal which accounts exist.

## Step 4: Scale the design

> Identify and address bottlenecks, given the constraints.

```diagram
{
  "title": "Authentication and SSO service: scaled, multi-region",
  "nodes": [
    { "id": "client", "type": "client", "label": "Browser / Mobile App", "x": 0, "y": 3 },
    { "id": "dns", "type": "dns", "label": "GeoDNS / Anycast", "x": 1, "y": 1 },
    { "id": "cdn", "type": "cdn", "label": "CDN: JWKS, login UI", "x": 1, "y": 6 },
    { "id": "lb", "type": "lb", "label": "Region A LB", "x": 2, "y": 3 },
    { "id": "edge", "type": "service", "label": "Edge Rate Limiter", "x": 3, "y": 3 },
    { "id": "idp", "type": "service", "label": "IdP Pods (Region A)", "x": 4, "y": 3 },
    { "id": "hash", "type": "worker", "label": "Hashing Pool", "x": 4, "y": 5 },
    { "id": "usersp", "type": "sql", "label": "User DB Primary", "x": 6, "y": 1 },
    { "id": "usersr", "type": "sql", "label": "User DB Replicas", "x": 8, "y": 1 },
    { "id": "sess", "type": "cache", "label": "Sessions (regional)", "x": 6, "y": 3 },
    { "id": "rt", "type": "sql", "label": "Refresh Store (home)", "x": 6, "y": 5 },
    { "id": "regb", "type": "service", "label": "Region B (mirror)", "x": 8, "y": 4 },
    { "id": "kms", "type": "external", "label": "KMS (signing keys)", "x": 6, "y": 7 },
    { "id": "mon", "type": "monitor", "label": "Auth Anomaly Alerts", "x": 9, "y": 6 }
  ],
  "edges": [
    { "from": "client", "to": "dns" },
    { "from": "client", "to": "cdn" },
    { "from": "client", "to": "lb" },
    { "from": "lb", "to": "edge" },
    { "from": "edge", "to": "idp" },
    { "from": "idp", "to": "hash", "label": "Argon2id" },
    { "from": "idp", "to": "usersp", "label": "rare writes" },
    { "from": "usersp", "to": "usersr", "label": "replication" },
    { "from": "idp", "to": "sess" },
    { "from": "idp", "to": "rt", "label": "rotate (CAS)" },
    { "from": "rt", "to": "regb", "label": "replicate" },
    { "from": "sess", "to": "regb", "label": "async copy" },
    { "from": "idp", "to": "kms", "label": "sign" },
    { "from": "idp", "to": "mon", "label": "security events" }
  ]
}
```

**Important: Do not simply jump right into the final design from the initial design!**

**Take the IdP off the request path.** The biggest availability decision is already made: the 116,000 token checks per second happen inside the APIs, against cached keys, and JWKS and discovery documents are served from the CDN. If the IdP is down for five minutes, signed-in users keep working. Only new logins and refreshes fail.

**Hashing capacity.** About 30 cores handle normal peaks. The edge limiter and risk layer must stop attack traffic from becoming 500 cores of Argon2id. Autoscale the hashing pool on queue depth, cap its queue, and shed with `429` and `Retry-After` ([load shedding](supp:resilience-patterns#load-shedding-and-graceful-degradation)). Never lower the hash parameters as a "fix".

**Refresh writes.** 8,300 conditional updates per second at peak is too many for one comfortable primary. Partition `refresh_families` by `family_id`. Each rotation touches one row, so there are no cross-partition transactions ([partitioning](supp:topics/partitioning-in-depth)). Expired families are deleted by TTL.

**Signing throughput.** ~15,000 signatures/s at peak exceeds typical cloud-KMS asymmetric quotas ([AWS KMS's default](https://docs.aws.amazon.com/kms/latest/developerguide/requests-per-second.html) for ECC operations, Sign included, is 1,000 requests/s). Either size a dedicated HSM cluster, or generate each signing key at rotation, keep it wrapped by a KMS key, and unwrap it into IdP memory. The second option gives up "the key never leaves the KMS" for throughput, which makes the compromise procedure above more important.

**Sessions and codes.** The session store is a replicated in-memory cluster ([distributed caching](supp:topics/distributed-caching)). Codes live 60 seconds, so losing a node costs at most a retried login. Losing sessions forces re-login, annoying but safe.

**Multiple regions.**

* **User records** are rarely written (signups at ~2 per second, password and MFA changes). They have one primary region, which enforces email uniqueness, and replicas everywhere, so password checks read locally. If the primary region fails, logins continue while signups and password changes pause until failover ([multi-region](supp:multi-region-and-disaster-recovery#active-passive-vs-active-active-across-regions)).
* **Refresh families** are written constantly, so each is **homed** in the region of its login (encoded in the family id), routed there, and replicated asynchronously to a partner region. After a failover, a few families may be one rotation behind ([RPO](supp:multi-region-and-disaster-recovery#rto-and-rpo)), so the client's newer token looks unknown. The MAC-derived format used in the rotation code fixes this: if the secret is a MAC of `(family_id, generation)` under a server key, instead of a random value whose hash is stored, any region can verify a token one generation *ahead* of its stale copy and accept it.
* **Signing keys** are replicated through the KMS, and all regions publish the same JWKS, so a token minted in Region A verifies anywhere.

**Observability.** Watch login failure ratios per client and network (a sudden jump means credential stuffing), MFA challenge rates, refresh-reuse detections (normally near zero), key age, and p99 latency of `/token` and the hashing queue ([observability](supp:observability)). Security events go to an append-only audit log, which users partly see as "recent sign-ins".

## Additional talking points

> Additional topics to dive into, depending on the problem scope and time remaining.

### Follow-up questions

* **How do you add passkeys (WebAuthn)?** Store a public key per device credential. Login becomes a phishing-resistant signed challenge with no shared secret.
* **How do enterprise customers bring their own identity provider?** The IdP acts as a relying party to their SAML or OIDC provider, maps their users to local accounts, and still issues our own tokens.
* **Why not 24-hour JWT access tokens and no refresh tokens?** Revocation would take up to a day. Short access tokens plus revocable, rotating refresh tokens bound the damage.
* **How do TVs and command-line tools sign in?** With the OAuth 2.0 device authorization grant (RFC 8628): the device shows a code, and the user approves it on a phone.
* **Should access tokens be opaque instead of JWTs?** Opaque tokens revoke instantly but need an introspection call per request, making the IdP a dependency again. That is reasonable for a few high-risk APIs.

### Common mistakes

* A fast password hash, or hashing every attacker request.
* Long-lived bearer tokens with no rotation, revocation or reuse detection.
* Prefix or wildcard redirect URI matching, missing `state`, `nonce` or PKCE, and reusable authorization codes.
* Swapping signing keys in place, so verifiers with a cached JWKS reject new tokens.
* Hard account lockout (an easy denial of service), or recovery flows that bypass MFA.
* Calling the IdP on every API request, making it a company-wide single point of failure.

## Source(s) and further reading

* [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [OWASP Credential Stuffing Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html)
* [RFC 6749: The OAuth 2.0 Authorization Framework](https://www.rfc-editor.org/rfc/rfc6749) and [RFC 7636: Proof Key for Code Exchange (PKCE)](https://www.rfc-editor.org/rfc/rfc7636)
* [RFC 9700: Best Current Practice for OAuth 2.0 Security](https://www.rfc-editor.org/rfc/rfc9700)
* [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html)
* [RFC 7517: JSON Web Key (JWK)](https://www.rfc-editor.org/rfc/rfc7517)
* [RFC 6238: TOTP](https://www.rfc-editor.org/rfc/rfc6238) and [RFC 4226: HOTP](https://www.rfc-editor.org/rfc/rfc4226)
* [RFC 8628: OAuth 2.0 Device Authorization Grant](https://www.rfc-editor.org/rfc/rfc8628)
* [Authentication and Authorization](supp:authentication-and-authorization) and [Rate Limiting](supp:rate-limiting)
