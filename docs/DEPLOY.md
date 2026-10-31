# Deployment

| | |
|---|---|
| URL | https://roster.randybeltran.xyz |
| Where | Coolify (`coolify.randybeltran.xyz`) → project **Roster Management** → app `roster-management`, docker-compose `docker-compose.prod.yaml` from `randyabm/RoosterManagement`, branch `main` |
| HTTPS | Its own Cloudflare tunnel `roster-management`, run by the `roster-tunnel` service in the compose. No ports are opened on the server |
| Data | Postgres 17 in the `roster-db` service, volume `roster-db-data` |
| Secrets | Coolify environment variables (listed at the top of `docker-compose.prod.yaml`) |

To deploy changes: push to `main`, then `coolify deploy name roster-management` (or Redeploy in Coolify).

## Security

- **First admin:** only `ADMIN_EMAIL` can create it, and only after entering the code sent by SMS to `ADMIN_PHONE`.
- **Sign-in:** everyone (admins, managers, supervisors and employees) signs in with their mobile and a 6-digit SMS code, needed only the first time on each device: it is then remembered for 180 days and the person can create a 6-digit PIN to use there instead (a forgotten PIN means a code again). Sessions last 90 days and renew while the app is used. Admins add staff in *Settings → Users* with their mobile, which is verified at their first sign-in. People with more than one profile choose one after the code.
- **Brute force:** 5 failed sign-ins for one account from one IP lock that pair for 15 min; 20 failures from one IP lock it for 1 h
  (real visitor IP from `CF-Connecting-IP`, `TRUST_PROXY=cloudflare`). Failures are logged (`sign-in failed`, `sign-in locked…`).
- **Headers:** CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy; session cookies are `Secure`, `HttpOnly` and `SameSite=Lax`.
- **Server:** see `deploy/harden-server.sh` (fail2ban for SSH, firewall, key-only SSH). Run it on the Coolify host.
