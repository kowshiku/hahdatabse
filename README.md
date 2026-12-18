# Run on your server (Node.js 22.13 or newer, no npm install)
    ADMIN_EMAIL=you@domain.com ADMIN_PASSWORD='a-strong-password' node server.js
Open http://server-ip:3000. The admin account is created on the first run only.
Then sign in and set your UPI ID in admin Settings.

- Use HTTPS (Nginx or Caddy in front of port 3000) before real users sign in.
- Keep it running with `pm2 start server.js`.
- All data is in `data/app.db` (back up the whole `data` folder).
- Reset a password: `node server.js reset <username|email|mobile> <newpassword>`
- Add another full super admin (can manage UPI and team): `node server.js addadmin <email> <password> "Full Name"`
- To update the site, replace `server.js` / `public/`, keep `data/`, restart.

## Before going live
- Aadhaar OTP, WhatsApp reminders and email are still simulated or unconfigured; they need paid providers.
- Plan, subscription and payment rules still run in the browser, so a technical user could alter their own hostel's values.
