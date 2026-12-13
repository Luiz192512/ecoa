# Ecoa: the social apps (Meta, LinkedIn)

`<url>` below is the Worker address that `npm run setup` prints (the `url` in `fewchat.config.json`).

## Order

1. `npm run setup` (Cloudflare sign-in in the browser): creates the Worker and gives `<url>`.
2. Meta app (one app for FewChat's DMs and the Ecoa's publishing), steps 1 to 9 of SETUP.md section 3, plus:
   - Use case "Manage everything on your Page" added next to the Instagram one.
   - A second Facebook Login for Business configuration, type **User access token**, assets Pages and Instagram accounts, permissions `business_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `read_insights`, `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`. Its ID goes in `.env` as `META_HUB_LOGIN_CONFIG_ID`.
   - Valid OAuth redirect URIs: `<url>/auth/callback` (FewChat) and `<url>/admin/hub/oauth/facebook/callback` (Ecoa).
   - Instagram product (Instagram accounts without a Page): redirect `<url>/admin/hub/oauth/instagram/callback`; its Instagram app id and secret go in `.env` as `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET`.
3. LinkedIn app (www.linkedin.com/developers/apps): name "Ecoa", LinkedIn Page "Enz Softwares", logo `docs/hub/design/ecoa-logo-300.png`, products "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn", Auth tab redirect `<url>/admin/hub/oauth/linkedin/callback`. Client ID and secret go in `.env` as `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET`.
4. `HUB_TOKEN_KEY` in `.env`: `openssl rand -base64 32`.
5. `npm run setup` again stores every secret in the Worker; then Contas → Conectar.

Secrets (app secrets, client secrets, HUB_TOKEN_KEY) are typed by the owner into `.env` only: never in chat, never in a bridge message.

## Limits found in the official docs (2026-12-07)

- LinkedIn personal profile: posting works with the self-serve app; post analytics need the Community Management API (approval, separate app), so the Ecoa shows no LinkedIn metrics. Tokens last 60 days; reconnect when the Ecoa asks.
- Meta: Development mode with the owner as an app role user works for the owner's own accounts without App Review.
