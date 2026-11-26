# Cosmo Private (GitHub Pages Edition)

Static HTML / CSS / JavaScript edition of **Cosmo Private** built to host directly on **GitHub Pages**, with optional **Supabase** backend integration for real invite-key enforcement, private `.exe` storage, verified member vouches, and a role-gated Admin Panel.

## Files
- `index.html` — Obsidian UI shell (Gateway + Member Vouches, Member Dashboard, Admin Control Panel, Modals, Toasts)
- `styles.css` — `#09090B` / `#121215` / `#27272A` dark styling, glassmorphism, vouch cards, skeleton loaders
- `app.js` — Full frontend logic (Auth, `Ctrl+K` search, filtering, downloads, Admin Key/Tool/Vouch/Member managers)
- `config.js` — Paste your Supabase URL & Anon Key here
- `supabase-setup.sql` — Database tables, strict RLS policies, RPCs, vouches table, and private storage bucket setup

---

## Deploying to GitHub Pages

1. Create a new GitHub repository and push the contents of `cosmo-private-pages/` to the root of `main` (so `index.html` is at the top level).
2. In your GitHub repository go to **Settings → Pages**, set **Source** to `Deploy from a branch`, select `main` / `/ (root)`, and save.
3. Your site will be live at `https://<your-username>.github.io/<repo-name>/`.

---

## Connecting Supabase (Required for Real Multi-User Access)

GitHub Pages only serves static HTML/CSS/JS. Without Supabase configured, the app runs in **Local Browser Preview Mode** (stored in your own browser's `localStorage`; default preview admin: `admin` / `CosmoAdmin!2026`, starter key: `COSMO-ALPHA-2026`).

To share tools, vouches, and invite keys securely with others:
1. Create a free project at [supabase.com](https://supabase.com).
2. Go to **Authentication → Providers → Email** and turn **OFF** *Confirm email* (so invited members can sign up with `Username` + `Password` + `Invite Key` immediately).
3. Open **SQL Editor**, paste the full contents of `supabase-setup.sql`, and click **Run**.
4. Sign up on your live site using `COSMO-ALPHA-2026` to create your own account, then promote yourself to **invincible root admin** once in Supabase SQL Editor:
   ```sql
   UPDATE public.profiles
   SET role = 'admin', is_protected = TRUE
   WHERE username = 'your_username';
   ```
   (`is_protected = TRUE` enforces a database trigger + RPC block so no other admin can ban, demote, or delete your account.)
5. Paste your **Project URL** and **anon public key** into `config.js` and push to GitHub.
