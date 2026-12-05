# OAuth in ChatMee: interview script

## 1. What is OAuth? (keep it short)

"OAuth lets users sign in to my app with an account they already have, like Google,
without giving me their password. Google confirms who they are, and my app trusts that."

## 2. How it works in ChatMee (the main part)

"I use Google and GitHub login with Spring Security. There are four steps:

1. **Redirect:** the user clicks Sign in, and my backend sends them to Google's login page.
2. **Code:** after they log in, Google sends them back with a one-time code.
3. **Exchange:** my backend sends that code plus a secret key directly to Google and
   gets the user's profile. Only my server knows the secret, so a stolen code is useless.
4. **Session:** I find or create the user by their Google ID, then give the browser a
   secure session cookie. From then on, it's a normal logged-in session."

Keywords: **redirect -> code -> exchange (server-to-server + secret) -> session cookie**

### Detailed flow (matches figure A)

1. Browser -> backend `/oauth2/authorization/google`
2. Backend -> 302 to Google with `client_id`, `redirect_uri`, `scope`, `state`
3. User signs in on Google and consents
4. Google -> 302 back to the browser with `?code=...&state=...`
5. Browser -> backend `/login/oauth2/code/google`. Spring checks that `state` matches
6. Backend -> Google token endpoint (code + client secret) -> access token -> userinfo
7. `CustomOAuth2UserService.loadUser`: find by `(provider, providerId)`, create if missing, save
8. Success handler -> session cookie + redirect to `/dashboard`

## 3. Strengths / Weaknesses

Strengths:
- No passwords stored -> nothing to leak, no reset flow
- One-click sign-in
- Google's 2FA and security come for free
- Spring Security handles the protocol -> less custom code

Weaknesses (of OAuth in general):
- Depends on the provider: if Google is down, nobody can log in
- Users without a Google/GitHub account can't sign up
- If a user loses their Google account, they lose access to my app too
- Privacy: the provider knows every time someone logs in to my app
- The flow is more complex (redirects, callback URLs), and small config mistakes become security holes

## 4. Compared with other methods

- **Password:** no password storage or reset flow to build, but I depend on an external provider
- **JWT:** this is a different question. OAuth answers *who the user is*. JWT or sessions
  answer *how to keep them logged in afterwards*.
  - **Session (my choice):** the server keeps the login state, and the cookie holds
    only a random ID. Logging out deletes it, so access ends immediately.
  - **JWT:** a signed token that carries the user's data, so the server stores nothing
    and it scales easily. But it can't be cancelled before it expires, so a stolen token stays valid.
  - **Why session:** instant logout and revocation matter more than being stateless for a chat app this size
- **Why OAuth:** best security for the effort in a small app

## 5. Follow-up questions (if the interviewer goes deeper)

**Q: Why the authorization code flow and not implicit?**
"Implicit returns the token in the URL, so it ends up in browser history and is visible
to JavaScript. With the code flow the browser only sees a one-time code, and turning it
into a token requires the secret only my server has. Implicit is also deprecated in OAuth 2.1."

**Q: What is the `state` parameter for?**
"CSRF protection on the callback. Spring saves a random value in the session and sends
it to Google, and it has to match when the browser comes back. That stops an attacker
from logging a victim into the attacker's account."

**Q: What if someone steals the authorization code?**
"It can be used only once, it expires quickly, and redeeming it requires the client
secret. PKCE would bind the code to the client that started the flow, and it is the
next layer I'd verify or add."

**Q: OAuth vs OpenID Connect?**
"OAuth is about authorization: getting an access token. OIDC adds identity on top: a
signed ID token describing the user. I use Google's `sub` as the stable user ID. GitHub
is plain OAuth, so I call its user API and use the numeric `id`."

**Q: Why provider + providerId instead of email?**
"Emails can change, and GitHub can hide them. The IDs never change. The trade-off: the
same person using Google and GitHub gets two accounts, because I don't do account linking yet."

**Q: Does every login write to the database?**
"Yes. `loadUser` always calls `save`, but only a first login creates a user. A
returning user is saved unchanged, so name and avatar changes aren't synced yet. That's an easy fix."

**Q: Frontend on Vercel, backend on Render: how do cookies work?**
"Vercel rewrites proxy `/api`, `/oauth2`, `/login` and `/logout` to the backend, so the
browser sees one origin. That lets me use `SameSite=Lax` and `Secure` cookies."

**Q: How is the WebSocket authenticated?**
"The WebSocket connects straight to Render, so the cookie isn't sent. The client first
gets a random 60-second, single-use token from a REST endpoint and sends it in STOMP
CONNECT. The backend consumes it atomically from Redis. The token is tied to the HTTP
session, so logging out revokes open sockets."

**Q: How do you protect your own API against CSRF?**
"Because I authenticate with a cookie, Spring Security's CSRF protection stays on: the
SPA reads a token cookie and sends it back in a header. `SameSite=Lax` is a second layer."

**Q: Where do the client ID and secret live?**
"In environment variables on Render, never in the repo. Each provider only accepts
registered redirect URIs, so a code can't be sent to another domain."

**Q: What would you improve?**
"Verify PKCE, sync profile fields on each login, and add account linking by verified
email with user confirmation."

## 6. Things not to claim

- Don't say "I implemented OAuth": Spring Security runs the protocol, and I configured it and wrote the user mapping.
- Don't say we store or refresh Google tokens: we don't.
- Don't say emails are unique or used for login: the key is `(provider, providerId)`.
