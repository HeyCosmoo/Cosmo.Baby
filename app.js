/* Cosmo Private — GitHub Pages Application (Supabase + Local Preview Fallback) */
(function () {
  "use strict";

  const cfg = window.COSMO_CONFIG || {};
  const HAS_SUPABASE =
    Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase);
  const STORAGE_BUCKET = cfg.STORAGE_BUCKET || "cosmo-tools";
  const LOCAL_DB_KEY = "cosmo_private_local_v3";
  const LOCAL_SESSION_KEY = "cosmo_private_session_v3";

  const supabase = HAS_SUPABASE
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  // =========================================================================
  // State
  // =========================================================================
  const state = {
    user: null, // { id, username, role }
    authMode: "login", // "login" | "signup"
    tools: [],
    vouches: [],
    activeCategory: "All",
    searchQuery: "",
    adminTab: "keys",
    adminKeys: [],
    adminTools: [],
    adminVouches: [],
    adminMembers: [],
    vouchStars: 5,
    toolSourceMode: "upload",
    rateLimit: { attempts: [], blockedUntil: 0 },
  };

  const CATEGORIES = ["All", "Automation", "Performance", "Utilities"];

  // =========================================================================
  // DOM Helpers
  // =========================================================================
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      return new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date(iso));
    } catch {
      return String(iso).slice(0, 10);
    }
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    const units = ["B", "KB", "MB", "GB"];
    let val = bytes;
    let i = 0;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
  }

  function renderStarsSvg(count, size = 15) {
    const clamped = Math.max(1, Math.min(5, Number(count) || 5));
    let out = "";
    for (let i = 1; i <= 5; i++) {
      const cls = i <= clamped ? "star-on" : "star-off";
      out += `<svg viewBox="0 0 24 24" width="${size}" height="${size}" class="${cls}" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    }
    return out;
  }

  function toast(type, title, description) {
    const stack = $("toast-stack");
    const el = document.createElement("div");
    el.className = "toast animate-in";
    const iconName =
      type === "success" ? "check-circle-2" : type === "error" ? "alert-circle" : "info";
    const iconColor =
      type === "success" ? "#22d3ee" : type === "error" ? "#fb7185" : "#a78bfa";

    el.innerHTML = `
      <i data-lucide="${iconName}" style="width:16px;height:16px;color:${iconColor};flex-shrink:0;margin-top:2px"></i>
      <div style="flex:1;min-width:0">
        <p class="toast-title">${escapeHtml(title)}</p>
        ${description ? `<p class="toast-desc">${escapeHtml(description)}</p>` : ""}
      </div>
      <button type="button" class="icon-btn" aria-label="Dismiss">
        <i data-lucide="x" style="width:14px;height:14px"></i>
      </button>
    `;
    el.querySelector("button").addEventListener("click", () => el.remove());
    stack.appendChild(el);
    refreshIcons();
    setTimeout(() => {
      if (el.parentNode) el.remove();
    }, 4200);
  }

  function checkClientRateLimit() {
    const now = Date.now();
    if (now < state.rateLimit.blockedUntil) {
      const wait = Math.ceil((state.rateLimit.blockedUntil - now) / 1000);
      toast("error", "Too many attempts", `Please wait ${wait}s before trying again.`);
      return false;
    }
    state.rateLimit.attempts = state.rateLimit.attempts.filter((t) => now - t < 120000);
    state.rateLimit.attempts.push(now);
    if (state.rateLimit.attempts.length > 10) {
      state.rateLimit.blockedUntil = now + 45000;
      toast("error", "Rate limit triggered", "Cooldown active for 45 seconds.");
      return false;
    }
    return true;
  }

  // =========================================================================
  // Crypto & Local Preview Backend (when Supabase keys are empty)
  // =========================================================================
  async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  function randomId() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function generateCosmoCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const seg = (len) =>
      Array.from(crypto.getRandomValues(new Uint8Array(len)))
        .map((b) => chars[b % chars.length])
        .join("");
    return `COSMO-${seg(4)}-${seg(4)}`;
  }

  async function getLocalDb() {
    const existing = localStorage.getItem(LOCAL_DB_KEY);
    if (existing) {
      return JSON.parse(existing);
    }
    const now = new Date().toISOString();
    const adminId = randomId();
    const adminHash = await sha256Hex("cosmo-salt:CosmoAdmin!2026");

    const initial = {
      users: [
        {
          id: adminId,
          username: "admin",
          username_lower: "admin",
          password_hash: adminHash,
          role: "admin",
          is_banned: false,
          is_protected: true,
          invite_key_code: "SYSTEM-ROOT",
          created_at: now,
        },
      ],
      invite_keys: [
        {
          id: randomId(),
          code: "COSMO-ALPHA-2026",
          max_uses: 1,
          uses_count: 0,
          is_revoked: false,
          note: "Single-use starter invite",
          created_at: now,
          claims: [],
        },
        {
          id: randomId(),
          code: "COSMO-CIRCLE-05",
          max_uses: 5,
          uses_count: 0,
          is_revoked: false,
          note: "Multi-use batch (5 slots)",
          created_at: now,
          claims: [],
        },
      ],
      vouches: [
        {
          id: randomId(),
          display_username: "flacis",
          role_label: "Buyer",
          quote: "fast and easy, very good and trusted",
          stars: 5,
          created_at: now,
        },
        {
          id: randomId(),
          display_username: "kairo",
          role_label: "Member",
          quote: "super clean launcher and instant updates whenever a build drops",
          stars: 5,
          created_at: now,
        },
        {
          id: randomId(),
          display_username: "sora",
          role_label: "Verified",
          quote: "zero bloat, lightweight binaries, and reliable support",
          stars: 5,
          created_at: now,
        },
      ],
      tools: [
        {
          id: randomId(),
          name: "TG Precision Suite",
          version: "v2.4.1",
          category: "Automation",
          description:
            "Low-jitter keybind and input timing utility built for consistent frame-accurate desktop workflows.",
          icon: "crosshair",
          file_format: ".exe",
          file_size_label: "4.2 MB",
          original_filename: "TG_Precision_v2.4.1.exe",
          status: "working",
          download_count: 34,
          storage_type: "demo",
          storage_path: "",
          updated_at: now,
        },
        {
          id: randomId(),
          name: "FramePace Unlocker",
          version: "v3.1.0",
          category: "Performance",
          description:
            "Lightweight frame-rate cap remover and D3D11 pacing stabilizer for ultra-responsive desktop rendering.",
          icon: "zap",
          file_format: ".exe",
          file_size_label: "2.8 MB",
          original_filename: "FramePace_Unlocker_v3.1.0.exe",
          status: "working",
          download_count: 29,
          storage_type: "demo",
          storage_path: "",
          updated_at: now,
        },
        {
          id: randomId(),
          name: "ClientFlag Studio",
          version: "v1.9.4",
          category: "Utilities",
          description:
            "Curated configuration preset manager for low-latency profiles, clean visuals, and fast toggles.",
          icon: "sliders",
          file_format: ".exe",
          file_size_label: "1.6 MB",
          original_filename: "ClientFlag_Studio_v1.9.4.exe",
          status: "working",
          download_count: 31,
          storage_type: "demo",
          storage_path: "",
          updated_at: now,
        },
        {
          id: randomId(),
          name: "NetBuffer Optimizer",
          version: "v1.2.0",
          category: "Performance",
          description:
            "Windows socket and QoS packet-pacing helper designed to stabilize latency spikes on congested connections.",
          icon: "activity",
          file_format: ".exe",
          file_size_label: "3.1 MB",
          original_filename: "NetBuffer_Optimizer_v1.2.0.exe",
          status: "maintenance",
          download_count: 18,
          storage_type: "demo",
          storage_path: "",
          updated_at: now,
        },
      ],
    };

    localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(initial));
    return initial;
  }

  function saveLocalDb(db) {
    localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db));
  }

  function toSyntheticEmail(username) {
    return `${username.trim().toLowerCase()}@cosmo.private.local`;
  }

  // =========================================================================
  // Public Vouches Showcase (Zero Origin / Author Metadata Exposed)
  // =========================================================================
  async function loadPublicVouches() {
    if (HAS_SUPABASE) {
      const { data, error } = await supabase
        .from("vouches")
        .select("id, display_username, role_label, quote, stars, created_at")
        .order("created_at", { ascending: false })
        .limit(9);
      if (!error && Array.isArray(data)) {
        state.vouches = data;
      }
    } else {
      const db = await getLocalDb();
      state.vouches = db.vouches || [];
    }
    renderPublicVouches();
  }

  function renderPublicVouches() {
    const grid = $("public-vouches-grid");
    const section = $("gateway-vouches-section");
    const list = state.vouches || [];

    if (list.length === 0) {
      section.classList.add("hidden");
      return;
    }

    section.classList.remove("hidden");
    const avg =
      list.reduce((sum, v) => sum + Math.max(1, Math.min(5, Number(v.stars) || 5)), 0) /
      list.length;
    $("vouches-rating-pill").innerHTML = `
      <svg viewBox="0 0 24 24" width="13" height="13" class="star-on" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
      <span>${avg.toFixed(1)} / 5.0 • ${list.length} ${list.length === 1 ? "Vouch" : "Vouches"}</span>
    `;

    grid.innerHTML = list
      .map((v, idx) => {
        const specks =
          idx % 2 === 0
            ? `<span class="vouch-speck" style="width:3px;height:3px;top:46%;right:22%;opacity:0.45"></span>
               <span class="vouch-speck" style="width:4px;height:4px;bottom:16%;right:10%;opacity:0.55;box-shadow:0 0 8px rgba(255,255,255,0.6)"></span>`
            : `<span class="vouch-speck" style="width:2.5px;height:2.5px;top:38%;right:14%;opacity:0.4"></span>
               <span class="vouch-speck" style="width:3px;height:3px;bottom:22%;left:48%;opacity:0.35"></span>`;

        return `
        <article class="vouch-card">
          ${specks}
          <div>
            <div class="vouch-stars">${renderStarsSvg(v.stars, 16)}</div>
            <p class="vouch-quote">"${escapeHtml(v.quote)}"</p>
          </div>
          <div class="vouch-author">
            <div class="vouch-avatar" aria-hidden="true">
              <i data-lucide="user" style="width:18px;height:18px"></i>
            </div>
            <div>
              <div class="vouch-username">${escapeHtml(v.display_username)}</div>
              <div class="vouch-role">${escapeHtml(v.role_label || "Member")}</div>
            </div>
          </div>
        </article>`;
      })
      .join("");

    refreshIcons();
  }

  // =========================================================================
  // Auth Operations (Supabase + Local Preview Fallback)
  // =========================================================================
  async function restoreSession() {
    if (HAS_SUPABASE) {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return null;
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("id, username, role, is_banned")
        .eq("id", data.session.user.id)
        .single();
      if (error || !profile || profile.is_banned) {
        await supabase.auth.signOut();
        return null;
      }
      return { id: profile.id, username: profile.username, role: profile.role };
    }

    const userId = localStorage.getItem(LOCAL_SESSION_KEY);
    if (!userId) return null;
    const db = await getLocalDb();
    const user = db.users.find((u) => u.id === userId);
    if (!user || user.is_banned) {
      localStorage.removeItem(LOCAL_SESSION_KEY);
      return null;
    }
    return { id: user.id, username: user.username, role: user.role };
  }

  async function validateInviteKey(codeRaw) {
    const code = codeRaw.trim().toUpperCase();
    if (code.length < 6) {
      return { valid: false, error: "Invalid invite key format." };
    }

    if (HAS_SUPABASE) {
      const { data, error } = await supabase.rpc("validate_invite_key", {
        p_code: code,
      });
      if (error) return { valid: false, error: error.message };
      return data;
    }

    const db = await getLocalDb();
    const key = db.invite_keys.find((k) => k.code === code);
    if (!key) return { valid: false, error: "Invite key not found." };
    if (key.is_revoked) return { valid: false, error: "This invite key has been revoked." };
    const remaining = key.max_uses - key.uses_count;
    if (remaining <= 0) return { valid: false, error: "This invite key has already been claimed." };
    return {
      valid: true,
      type: key.max_uses === 1 ? "single-use" : "multi-use",
      remainingUses: remaining,
    };
  }

  async function loginUser(username, password) {
    const cleanName = username.trim();
    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(cleanName)) {
      throw new Error("Invalid username or password.");
    }

    if (HAS_SUPABASE) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: toSyntheticEmail(cleanName),
        password,
      });
      if (error || !data.user) {
        throw new Error("Invalid username or password.");
      }
      const { data: profile, error: profErr } = await supabase
        .from("profiles")
        .select("id, username, role, is_banned")
        .eq("id", data.user.id)
        .single();
      if (profErr || !profile) {
        await supabase.auth.signOut();
        throw new Error("Account profile missing. Contact an administrator.");
      }
      if (profile.is_banned) {
        await supabase.auth.signOut();
        throw new Error("This account has been suspended by an administrator.");
      }
      return { id: profile.id, username: profile.username, role: profile.role };
    }

    const db = await getLocalDb();
    const passHash = await sha256Hex(`cosmo-salt:${password}`);
    const user = db.users.find(
      (u) => u.username_lower === cleanName.toLowerCase() && u.password_hash === passHash
    );
    if (!user) throw new Error("Invalid username or password.");
    if (user.is_banned) throw new Error("This account has been suspended by an administrator.");
    localStorage.setItem(LOCAL_SESSION_KEY, user.id);
    return { id: user.id, username: user.username, role: user.role };
  }

  async function registerUser(username, password, inviteKeyRaw) {
    const cleanName = username.trim();
    const inviteCode = inviteKeyRaw.trim().toUpperCase();

    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(cleanName)) {
      throw new Error("Username must be 3–24 characters (letters, numbers, _ or -).");
    }
    if (password.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }

    const keyCheck = await validateInviteKey(inviteCode);
    if (!keyCheck.valid) {
      throw new Error(keyCheck.error || "Invalid invite key.");
    }

    if (HAS_SUPABASE) {
      const { data, error } = await supabase.auth.signUp({
        email: toSyntheticEmail(cleanName),
        password,
      });
      if (error || !data.user) {
        throw new Error(error?.message || "Unable to register account.");
      }
      const { data: profile, error: redeemErr } = await supabase.rpc(
        "redeem_invite_and_create_profile",
        {
          p_username: cleanName,
          p_invite_code: inviteCode,
        }
      );
      if (redeemErr) {
        await supabase.auth.signOut();
        throw new Error(redeemErr.message);
      }
      return { id: profile.id, username: profile.username, role: profile.role };
    }

    const db = await getLocalDb();
    if (db.users.some((u) => u.username_lower === cleanName.toLowerCase())) {
      throw new Error("Username is already taken.");
    }
    const key = db.invite_keys.find((k) => k.code === inviteCode);
    if (!key || key.is_revoked || key.uses_count >= key.max_uses) {
      throw new Error("Invite key is no longer valid.");
    }

    const now = new Date().toISOString();
    const newUser = {
      id: randomId(),
      username: cleanName,
      username_lower: cleanName.toLowerCase(),
      password_hash: await sha256Hex(`cosmo-salt:${password}`),
      role: "member",
      is_banned: false,
      is_protected: false,
      invite_key_code: inviteCode,
      created_at: now,
    };

    db.users.push(newUser);
    key.uses_count += 1;
    key.claims.unshift({
      userId: newUser.id,
      username: newUser.username,
      isBanned: false,
      claimedAt: now,
    });
    saveLocalDb(db);
    localStorage.setItem(LOCAL_SESSION_KEY, newUser.id);
    return { id: newUser.id, username: newUser.username, role: newUser.role };
  }

  async function logoutUser() {
    if (HAS_SUPABASE) {
      await supabase.auth.signOut();
    } else {
      localStorage.removeItem(LOCAL_SESSION_KEY);
    }
    state.user = null;
    state.tools = [];
    showView("gateway");
    await loadPublicVouches();
    toast("info", "Signed out", "Session closed.");
  }

  // =========================================================================
  // View Switching
  // =========================================================================
  function showView(viewName) {
    $("view-gateway").classList.toggle("hidden", viewName !== "gateway");
    $("view-dashboard").classList.toggle("hidden", viewName !== "dashboard");
    $("view-admin").classList.toggle("hidden", viewName !== "admin");
    refreshIcons();
  }

  // =========================================================================
  // Dashboard Rendering & Downloads
  // =========================================================================
  function renderToolSkeletons() {
    const grid = $("tools-grid");
    grid.innerHTML = Array.from({ length: 6 })
      .map(
        () => `
      <div class="tool-card skeleton">
        <div>
          <div class="tool-card-top">
            <div class="tool-title-group">
              <div class="skel-bar" style="width:40px;height:40px;border-radius:10px"></div>
              <div>
                <div class="skel-bar" style="width:110px;height:14px;margin-bottom:6px"></div>
                <div class="skel-bar" style="width:65px;height:11px"></div>
              </div>
            </div>
            <div class="skel-bar" style="width:52px;height:20px"></div>
          </div>
          <div style="margin-top:16px;display:flex;flex-direction:column;gap:8px">
            <div class="skel-bar" style="width:100%;height:12px"></div>
            <div class="skel-bar" style="width:78%;height:12px"></div>
          </div>
        </div>
        <div class="tool-meta-wrap">
          <div class="skel-bar" style="width:100%;height:12px"></div>
          <div class="skel-bar" style="width:100%;height:36px;border-radius:10px"></div>
        </div>
      </div>`
      )
      .join("");
  }

  function renderCategoryPills() {
    const counts = { All: state.tools.length, Automation: 0, Performance: 0, Utilities: 0 };
    state.tools.forEach((t) => {
      if (counts[t.category] !== undefined) counts[t.category] += 1;
    });

    $("category-pills").innerHTML = CATEGORIES.map((cat) => {
      const active = state.activeCategory === cat;
      return `
        <button type="button" class="filter-pill ${active ? "active" : ""}" data-cat="${cat}">
          <span>${cat}</span>
          <span class="font-mono" style="font-size:11px;opacity:0.7">${counts[cat] ?? 0}</span>
        </button>`;
    }).join("");

    $("category-pills")
      .querySelectorAll("button")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          state.activeCategory = btn.getAttribute("data-cat");
          renderCategoryPills();
          renderToolsGrid();
        });
      });
  }

  function renderToolsGrid() {
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.tools.filter((t) => {
      const catOk = state.activeCategory === "All" || t.category === state.activeCategory;
      const qOk =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.version.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q);
      return catOk && qOk;
    });

    $("tools-counter").textContent = `${filtered.length} ${
      filtered.length === 1 ? "RELEASE" : "RELEASES"
    } AVAILABLE`;

    const grid = $("tools-grid");
    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1">
          <p style="margin:0;font-size:14px;font-weight:500">No matching releases found</p>
          <p style="margin:6px 0 0;font-size:12px;color:var(--subtle)">Try clearing your search or switching category filters.</p>
        </div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((tool) => {
        const isMaint = tool.status === "maintenance";
        return `
        <article class="tool-card">
          <div>
            <div class="tool-card-top">
              <div class="tool-title-group">
                <div class="tool-icon-box">
                  <i data-lucide="${escapeHtml(tool.icon || "cpu")}" style="width:18px;height:18px"></i>
                </div>
                <div style="min-width:0">
                  <h2 class="tool-name">${escapeHtml(tool.name)}</h2>
                  <span class="tool-cat">${escapeHtml(tool.category)}</span>
                </div>
              </div>
              <span class="version-badge font-mono">${escapeHtml(tool.version)}</span>
            </div>
            <p class="tool-desc">${escapeHtml(tool.description)}</p>
          </div>

          <div class="tool-meta-wrap">
            <div class="tool-meta-row font-mono">
              <div class="meta-pair">
                <span class="meta-item">
                  <i data-lucide="file-code-2" style="width:13px;height:13px"></i>
                  ${escapeHtml(tool.file_format)}
                </span>
                <span class="meta-item">
                  <i data-lucide="hard-drive" style="width:13px;height:13px"></i>
                  ${escapeHtml(tool.file_size_label)}
                </span>
              </div>
              <span class="status-pill ${isMaint ? "status-maintenance" : "status-working"}">
                <span class="status-dot"></span>
                ${isMaint ? "Maintenance" : "Verified / Working"}
              </span>
            </div>

            <div class="tool-meta-row" style="color:var(--subtle)">
              <span class="meta-item">
                <i data-lucide="calendar" style="width:12px;height:12px"></i>
                Updated ${escapeHtml(formatDate(tool.updated_at))}
              </span>
              <span class="font-mono">${Number(tool.download_count || 0)} downloads</span>
            </div>

            <button
              type="button"
              class="btn ${isMaint ? "btn-secondary" : "btn-primary"}"
              style="width:100%"
              data-download-id="${escapeHtml(tool.id)}"
              ${isMaint ? "disabled" : ""}
            >
              <i data-lucide="${isMaint ? "wrench" : "download"}" style="width:14px;height:14px"></i>
              <span>${isMaint ? "Under Maintenance" : `Download ${escapeHtml(tool.file_format)}`}</span>
            </button>
          </div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll("[data-download-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-download-id");
        const tool = state.tools.find((t) => t.id === id);
        if (tool) handleToolDownload(tool);
      });
    });

    refreshIcons();
  }

  async function loadDashboard() {
    showView("dashboard");
    $("dash-username").textContent = state.user.username;
    $("dash-admin-tag").classList.toggle("hidden", state.user.role !== "admin");
    $("btn-go-admin").classList.toggle("hidden", state.user.role !== "admin");

    renderToolSkeletons();
    $("tools-counter").textContent = "SYNCING VAULT...";

    if (HAS_SUPABASE) {
      const { data, error } = await supabase
        .from("tools")
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) {
        toast("error", "Unable to fetch releases", error.message);
        state.tools = [];
      } else {
        state.tools = data || [];
      }
    } else {
      const db = await getLocalDb();
      state.tools = db.tools || [];
    }

    renderCategoryPills();
    renderToolsGrid();
  }

  async function handleToolDownload(tool) {
    if (tool.status === "maintenance") {
      toast("info", `${tool.name} is updating`, "Paused for maintenance by an administrator.");
      return;
    }

    try {
      if (HAS_SUPABASE) {
        const { error: incErr } = await supabase.rpc("increment_tool_download", {
          p_tool_id: tool.id,
        });
        if (incErr) throw new Error(incErr.message);

        if (tool.storage_type === "external") {
          window.open(tool.storage_path, "_blank", "noopener,noreferrer");
        } else {
          const { data: signed, error: signErr } = await supabase.storage
            .from(STORAGE_BUCKET)
            .createSignedUrl(tool.storage_path, 60, {
              download: tool.original_filename,
            });
          if (signErr || !signed?.signedUrl) {
            throw new Error(signErr?.message || "Failed to generate signed URL.");
          }
          const a = document.createElement("a");
          a.href = signed.signedUrl;
          a.download = tool.original_filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      } else {
        const db = await getLocalDb();
        const found = db.tools.find((t) => t.id === tool.id);
        if (found) {
          found.download_count = (found.download_count || 0) + 1;
          saveLocalDb(db);
        }

        if (tool.storage_type === "external" && tool.storage_path) {
          window.open(tool.storage_path, "_blank", "noopener,noreferrer");
        } else {
          const content =
            tool.local_base64
              ? Uint8Array.from(atob(tool.local_base64), (c) => c.charCodeAt(0))
              : `COSMO PRIVATE // VERIFIED RELEASE MANIFEST\r\nPackage: ${tool.name} ${tool.version}\r\nNote: Connect Supabase in config.js for shared cloud .exe hosting.\r\n`;
          const blob = new Blob([content], { type: "application/octet-stream" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = tool.original_filename || `${tool.name}.exe`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }

      tool.download_count = Number(tool.download_count || 0) + 1;
      renderToolsGrid();
      toast(
        "success",
        `Downloading ${tool.name} ${tool.version}`,
        `Authorized ${tool.original_filename}`
      );
    } catch (err) {
      toast("error", "Download failed", err.message || "Unable to authorize download.");
    }
  }

  // =========================================================================
  // Admin Panel
  // =========================================================================
  function renderVouchStarPicker() {
    const picker = $("vouch-star-picker");
    if (!picker) return;
    picker.innerHTML = [1, 2, 3, 4, 5]
      .map((n) => {
        const active = n <= state.vouchStars;
        return `
        <button type="button" class="star-pick-btn" data-star="${n}" aria-label="${n} stars">
          <svg viewBox="0 0 24 24" width="18" height="18" class="${active ? "star-on" : "star-off"}">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
          </svg>
        </button>`;
      })
      .join("") + `<span class="font-mono" style="font-size:11px;color:var(--muted);margin-left:6px">${state.vouchStars}/5</span>`;

    picker.querySelectorAll("[data-star]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.vouchStars = Number(btn.getAttribute("data-star")) || 5;
        renderVouchStarPicker();
      });
    });
  }

  async function loadAdminPanel() {
    if (!state.user || state.user.role !== "admin") {
      toast("error", "Forbidden", "Administrator access required.");
      loadDashboard();
      return;
    }

    showView("admin");
    $("admin-signed-as").textContent = `Signed in as ${state.user.username}`;
    renderVouchStarPicker();

    if (HAS_SUPABASE) {
      const [keysRes, toolsRes, vouchesRes, membersRes] = await Promise.all([
        supabase.rpc("admin_list_keys"),
        supabase.from("tools").select("*").order("updated_at", { ascending: false }),
        supabase
          .from("vouches")
          .select("id, display_username, role_label, quote, stars, created_at")
          .order("created_at", { ascending: false }),
        supabase.rpc("admin_list_users"),
      ]);
      state.adminKeys = keysRes.data || [];
      state.adminTools = toolsRes.data || [];
      state.adminVouches = vouchesRes.data || [];
      state.adminMembers = membersRes.data || [];
    } else {
      const db = await getLocalDb();
      state.adminKeys = db.invite_keys || [];
      state.adminTools = db.tools || [];
      state.adminVouches = db.vouches || [];
      state.adminMembers = db.users || [];
    }

    $("tab-label-keys").textContent = `Invite Keys (${state.adminKeys.length})`;
    $("tab-label-tools").textContent = `Tool Manager (${state.adminTools.length})`;
    $("tab-label-vouches").textContent = `Vouches (${state.adminVouches.length})`;
    $("tab-label-members").textContent = `Members (${state.adminMembers.length})`;

    renderAdminKeys();
    renderAdminTools();
    renderAdminVouches();
    renderAdminMembers();
    refreshIcons();
  }

  function setAdminTab(tab) {
    state.adminTab = tab;
    document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-admin-tab") === tab);
    });
    $("admin-tab-keys").classList.toggle("hidden", tab !== "keys");
    $("admin-tab-tools").classList.toggle("hidden", tab !== "tools");
    $("admin-tab-vouches").classList.toggle("hidden", tab !== "vouches");
    $("admin-tab-members").classList.toggle("hidden", tab !== "members");
  }

  function renderAdminKeys() {
    const tbody = $("admin-keys-tbody");
    tbody.innerHTML = state.adminKeys
      .map((k) => {
        const exhausted = Number(k.uses_count) >= Number(k.max_uses);
        const statusBadge = k.is_revoked
          ? `<span class="badge badge-rose font-mono">Revoked</span>`
          : exhausted
          ? `<span class="badge badge-zinc font-mono">Claimed</span>`
          : `<span class="badge badge-cyan font-mono">Active</span>`;
        const claims = Array.isArray(k.claims) ? k.claims : [];
        const claimedHtml =
          claims.length === 0
            ? `<span style="color:var(--subtle)">Unclaimed</span>`
            : claims
                .map(
                  (c) =>
                    `<span class="badge badge-zinc">${escapeHtml(c.username)}${
                      c.isBanned ? " (banned)" : ""
                    }</span>`
                )
                .join(" ");

        return `
        <tr>
          <td class="font-mono">
            <span>${escapeHtml(k.code)}</span>
            <button type="button" class="icon-btn" data-copy-key="${escapeHtml(k.code)}" title="Copy">
              <i data-lucide="copy" style="width:13px;height:13px"></i>
            </button>
          </td>
          <td class="font-mono" style="color:var(--muted)">${k.uses_count} / ${k.max_uses}</td>
          <td>${statusBadge}</td>
          <td>${claimedHtml}</td>
          <td style="color:var(--muted)">${escapeHtml(k.note || "—")}</td>
          <td style="text-align:right">
            <button type="button" class="btn btn-secondary btn-xs" data-toggle-key="${escapeHtml(k.id)}">
              ${k.is_revoked ? "Restore" : "Revoke"}
            </button>
            <button type="button" class="btn btn-danger btn-xs" data-del-key="${escapeHtml(k.id)}">
              Delete
            </button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-copy-key]").forEach((b) =>
      b.addEventListener("click", async () => {
        const code = b.getAttribute("data-copy-key");
        try {
          await navigator.clipboard.writeText(code);
          toast("success", "Copied invite key", code);
        } catch {
          toast("info", code, "Copy manually from the table.");
        }
      })
    );

    tbody.querySelectorAll("[data-toggle-key]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-toggle-key");
        const item = state.adminKeys.find((k) => k.id === id);
        if (!item) return;
        const next = !item.is_revoked;
        if (HAS_SUPABASE) {
          const { error } = await supabase.rpc("admin_set_key_revoked", {
            p_key_id: id,
            p_revoked: next,
          });
          if (error) return toast("error", "Action failed", error.message);
        } else {
          const db = await getLocalDb();
          const target = db.invite_keys.find((k) => k.id === id);
          if (target) target.is_revoked = next;
          saveLocalDb(db);
        }
        toast("info", next ? "Key revoked" : "Key restored", item.code);
        loadAdminPanel();
      })
    );

    tbody.querySelectorAll("[data-del-key]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-del-key");
        if (HAS_SUPABASE) {
          const { error } = await supabase.rpc("admin_delete_key", { p_key_id: id });
          if (error) return toast("error", "Delete failed", error.message);
        } else {
          const db = await getLocalDb();
          db.invite_keys = db.invite_keys.filter((k) => k.id !== id);
          saveLocalDb(db);
        }
        toast("info", "Invite key removed");
        loadAdminPanel();
      })
    );

    refreshIcons();
  }

  function renderAdminTools() {
    const tbody = $("admin-tools-tbody");
    tbody.innerHTML = state.adminTools
      .map((t) => {
        const isWork = t.status === "working";
        return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:10px">
              <div class="tool-icon-box" style="width:32px;height:32px">
                <i data-lucide="${escapeHtml(t.icon || "cpu")}" style="width:15px;height:15px"></i>
              </div>
              <div>
                <div style="font-weight:500">${escapeHtml(t.name)}</div>
                <div class="font-mono" style="font-size:11px;color:var(--subtle)">${escapeHtml(t.original_filename)}</div>
              </div>
            </div>
          </td>
          <td class="font-mono">${escapeHtml(t.version)}</td>
          <td style="color:var(--muted)">${escapeHtml(t.category)}</td>
          <td class="font-mono" style="color:var(--muted)">${escapeHtml(t.file_format)} • ${escapeHtml(t.file_size_label)}</td>
          <td class="font-mono">${Number(t.download_count || 0)}</td>
          <td>
            <button type="button" class="badge ${isWork ? "badge-emerald" : "badge-amber"} font-mono" style="border:none;cursor:pointer" data-toggle-tool="${escapeHtml(t.id)}">
              ${isWork ? "Working" : "Maintenance"}
            </button>
          </td>
          <td style="text-align:right">
            <button type="button" class="btn btn-secondary btn-xs" data-edit-tool="${escapeHtml(t.id)}">Edit</button>
            <button type="button" class="btn btn-danger btn-xs" data-del-tool="${escapeHtml(t.id)}">Delete</button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-toggle-tool]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-toggle-tool");
        const tool = state.adminTools.find((t) => t.id === id);
        if (!tool) return;
        const nextStatus = tool.status === "working" ? "maintenance" : "working";
        if (HAS_SUPABASE) {
          const { error } = await supabase
            .from("tools")
            .update({ status: nextStatus, updated_at: new Date().toISOString() })
            .eq("id", id);
          if (error) return toast("error", "Update failed", error.message);
        } else {
          const db = await getLocalDb();
          const target = db.tools.find((t) => t.id === id);
          if (target) {
            target.status = nextStatus;
            target.updated_at = new Date().toISOString();
          }
          saveLocalDb(db);
        }
        toast("info", `${tool.name}: ${nextStatus}`);
        loadAdminPanel();
      })
    );

    tbody.querySelectorAll("[data-edit-tool]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.getAttribute("data-edit-tool");
        const tool = state.adminTools.find((t) => t.id === id);
        if (tool) openToolModal(tool);
      })
    );

    tbody.querySelectorAll("[data-del-tool]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-del-tool");
        const tool = state.adminTools.find((t) => t.id === id);
        if (!tool) return;
        if (HAS_SUPABASE) {
          if (tool.storage_type === "bucket" && tool.storage_path) {
            await supabase.storage.from(STORAGE_BUCKET).remove([tool.storage_path]);
          }
          const { error } = await supabase.from("tools").delete().eq("id", id);
          if (error) return toast("error", "Delete failed", error.message);
        } else {
          const db = await getLocalDb();
          db.tools = db.tools.filter((t) => t.id !== id);
          saveLocalDb(db);
        }
        toast("info", `Removed ${tool.name}`);
        loadAdminPanel();
      })
    );

    refreshIcons();
  }

  function renderAdminVouches() {
    const tbody = $("admin-vouches-tbody");
    tbody.innerHTML = state.adminVouches
      .map(
        (v) => `
      <tr>
        <td><strong>${escapeHtml(v.display_username)}</strong></td>
        <td><span class="badge badge-zinc">${escapeHtml(v.role_label || "Member")}</span></td>
        <td><div class="vouch-stars">${renderStarsSvg(v.stars, 13)}</div></td>
        <td style="white-space:normal;max-width:360px;color:var(--muted)">"${escapeHtml(v.quote)}"</td>
        <td style="text-align:right">
          <button type="button" class="btn btn-danger btn-xs" data-del-vouch="${escapeHtml(v.id)}">Delete</button>
        </td>
      </tr>`
      )
      .join("");

    tbody.querySelectorAll("[data-del-vouch]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-del-vouch");
        if (HAS_SUPABASE) {
          const { error } = await supabase.from("vouches").delete().eq("id", id);
          if (error) return toast("error", "Delete failed", error.message);
        } else {
          const db = await getLocalDb();
          db.vouches = (db.vouches || []).filter((v) => v.id !== id);
          saveLocalDb(db);
        }
        toast("info", "Vouch removed");
        loadAdminPanel();
      })
    );
  }

  function renderAdminMembers() {
    const tbody = $("admin-members-tbody");
    tbody.innerHTML = state.adminMembers
      .map((m) => {
        const isSelf = m.id === state.user.id;
        const isProtected = Boolean(m.is_protected);
        const locked = isSelf || isProtected;
        return `
        <tr>
          <td>
            <strong>${escapeHtml(m.username)}</strong>
            ${isSelf ? `<span class="font-mono" style="font-size:10px;color:var(--subtle)"> (you)</span>` : ""}
            ${isProtected ? `<span class="badge badge-cyan font-mono" style="margin-left:6px">Protected</span>` : ""}
          </td>
          <td>
            <span class="badge ${m.role === "admin" ? "badge-violet" : "badge-zinc"} font-mono" style="text-transform:uppercase">
              ${escapeHtml(m.role)}
            </span>
          </td>
          <td class="font-mono" style="color:var(--muted)">${escapeHtml(m.invite_key_code || "—")}</td>
          <td style="color:var(--muted)">${escapeHtml(formatDate(m.created_at))}</td>
          <td>
            ${
              m.is_banned
                ? `<span class="badge badge-rose font-mono">Banned</span>`
                : `<span class="badge badge-emerald font-mono">Active</span>`
            }
          </td>
          <td style="text-align:right">
            <button type="button" class="btn btn-secondary btn-xs" data-role-user="${escapeHtml(m.id)}" ${
              locked ? "disabled" : ""
            } title="${isProtected ? "Protected root admin" : ""}">
              ${m.role === "admin" ? "Demote" : "Make Admin"}
            </button>
            <button type="button" class="btn ${m.is_banned ? "btn-secondary" : "btn-danger"} btn-xs" data-ban-user="${escapeHtml(m.id)}" ${
              locked ? "disabled" : ""
            } title="${isProtected ? "Protected root admin" : ""}">
              ${m.is_banned ? "Unban" : "Ban"}
            </button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-ban-user]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-ban-user");
        const member = state.adminMembers.find((m) => m.id === id);
        if (!member) return;
        if (member.is_protected) {
          return toast("error", "Action blocked", "Protected root admin cannot be banned.");
        }
        const nextBanned = !member.is_banned;
        if (HAS_SUPABASE) {
          const { error } = await supabase.rpc("admin_update_user", {
            p_user_id: id,
            p_is_banned: nextBanned,
            p_role: member.role,
          });
          if (error) return toast("error", "Action failed", error.message);
        } else {
          const db = await getLocalDb();
          const target = db.users.find((u) => u.id === id);
          if (!target || target.is_protected) {
            return toast("error", "Action blocked", "Protected root admin cannot be banned.");
          }
          target.is_banned = nextBanned;
          saveLocalDb(db);
        }
        toast("info", nextBanned ? `Banned ${member.username}` : `Unbanned ${member.username}`);
        loadAdminPanel();
      })
    );

    tbody.querySelectorAll("[data-role-user]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-role-user");
        const member = state.adminMembers.find((m) => m.id === id);
        if (!member) return;
        if (member.is_protected) {
          return toast("error", "Action blocked", "Protected root admin cannot be demoted.");
        }
        const nextRole = member.role === "admin" ? "member" : "admin";
        if (HAS_SUPABASE) {
          const { error } = await supabase.rpc("admin_update_user", {
            p_user_id: id,
            p_is_banned: member.is_banned,
            p_role: nextRole,
          });
          if (error) return toast("error", "Role update failed", error.message);
        } else {
          const db = await getLocalDb();
          const target = db.users.find((u) => u.id === id);
          if (!target || target.is_protected) {
            return toast("error", "Action blocked", "Protected root admin cannot be demoted.");
          }
          target.role = nextRole;
          saveLocalDb(db);
        }
        toast("success", `Updated ${member.username}`, `Role set to ${nextRole}`);
        loadAdminPanel();
      })
    );
  }

  // =========================================================================
  // Modals (Auth & Tool Editor)
  // =========================================================================
  function openAuthModal(mode) {
    state.authMode = mode;
    $("auth-eyebrow").textContent = mode === "login" ? "Member Access" : "Invite Redemption";
    $("auth-title").textContent =
      mode === "login" ? "Sign in to Cosmo Private" : "Claim your invite key";
    $("auth-invite-group").classList.toggle("hidden", mode === "login");
    $("auth-invite-key").required = mode === "signup";
    $("auth-submit-btn").textContent =
      mode === "login" ? "Authenticate" : "Create Account & Enter";
    $("auth-switch-hint").textContent =
      mode === "login" ? "Have an invite key?" : "Already a member?";
    $("btn-switch-auth").textContent = mode === "login" ? "Redeem Invite" : "Sign In";
    $("key-verify-feedback").classList.add("hidden");
    $("auth-password").value = "";
    $("auth-modal").classList.remove("hidden");
    $("auth-username").focus();
  }

  function closeAuthModal() {
    $("auth-modal").classList.add("hidden");
  }

  function setToolSourceMode(mode) {
    state.toolSourceMode = mode;
    $("src-mode-upload").className = `btn btn-xs ${mode === "upload" ? "btn-primary" : "btn-secondary"}`;
    $("src-mode-url").className = `btn btn-xs ${mode === "url" ? "btn-primary" : "btn-secondary"}`;
    $("tool-upload-wrap").classList.toggle("hidden", mode !== "upload");
    $("tool-url-wrap").classList.toggle("hidden", mode !== "url");
  }

  function openToolModal(tool) {
    $("tool-edit-id").value = tool ? tool.id : "";
    $("tool-modal-title").textContent = tool ? `Edit ${tool.name}` : "Publish New Utility";
    $("tool-name").value = tool ? tool.name : "";
    $("tool-version").value = tool ? tool.version : "v1.0.0";
    $("tool-category").value = tool ? tool.category : "Automation";
    $("tool-icon").value = tool ? tool.icon : "crosshair";
    $("tool-status").value = tool ? tool.status : "working";
    $("tool-description").value = tool ? tool.description : "";
    $("tool-file").value = "";
    $("tool-external-url").value = tool?.storage_type === "external" ? tool.storage_path : "";
    $("tool-filename").value = tool ? tool.original_filename : "";
    $("tool-size-label").value = tool ? tool.file_size_label : "";

    const curFile = $("tool-current-file");
    if (tool) {
      curFile.textContent = `Current payload: ${tool.original_filename} (${tool.file_size_label})`;
      curFile.classList.remove("hidden");
    } else {
      curFile.classList.add("hidden");
    }

    setToolSourceMode(tool?.storage_type === "external" ? "url" : "upload");
    $("tool-modal").classList.remove("hidden");
  }

  function closeToolModal() {
    $("tool-modal").classList.add("hidden");
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  function bindEvents() {
    $("btn-open-login").addEventListener("click", () => openAuthModal("login"));
    $("btn-open-signup").addEventListener("click", () => openAuthModal("signup"));
    $("btn-close-auth").addEventListener("click", closeAuthModal);
    $("auth-modal").addEventListener("mousedown", (e) => {
      if (e.target === $("auth-modal")) closeAuthModal();
    });

    $("btn-switch-auth").addEventListener("click", () =>
      openAuthModal(state.authMode === "login" ? "signup" : "login")
    );

    $("btn-toggle-pass").addEventListener("click", () => {
      const inp = $("auth-password");
      inp.type = inp.type === "password" ? "text" : "password";
    });

    $("btn-verify-key").addEventListener("click", async () => {
      if (!checkClientRateLimit()) return;
      const code = $("auth-invite-key").value;
      const res = await validateInviteKey(code);
      const fb = $("key-verify-feedback");
      fb.classList.remove("hidden");
      if (res.valid) {
        const msg =
          res.type === "single-use"
            ? "Valid single-use invite key"
            : `Valid multi-use key (${res.remainingUses} slots left)`;
        fb.style.color = "#22d3ee";
        fb.textContent = msg;
        toast("success", "Invite key verified", msg);
      } else {
        fb.style.color = "#fb7185";
        fb.textContent = res.error;
        toast("error", "Key validation failed", res.error);
      }
    });

    $("auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!checkClientRateLimit()) return;
      const username = $("auth-username").value;
      const password = $("auth-password").value;
      const inviteKey = $("auth-invite-key").value;
      const btn = $("auth-submit-btn");
      btn.disabled = true;

      try {
        const user =
          state.authMode === "login"
            ? await loginUser(username, password)
            : await registerUser(username, password, inviteKey);
        state.user = user;
        closeAuthModal();
        toast("success", `Welcome, ${user.username}`, "Entering Cosmo Private...");
        await loadDashboard();
      } catch (err) {
        toast("error", "Authentication failed", err.message);
      } finally {
        btn.disabled = false;
      }
    });

    // Dashboard controls
    $("dash-search").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderToolsGrid();
    });

    $("btn-refresh-tools").addEventListener("click", loadDashboard);
    $("btn-logout").addEventListener("click", logoutUser);
    $("btn-admin-logout").addEventListener("click", logoutUser);
    $("btn-go-admin").addEventListener("click", loadAdminPanel);
    $("btn-back-dashboard").addEventListener("click", loadDashboard);

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && state.user) {
        e.preventDefault();
        $("dash-search").focus();
        $("dash-search").select();
      } else if (e.key === "Escape") {
        closeAuthModal();
        closeToolModal();
      }
    });

    // Admin tabs
    document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setAdminTab(btn.getAttribute("data-admin-tab")));
    });

    $("key-mode").addEventListener("change", (e) => {
      $("key-max-uses-wrap").classList.toggle("hidden", e.target.value !== "multi");
    });

    $("form-generate-key").addEventListener("submit", async (e) => {
      e.preventDefault();
      const isMulti = $("key-mode").value === "multi";
      const maxUses = isMulti ? Math.max(2, Number($("key-max-uses").value) || 2) : 1;
      const customCode = $("key-custom-code").value.trim().toUpperCase();
      const note = $("key-note").value.trim();

      let generatedCode = customCode || generateCosmoCode();

      if (HAS_SUPABASE) {
        const { data, error } = await supabase.rpc("admin_generate_key", {
          p_code: generatedCode,
          p_max_uses: maxUses,
          p_note: note,
        });
        if (error) return toast("error", "Key creation failed", error.message);
        generatedCode = data.code;
      } else {
        const db = await getLocalDb();
        if (db.invite_keys.some((k) => k.code === generatedCode)) {
          return toast("error", "Duplicate key", "That key code already exists.");
        }
        db.invite_keys.unshift({
          id: randomId(),
          code: generatedCode,
          max_uses: maxUses,
          uses_count: 0,
          is_revoked: false,
          note,
          created_at: new Date().toISOString(),
          claims: [],
        });
        saveLocalDb(db);
      }

      $("key-custom-code").value = "";
      $("key-note").value = "";
      try {
        await navigator.clipboard.writeText(generatedCode);
        toast("success", `Generated ${generatedCode}`, "Copied to clipboard.");
      } catch {
        toast("success", `Generated ${generatedCode}`, "Ready to share.");
      }
      loadAdminPanel();
    });

    // Admin Add Vouch (zero origin leaked to non-admins)
    $("form-add-vouch").addEventListener("submit", async (e) => {
      e.preventDefault();
      const displayUsername = $("vouch-username").value.trim();
      const roleLabel = $("vouch-role").value.trim() || "Member";
      const quote = $("vouch-quote").value.trim();
      const stars = Math.max(1, Math.min(5, Number(state.vouchStars) || 5));

      if (!displayUsername || !quote) {
        return toast("error", "Missing fields", "Enter a username and vouch message.");
      }

      if (HAS_SUPABASE) {
        const { error } = await supabase.from("vouches").insert([
          {
            display_username: displayUsername,
            role_label: roleLabel,
            quote,
            stars,
          },
        ]);
        if (error) return toast("error", "Failed to add vouch", error.message);
      } else {
        const db = await getLocalDb();
        db.vouches = db.vouches || [];
        db.vouches.unshift({
          id: randomId(),
          display_username: displayUsername,
          role_label: roleLabel,
          quote,
          stars,
          created_at: new Date().toISOString(),
        });
        saveLocalDb(db);
      }

      $("vouch-username").value = "";
      $("vouch-quote").value = "";
      state.vouchStars = 5;
      toast("success", "Vouch published", `Displayed under ${displayUsername}.`);
      await loadPublicVouches();
      loadAdminPanel();
    });

    // Tool Modal
    $("btn-open-add-tool").addEventListener("click", () => openToolModal(null));
    $("btn-close-tool-modal").addEventListener("click", closeToolModal);
    $("btn-cancel-tool-modal").addEventListener("click", closeToolModal);
    $("tool-modal").addEventListener("mousedown", (e) => {
      if (e.target === $("tool-modal")) closeToolModal();
    });
    $("src-mode-upload").addEventListener("click", () => setToolSourceMode("upload"));
    $("src-mode-url").addEventListener("click", () => setToolSourceMode("url"));

    $("tool-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const editId = $("tool-edit-id").value;
      const name = $("tool-name").value.trim();
      const version = $("tool-version").value.trim();
      const category = $("tool-category").value;
      const icon = $("tool-icon").value;
      const status = $("tool-status").value;
      const description = $("tool-description").value.trim();
      const file = $("tool-file").files[0] || null;
      const extUrl = $("tool-external-url").value.trim();
      const customFilename = $("tool-filename").value.trim();
      const customSize = $("tool-size-label").value.trim();

      if (!editId && state.toolSourceMode === "upload" && !file) {
        return toast("error", "File required", "Select an .exe or archive file.");
      }
      if (!editId && state.toolSourceMode === "url" && !extUrl) {
        return toast("error", "URL required", "Provide a storage URL.");
      }

      const now = new Date().toISOString();
      const existing = editId ? state.adminTools.find((t) => t.id === editId) : null;

      let storageType = existing ? existing.storage_type : "demo";
      let storagePath = existing ? existing.storage_path : "";
      let originalFilename = existing ? existing.original_filename : `${name.replace(/\s+/g, "_")}.exe`;
      let fileFormat = existing ? existing.file_format : ".exe";
      let fileSizeLabel = existing ? existing.file_size_label : customSize || "1.0 MB";
      let localBase64 = existing?.local_base64 || "";

      if (state.toolSourceMode === "upload" && file) {
        originalFilename = file.name;
        const dotIdx = file.name.lastIndexOf(".");
        fileFormat = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : ".exe";
        fileSizeLabel = formatBytes(file.size);

        if (HAS_SUPABASE) {
          const objectPath = `${randomId()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
          const { error: upErr } = await supabase.storage
            .from(STORAGE_BUCKET)
            .upload(objectPath, file, { upsert: false });
          if (upErr) return toast("error", "Upload failed", upErr.message);
          storageType = "bucket";
          storagePath = objectPath;
        } else {
          storageType = "local";
          if (file.size <= 1500000) {
            const buf = new Uint8Array(await file.arrayBuffer());
            let bin = "";
            for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
            localBase64 = btoa(bin);
          }
        }
      } else if (state.toolSourceMode === "url" && extUrl) {
        storageType = "external";
        storagePath = extUrl;
        originalFilename = customFilename || originalFilename;
        const dotIdx = originalFilename.lastIndexOf(".");
        fileFormat = dotIdx >= 0 ? originalFilename.slice(dotIdx).toLowerCase() : ".exe";
        fileSizeLabel = customSize || fileSizeLabel;
      }

      const payload = {
        name,
        version,
        category,
        icon,
        status,
        description,
        storage_type: storageType,
        storage_path: storagePath,
        original_filename: originalFilename,
        file_format: fileFormat,
        file_size_label: fileSizeLabel,
        updated_at: now,
      };

      if (HAS_SUPABASE) {
        if (editId) {
          const { error } = await supabase.from("tools").update(payload).eq("id", editId);
          if (error) return toast("error", "Update failed", error.message);
        } else {
          const { error } = await supabase
            .from("tools")
            .insert([{ ...payload, download_count: 0 }]);
          if (error) return toast("error", "Publish failed", error.message);
        }
      } else {
        const db = await getLocalDb();
        if (editId) {
          const idx = db.tools.findIndex((t) => t.id === editId);
          if (idx >= 0) {
            db.tools[idx] = { ...db.tools[idx], ...payload, local_base64: localBase64 };
          }
        } else {
          db.tools.unshift({
            id: randomId(),
            ...payload,
            local_base64: localBase64,
            download_count: 0,
          });
        }
        saveLocalDb(db);
      }

      closeToolModal();
      toast("success", editId ? `Updated ${name}` : `Published ${name}`);
      loadAdminPanel();
    });
  }

  // =========================================================================
  // Boot
  // =========================================================================
  async function init() {
    bindEvents();
    refreshIcons();
    await loadPublicVouches();
    const user = await restoreSession();
    if (user) {
      state.user = user;
      await loadDashboard();
    } else {
      showView("gateway");
    }
  }

  init();
})();
