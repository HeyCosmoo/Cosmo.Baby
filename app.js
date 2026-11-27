/* Cosmo Private — Production Client (Supabase RLS + Private Storage) */
(function () {
  "use strict";

  const cfg = window.COSMO_CONFIG || {};
  const SUPABASE_URL = String(cfg.SUPABASE_URL || "").replace(/\/+$/, "");
  const SUPABASE_KEY = String(cfg.SUPABASE_ANON_KEY || "").trim();
  const STORAGE_BUCKET = cfg.STORAGE_BUCKET || "cosmo-tools";

  const supabase =
    SUPABASE_URL && SUPABASE_KEY && window.supabase
      ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
      : null;

  const state = {
    user: null,
    authMode: "login",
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
    imageSourceMode: "upload",
    removeExistingImage: false,
    rateLimit: { attempts: [], blockedUntil: 0 },
  };

  const CATEGORIES = ["All", "Automation", "Performance", "Utilities"];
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

  function generateCosmoCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const seg = (len) =>
      Array.from(crypto.getRandomValues(new Uint8Array(len)))
        .map((b) => chars[b % chars.length])
        .join("");
    return `COSMO-${seg(4)}-${seg(4)}`;
  }

  function randomId() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function toSyntheticEmail(username) {
    return `${username.trim().toLowerCase()}@cosmo.private.local`;
  }

  function requireBackend() {
    if (!supabase) {
      throw new Error("Backend service is not configured.");
    }
  }

  // =========================================================================
  // Public Vouches Showcase
  // =========================================================================
  async function loadPublicVouches() {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("vouches")
      .select("id, display_username, role_label, quote, stars, created_at")
      .order("created_at", { ascending: false })
      .limit(9);
    if (!error && Array.isArray(data)) {
      state.vouches = data;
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
  // Auth Operations (Supabase Only)
  // =========================================================================
  async function restoreSession() {
    if (!supabase) return null;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data?.session) return null;
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("id, username, role, is_banned")
        .eq("id", data.session.user.id)
        .single();

      if (error) {
        // Only force sign-out if profile truly doesn't exist; preserve session on transient network glitches
        if (error.code === "PGRST116") {
          await supabase.auth.signOut();
        } else {
          toast("error", "Session check failed", error.message);
        }
        return null;
      }

      if (!profile || profile.is_banned) {
        await supabase.auth.signOut();
        return null;
      }
      return { id: profile.id, username: profile.username, role: profile.role };
    } catch {
      return null;
    }
  }

  async function validateInviteKey(codeRaw) {
    requireBackend();
    const code = codeRaw.trim().toUpperCase();
    if (code.length < 6) {
      return { valid: false, error: "Invalid invite key format." };
    }
    const { data, error } = await supabase.rpc("validate_invite_key", { p_code: code });
    if (error) return { valid: false, error: error.message };
    return data;
  }

  async function loginUser(username, password) {
    requireBackend();
    const cleanName = username.trim();
    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(cleanName)) {
      throw new Error("Invalid username or password.");
    }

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

  async function registerUser(username, password, inviteKeyRaw) {
    requireBackend();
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

  async function logoutUser() {
    if (supabase) {
      await supabase.auth.signOut();
    }
    state.user = null;
    state.tools = [];
    state.searchQuery = "";
    state.activeCategory = "All";
    state.adminKeys = [];
    state.adminTools = [];
    state.adminVouches = [];
    state.adminMembers = [];
    if (window.location.hash) {
      history.replaceState(null, "", window.location.pathname);
    }
    $("app-shell").innerHTML = "";
    $("app-shell").classList.add("hidden");
    $("view-gateway").classList.remove("hidden");
    await loadPublicVouches();
    toast("info", "Signed out", "Session closed.");
  }

  // =========================================================================
  // Dynamic Authenticated View Mounting
  // =========================================================================
  function mountDashboardShell() {
    $("view-gateway").classList.add("hidden");
    const shell = $("app-shell");
    shell.classList.remove("hidden");

    const isAdmin = state.user && state.user.role === "admin";
    shell.innerHTML = `
      <header class="topbar">
        <div class="container">
          <div class="topbar-main">
            <a href="#dashboard" class="brand-row" style="text-decoration:none;color:inherit">
              <div class="brand-icon sm">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
                  <path d="M12 2.75L20 7.375V16.625L12 21.25L4 16.625V7.375L12 2.75Z" stroke="#A78BFA" stroke-width="1.65" stroke-linejoin="round"/>
                  <circle cx="12" cy="12" r="2.6" fill="#E4E4E7"/>
                </svg>
              </div>
              <span class="brand-title sm">Cosmo Private</span>
            </a>

            <div class="search-box">
              <i data-lucide="search" class="input-icon" style="width:15px;height:15px;top:50%;transform:translateY(-50%)"></i>
              <input id="dash-search" type="text" class="search-input" value="${escapeHtml(state.searchQuery)}" placeholder="Search utilities, builds, packages..." autocomplete="off"/>
              <kbd class="kbd-hint font-mono">Ctrl+K</kbd>
            </div>

            <div class="topbar-actions">
              ${
                isAdmin
                  ? `<button id="btn-go-admin" type="button" class="btn btn-accent btn-sm">
                       <i data-lucide="shield" style="width:14px;height:14px"></i>
                       <span>Admin Panel</span>
                     </button>`
                  : ""
              }
              <div class="user-pill">
                <span class="dot-cyan"></span>
                <span>${escapeHtml(state.user.username)}</span>
                ${isAdmin ? `<span class="role-tag font-mono">admin</span>` : ""}
              </div>
              <button id="btn-logout" type="button" class="btn btn-secondary btn-sm">
                <i data-lucide="log-out" style="width:14px;height:14px"></i>
                <span>Logout</span>
              </button>
            </div>
          </div>

          <div class="filter-bar">
            <div id="category-pills" class="pill-group"></div>
            <div style="display:flex;align-items:center;gap:8px;flex:1;justify-content:flex-end">
              <div class="mobile-search">
                <i data-lucide="search" class="input-icon" style="width:14px;height:14px;top:50%;transform:translateY(-50%)"></i>
                <input id="dash-search-mobile" type="text" class="input with-icon" style="padding-top:6px;padding-bottom:6px;font-size:12px" value="${escapeHtml(state.searchQuery)}" placeholder="Search releases..." autocomplete="off"/>
              </div>
              <button id="btn-refresh-tools" type="button" class="btn btn-secondary btn-xs" style="flex-shrink:0">
                <i data-lucide="refresh-cw" style="width:13px;height:13px"></i>
                <span>Refresh</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main class="container page-body">
        <div class="section-header">
          <div>
            <p class="eyebrow font-mono">Verified Member Vault</p>
            <h1 class="page-title">Cosmo Private Releases</h1>
          </div>
          <span id="tools-counter" class="font-mono" style="font-size:12px;color:var(--subtle)">SYNCING VAULT...</span>
        </div>
        <div id="tools-grid" class="tools-grid"></div>
      </main>

      <!-- RELEASE DETAILS & PREVIEW MODAL -->
      <div id="tool-detail-modal" class="modal-backdrop hidden">
        <div class="modal-card wide animate-in" role="dialog" aria-modal="true">
          <div class="modal-header">
            <div style="display:flex;align-items:center;gap:12px;min-width:0">
              <div id="detail-icon-box" class="tool-icon-box"></div>
              <div style="min-width:0">
                <p id="detail-category" class="eyebrow font-mono">Category</p>
                <h2 id="detail-title" class="modal-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"></h2>
              </div>
            </div>
            <button id="btn-close-detail-modal" type="button" class="icon-btn" aria-label="Close">
              <i data-lucide="x" style="width:16px;height:16px"></i>
            </button>
          </div>

          <div id="detail-image-box" class="detail-image-box hidden">
            <img id="detail-image" alt="Release preview" />
          </div>

          <div id="detail-description" class="detail-description"></div>

          <div class="tool-meta-wrap" style="margin-top:16px">
            <div id="detail-meta-top" class="tool-meta-row font-mono"></div>
            <div id="detail-meta-bottom" class="tool-meta-row" style="color:var(--subtle)"></div>
          </div>

          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px">
            <button id="btn-detail-close-footer" type="button" class="btn btn-secondary">Close</button>
            <button id="btn-detail-download" type="button" class="btn btn-primary"></button>
          </div>
        </div>
      </div>
    `;

    const syncSearch = (val, sourceId) => {
      state.searchQuery = val;
      if (sourceId !== "dash-search" && $("dash-search")) $("dash-search").value = val;
      if (sourceId !== "dash-search-mobile" && $("dash-search-mobile"))
        $("dash-search-mobile").value = val;
      renderToolsGrid();
    };

    $("dash-search").addEventListener("input", (e) => syncSearch(e.target.value, "dash-search"));
    if ($("dash-search-mobile")) {
      $("dash-search-mobile").addEventListener("input", (e) =>
        syncSearch(e.target.value, "dash-search-mobile")
      );
    }
    $("btn-refresh-tools").addEventListener("click", loadDashboard);
    $("btn-logout").addEventListener("click", logoutUser);
    if ($("btn-go-admin")) {
      $("btn-go-admin").addEventListener("click", loadAdminPanel);
    }
    $("btn-close-detail-modal").addEventListener("click", closeDetailModal);
    $("btn-detail-close-footer").addEventListener("click", closeDetailModal);
    $("tool-detail-modal").addEventListener("mousedown", (e) => {
      if (e.target === $("tool-detail-modal")) closeDetailModal();
    });
    refreshIcons();
  }

  function closeDetailModal() {
    const modal = $("tool-detail-modal");
    if (modal) modal.classList.add("hidden");
  }

  function openDetailModal(tool) {
    if (!tool) return;
    const isMaint = tool.status === "maintenance";
    $("detail-icon-box").innerHTML = `<i data-lucide="${escapeHtml(tool.icon || "cpu")}" style="width:18px;height:18px"></i>`;
    $("detail-category").textContent = tool.category;
    $("detail-title").innerHTML = `<span>${escapeHtml(tool.name)}</span><span class="version-badge font-mono">${escapeHtml(tool.version)}</span>`;

    const imgBox = $("detail-image-box");
    const imgEl = $("detail-image");
    if (tool._imageUrl) {
      imgEl.src = tool._imageUrl;
      imgBox.classList.remove("hidden");
    } else {
      imgEl.removeAttribute("src");
      imgBox.classList.add("hidden");
    }

    $("detail-description").textContent = tool.description || "";
    $("detail-meta-top").innerHTML = `
      <div class="meta-pair">
        <span class="meta-item"><i data-lucide="file-code-2" style="width:13px;height:13px"></i>${escapeHtml(tool.file_format)}</span>
        <span class="meta-item"><i data-lucide="hard-drive" style="width:13px;height:13px"></i>${escapeHtml(tool.file_size_label)}</span>
      </div>
      <span class="status-pill ${isMaint ? "status-maintenance" : "status-working"}">
        <span class="status-dot"></span>${isMaint ? "Maintenance" : "Verified / Working"}
      </span>
    `;
    $("detail-meta-bottom").innerHTML = `
      <span class="meta-item"><i data-lucide="calendar" style="width:12px;height:12px"></i>Updated ${escapeHtml(formatDate(tool.updated_at))}</span>
      <span class="font-mono">${Number(tool.download_count || 0)} downloads</span>
    `;

    const dlBtn = $("btn-detail-download");
    dlBtn.className = `btn ${isMaint ? "btn-secondary" : "btn-primary"}`;
    dlBtn.disabled = isMaint;
    dlBtn.innerHTML = `<i data-lucide="${isMaint ? "wrench" : "download"}" style="width:14px;height:14px"></i><span>${
      isMaint ? "Under Maintenance" : `Download ${escapeHtml(tool.file_format)}`
    }</span>`;
    dlBtn.onclick = () => handleToolDownload(tool, dlBtn);

    $("tool-detail-modal").classList.remove("hidden");
    refreshIcons();
  }

  async function resolveToolImages(tools) {
    if (!supabase || !Array.isArray(tools) || tools.length === 0) return tools;
    const bucketPaths = [];
    for (const t of tools) {
      if (t.image_type === "external" && t.image_path) {
        t._imageUrl = t.image_path;
      } else if (t.image_type === "bucket" && t.image_path) {
        bucketPaths.push(t.image_path);
      } else {
        t._imageUrl = "";
      }
    }

    if (bucketPaths.length > 0) {
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrls(bucketPaths, 3600);
      if (!error && Array.isArray(data)) {
        const urlMap = new Map();
        for (const item of data) {
          if (item.path && item.signedUrl) {
            urlMap.set(item.path, item.signedUrl);
          }
        }
        for (const t of tools) {
          if (t.image_type === "bucket" && t.image_path) {
            t._imageUrl = urlMap.get(t.image_path) || "";
          }
        }
      }
    }
    return tools;
  }

  function renderToolSkeletons() {
    const grid = $("tools-grid");
    if (!grid) return;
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

    const el = $("category-pills");
    if (!el) return;
    el.innerHTML = CATEGORIES.map((cat) => {
      const active = state.activeCategory === cat;
      return `
        <button type="button" class="filter-pill ${active ? "active" : ""}" data-cat="${cat}">
          <span>${cat}</span>
          <span class="font-mono" style="font-size:11px;opacity:0.7">${counts[cat] ?? 0}</span>
        </button>`;
    }).join("");

    el.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeCategory = btn.getAttribute("data-cat");
        renderCategoryPills();
        renderToolsGrid();
      });
    });
  }

  function renderToolsGrid() {
    const grid = $("tools-grid");
    if (!grid) return;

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
        const previewHtml = tool._imageUrl
          ? `<div class="tool-preview-wrap" data-detail-id="${escapeHtml(tool.id)}" title="View full preview & description">
               <img class="tool-preview-img" src="${escapeHtml(tool._imageUrl)}" alt="${escapeHtml(tool.name)} preview" loading="lazy" />
               <span class="tool-preview-badge font-mono">
                 <i data-lucide="maximize-2" style="width:11px;height:11px"></i>
                 Preview
               </span>
             </div>`
          : "";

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
            ${previewHtml}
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

            <div class="tool-card-actions">
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                data-detail-id="${escapeHtml(tool.id)}"
                title="View details & preview"
              >
                <i data-lucide="info" style="width:14px;height:14px"></i>
                <span>Details</span>
              </button>
              <button
                type="button"
                class="btn ${isMaint ? "btn-secondary" : "btn-primary"}"
                style="flex:1"
                data-download-id="${escapeHtml(tool.id)}"
                ${isMaint ? "disabled" : ""}
              >
                <i data-lucide="${isMaint ? "wrench" : "download"}" style="width:14px;height:14px"></i>
                <span>${isMaint ? "Under Maintenance" : `Download ${escapeHtml(tool.file_format)}`}</span>
              </button>
            </div>
          </div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll("[data-detail-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.getAttribute("data-detail-id");
        const tool = state.tools.find((t) => t.id === id);
        if (tool) openDetailModal(tool);
      });
    });

    grid.querySelectorAll("[data-download-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-download-id");
        const tool = state.tools.find((t) => t.id === id);
        if (tool) handleToolDownload(tool, btn);
      });
    });

    refreshIcons();
  }

  async function loadDashboard() {
    if (!state.user) return;
    history.replaceState(null, "", "#dashboard");
    mountDashboardShell();
    renderToolSkeletons();

    const { data, error } = await supabase
      .from("tools")
      .select("*")
      .order("updated_at", { ascending: false });

    if (error) {
      toast("error", "Unable to fetch releases", error.message);
      state.tools = [];
    } else {
      state.tools = await resolveToolImages(data || []);
    }

    renderCategoryPills();
    renderToolsGrid();
  }

  async function handleToolDownload(tool, btnEl) {
    if (tool.status === "maintenance") {
      toast("info", `${tool.name} is updating`, "Paused for maintenance by an administrator.");
      return;
    }

    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerHTML = `<span class="boot-spinner" style="width:14px;height:14px;border-width:2px;border-color:rgba(0,0,0,0.2);border-top-color:#09090b"></span><span>Authorizing...</span>`;
    }

    try {
      const { error: incErr } = await supabase.rpc("increment_tool_download", {
        p_tool_id: tool.id,
      });
      if (incErr) throw new Error(incErr.message);

      if (tool.storage_type === "external") {
        window.open(tool.storage_path, "_blank", "noopener,noreferrer");
      } else if (tool.storage_type === "bucket" && tool.storage_path) {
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
      } else {
        throw new Error("No binary uploaded for this release yet. Upload one in Admin Panel.");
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
      renderToolsGrid();
    }
  }

  // =========================================================================
  // Dynamic Admin Control Panel Mounting
  // =========================================================================
  function mountAdminShell() {
    $("view-gateway").classList.add("hidden");
    const shell = $("app-shell");
    shell.classList.remove("hidden");

    shell.innerHTML = `
      <header class="topbar">
        <div class="container">
          <div class="topbar-main">
            <div class="brand-row">
              <div class="brand-icon sm">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
                  <path d="M12 2.75L20 7.375V16.625L12 21.25L4 16.625V7.375L12 2.75Z" stroke="#A78BFA" stroke-width="1.65" stroke-linejoin="round"/>
                  <circle cx="12" cy="12" r="2.6" fill="#E4E4E7"/>
                </svg>
              </div>
              <span class="brand-title sm">Cosmo Private</span>
              <span class="badge badge-violet font-mono">ADMIN CONTROL</span>
            </div>

            <div class="topbar-actions">
              <button id="btn-back-dashboard" type="button" class="btn btn-secondary btn-sm">
                <i data-lucide="arrow-left" style="width:14px;height:14px"></i>
                <span>Member Hub</span>
              </button>
              <button id="btn-admin-logout" type="button" class="btn btn-secondary btn-sm">
                <i data-lucide="log-out" style="width:14px;height:14px"></i>
                <span>Logout</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main class="container page-body">
        <div class="section-header">
          <div>
            <p class="eyebrow font-mono">Signed in as ${escapeHtml(state.user.username)}</p>
            <h1 class="page-title">Admin Control Panel</h1>
          </div>

          <div class="tabs">
            <button type="button" class="tab-btn ${state.adminTab === "keys" ? "active" : ""}" data-admin-tab="keys">
              <i data-lucide="key-round" style="width:14px;height:14px"></i>
              <span id="tab-label-keys">Invite Keys</span>
            </button>
            <button type="button" class="tab-btn ${state.adminTab === "tools" ? "active" : ""}" data-admin-tab="tools">
              <i data-lucide="wrench" style="width:14px;height:14px"></i>
              <span id="tab-label-tools">Tool Manager</span>
            </button>
            <button type="button" class="tab-btn ${state.adminTab === "vouches" ? "active" : ""}" data-admin-tab="vouches">
              <i data-lucide="star" style="width:14px;height:14px"></i>
              <span id="tab-label-vouches">Vouches</span>
            </button>
            <button type="button" class="tab-btn ${state.adminTab === "members" ? "active" : ""}" data-admin-tab="members">
              <i data-lucide="users" style="width:14px;height:14px"></i>
              <span id="tab-label-members">Members</span>
            </button>
          </div>
        </div>

        <section id="admin-tab-keys" class="${state.adminTab === "keys" ? "" : "hidden"}">
          <form id="form-generate-key" class="panel-card">
            <div class="form-grid">
              <div>
                <label class="field-label">Key Type</label>
                <select id="key-mode" class="select">
                  <option value="single">Single-Use (1 claim)</option>
                  <option value="multi">Multi-Use (custom slots)</option>
                </select>
              </div>
              <div id="key-max-uses-wrap" class="hidden">
                <label class="field-label">Max Uses</label>
                <input id="key-max-uses" type="number" min="2" max="100" value="5" class="input font-mono"/>
              </div>
              <div>
                <label class="field-label">Custom Code (optional)</label>
                <input id="key-custom-code" type="text" placeholder="COSMO-XXXX-XXXX" class="input font-mono" style="text-transform:uppercase"/>
              </div>
              <div>
                <label class="field-label">Note (optional)</label>
                <input id="key-note" type="text" placeholder="e.g. Private invite" class="input"/>
              </div>
              <div>
                <button type="submit" class="btn btn-primary" style="width:100%">
                  <i data-lucide="plus" style="width:15px;height:15px"></i>
                  <span>Generate Key</span>
                </button>
              </div>
            </div>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invite Key</th>
                  <th>Usage</th>
                  <th>Status</th>
                  <th>Claimed By</th>
                  <th>Note</th>
                  <th style="text-align:right">Actions</th>
                </tr>
              </thead>
              <tbody id="admin-keys-tbody"></tbody>
            </table>
          </div>
        </section>

        <section id="admin-tab-tools" class="${state.adminTab === "tools" ? "" : "hidden"}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px">
            <p style="margin:0;font-size:12px;color:var(--muted)">
              Upload <code>.exe</code> binaries to private storage or attach secure URLs. Toggle maintenance anytime.
            </p>
            <button id="btn-open-add-tool" type="button" class="btn btn-primary btn-sm">
              <i data-lucide="plus" style="width:14px;height:14px"></i>
              <span>Add Utility</span>
            </button>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Utility</th>
                  <th>Version</th>
                  <th>Category</th>
                  <th>Payload</th>
                  <th>Downloads</th>
                  <th>Status</th>
                  <th style="text-align:right">Actions</th>
                </tr>
              </thead>
              <tbody id="admin-tools-tbody"></tbody>
            </table>
          </div>
        </section>

        <section id="admin-tab-vouches" class="${state.adminTab === "vouches" ? "" : "hidden"}">
          <form id="form-add-vouch" class="panel-card">
            <div style="margin-bottom:14px">
              <p style="margin:0;font-size:13px;font-weight:600">Publish Vouch</p>
              <p style="margin:2px 0 0;font-size:12px;color:var(--muted)">
                Appears publicly on the main page under the specified username—other users cannot see who posted it.
              </p>
            </div>
            <div class="grid-3" style="margin-bottom:12px">
              <div>
                <label class="field-label">Username</label>
                <input id="vouch-username" type="text" required placeholder="e.g. flacis" class="input"/>
              </div>
              <div>
                <label class="field-label">Badge / Role Label</label>
                <input id="vouch-role" type="text" value="Buyer" placeholder="e.g. Buyer, Member" class="input"/>
              </div>
              <div>
                <label class="field-label">Star Rating</label>
                <div id="vouch-star-picker" class="star-picker"></div>
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end">
              <div style="flex:1;min-width:240px">
                <label class="field-label">Vouch Message</label>
                <input id="vouch-quote" type="text" required maxlength="200" placeholder="fast and easy, very good and trusted" class="input"/>
              </div>
              <button type="submit" class="btn btn-primary">
                <i data-lucide="plus" style="width:15px;height:15px"></i>
                <span>Add Vouch</span>
              </button>
            </div>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Label</th>
                  <th>Rating</th>
                  <th>Vouch</th>
                  <th style="text-align:right">Actions</th>
                </tr>
              </thead>
              <tbody id="admin-vouches-tbody"></tbody>
            </table>
          </div>
        </section>

        <section id="admin-tab-members" class="${state.adminTab === "members" ? "" : "hidden"}">
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Role</th>
                  <th>Invite Key</th>
                  <th>Joined</th>
                  <th>Status</th>
                  <th style="text-align:right">Actions</th>
                </tr>
              </thead>
              <tbody id="admin-members-tbody"></tbody>
            </table>
          </div>
        </section>
      </main>

      <!-- ADD / EDIT TOOL MODAL -->
      <div id="tool-modal" class="modal-backdrop hidden">
        <div class="modal-card wide animate-in" role="dialog" aria-modal="true">
          <div class="modal-header">
            <div>
              <p class="eyebrow font-mono">Tool Manager</p>
              <h2 id="tool-modal-title" class="modal-title">Publish New Utility</h2>
            </div>
            <button id="btn-close-tool-modal" type="button" class="icon-btn" aria-label="Close">
              <i data-lucide="x" style="width:16px;height:16px"></i>
            </button>
          </div>
          <form id="tool-form" class="form-stack">
            <input id="tool-edit-id" type="hidden"/>
            <div class="grid-2">
              <div>
                <label class="field-label">Utility Name</label>
                <input id="tool-name" type="text" required placeholder="Utility Name" class="input"/>
              </div>
              <div>
                <label class="field-label">Version</label>
                <input id="tool-version" type="text" required placeholder="v2.4.1" class="input font-mono"/>
              </div>
            </div>
            <div class="grid-3">
              <div>
                <label class="field-label">Category</label>
                <select id="tool-category" class="select">
                  <option value="Automation">Automation</option>
                  <option value="Performance">Performance</option>
                  <option value="Utilities">Utilities</option>
                </select>
              </div>
              <div>
                <label class="field-label">Icon</label>
                <select id="tool-icon" class="select">
                  <option value="crosshair">Crosshair</option>
                  <option value="zap">Zap</option>
                  <option value="sliders">Sliders</option>
                  <option value="activity">Activity</option>
                  <option value="cpu">CPU</option>
                  <option value="terminal">Terminal</option>
                  <option value="shield">Shield</option>
                </select>
              </div>
              <div>
                <label class="field-label">Status</label>
                <select id="tool-status" class="select">
                  <option value="working">Working</option>
                  <option value="maintenance">Maintenance</option>
                </select>
              </div>
            </div>
            <div>
              <label class="field-label">
                <span>Description</span>
                <span class="font-mono" style="font-size:11px;color:var(--subtle)">Multi-line supported</span>
              </label>
              <textarea id="tool-description" rows="4" maxlength="2000" required placeholder="Describe features, usage instructions, or changelog notes..." class="textarea"></textarea>
            </div>
            <div class="panel-card" style="margin:0;background:var(--bg)">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;gap:8px;flex-wrap:wrap">
                <span style="font-size:12px;font-weight:500">Preview Picture (optional)</span>
                <div style="display:inline-flex;gap:6px">
                  <button id="img-mode-upload" type="button" class="btn btn-primary btn-xs">Upload Image</button>
                  <button id="img-mode-url" type="button" class="btn btn-secondary btn-xs">Image URL</button>
                  <button id="btn-remove-tool-image" type="button" class="btn btn-danger btn-xs hidden">Remove</button>
                </div>
              </div>
              <div id="tool-img-upload-wrap">
                <input id="tool-image-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="input" style="padding:8px"/>
              </div>
              <div id="tool-img-url-wrap" class="hidden">
                <input id="tool-image-url" type="url" placeholder="https://example.com/preview.png" class="input font-mono"/>
              </div>
              <div id="tool-image-preview" class="admin-thumb-preview hidden">
                <img id="tool-image-preview-img" alt="Preview thumbnail"/>
              </div>
            </div>
            <div class="panel-card" style="margin:0;background:var(--bg)">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
                <span style="font-size:12px;font-weight:500">Payload Source</span>
                <div style="display:inline-flex;gap:6px">
                  <button id="src-mode-upload" type="button" class="btn btn-primary btn-xs">Upload File</button>
                  <button id="src-mode-url" type="button" class="btn btn-secondary btn-xs">Storage URL</button>
                </div>
              </div>
              <div id="tool-upload-wrap">
                <input id="tool-file" type="file" accept=".exe,.zip,.rar,.7z,.bat,.ps1,.json,.dll,.bin" class="input" style="padding:8px"/>
                <p id="tool-current-file" class="font-mono hidden" style="margin:6px 0 0;font-size:11px;color:var(--subtle)"></p>
              </div>
              <div id="tool-url-wrap" class="hidden" style="display:flex;flex-direction:column;gap:8px">
                <input id="tool-external-url" type="url" placeholder="https://..." class="input font-mono"/>
                <div class="grid-2">
                  <input id="tool-filename" type="text" placeholder="Filename (e.g. Utility.exe)" class="input font-mono"/>
                  <input id="tool-size-label" type="text" placeholder="Size (e.g. 4.2 MB)" class="input font-mono"/>
                </div>
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:10px">
              <button id="btn-cancel-tool-modal" type="button" class="btn btn-secondary">Cancel</button>
              <button id="btn-save-tool" type="submit" class="btn btn-primary">Save Utility</button>
            </div>
          </form>
        </div>
      </div>
    `;

    $("btn-back-dashboard").addEventListener("click", loadDashboard);
    $("btn-admin-logout").addEventListener("click", logoutUser);
    shell.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setAdminTab(btn.getAttribute("data-admin-tab")));
    });

    $("key-mode").addEventListener("change", (e) => {
      $("key-max-uses-wrap").classList.toggle("hidden", e.target.value !== "multi");
    });

    $("form-generate-key").addEventListener("submit", handleGenerateKey);
    $("form-add-vouch").addEventListener("submit", handleAddVouch);
    $("btn-open-add-tool").addEventListener("click", () => openToolModal(null));
    $("btn-close-tool-modal").addEventListener("click", closeToolModal);
    $("btn-cancel-tool-modal").addEventListener("click", closeToolModal);
    $("tool-modal").addEventListener("mousedown", (e) => {
      if (e.target === $("tool-modal")) closeToolModal();
    });
    $("src-mode-upload").addEventListener("click", () => setToolSourceMode("upload"));
    $("src-mode-url").addEventListener("click", () => setToolSourceMode("url"));
    $("img-mode-upload").addEventListener("click", () => setImageSourceMode("upload"));
    $("img-mode-url").addEventListener("click", () => setImageSourceMode("url"));
    $("btn-remove-tool-image").addEventListener("click", () => {
      state.removeExistingImage = true;
      $("tool-image-file").value = "";
      $("tool-image-url").value = "";
      $("tool-image-preview").classList.add("hidden");
      $("tool-image-preview-img").removeAttribute("src");
      $("btn-remove-tool-image").classList.add("hidden");
    });
    $("tool-image-file").addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      state.removeExistingImage = false;
      const objUrl = URL.createObjectURL(f);
      $("tool-image-preview-img").src = objUrl;
      $("tool-image-preview").classList.remove("hidden");
      $("btn-remove-tool-image").classList.remove("hidden");
    });
    $("tool-image-url").addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (val) {
        state.removeExistingImage = false;
        $("tool-image-preview-img").src = val;
        $("tool-image-preview").classList.remove("hidden");
        $("btn-remove-tool-image").classList.remove("hidden");
      } else {
        $("tool-image-preview").classList.add("hidden");
      }
    });
    $("tool-form").addEventListener("submit", handleSaveTool);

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

  function renderVouchStarPicker() {
    const picker = $("vouch-star-picker");
    if (!picker) return;
    picker.innerHTML =
      [1, 2, 3, 4, 5]
        .map((n) => {
          const active = n <= state.vouchStars;
          return `
        <button type="button" class="star-pick-btn" data-star="${n}" aria-label="${n} stars">
          <svg viewBox="0 0 24 24" width="18" height="18" class="${active ? "star-on" : "star-off"}">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
          </svg>
        </button>`;
        })
        .join("") +
      `<span class="font-mono" style="font-size:11px;color:var(--muted);margin-left:6px">${state.vouchStars}/5</span>`;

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

    history.replaceState(null, "", "#admin");
    mountAdminShell();
    renderVouchStarPicker();

    const [keysRes, toolsRes, vouchesRes, membersRes] = await Promise.all([
      supabase.rpc("admin_list_keys"),
      supabase.from("tools").select("*").order("updated_at", { ascending: false }),
      supabase
        .from("vouches")
        .select("id, display_username, role_label, quote, stars, created_at")
        .order("created_at", { ascending: false }),
      supabase.rpc("admin_list_users"),
    ]);

    const firstErr = keysRes.error || toolsRes.error || vouchesRes.error || membersRes.error;
    if (firstErr) {
      toast("error", "Admin data sync error", firstErr.message);
    }

    state.adminKeys = keysRes.data || [];
    state.adminTools = await resolveToolImages(toolsRes.data || []);
    state.adminVouches = vouchesRes.data || [];
    state.adminMembers = membersRes.data || [];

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

  async function handleGenerateKey(e) {
    e.preventDefault();
    const isMulti = $("key-mode").value === "multi";
    const maxUses = isMulti ? Math.max(2, Number($("key-max-uses").value) || 2) : 1;
    const customCode = $("key-custom-code").value.trim().toUpperCase();
    const note = $("key-note").value.trim();

    const { data, error } = await supabase.rpc("admin_generate_key", {
      p_code: customCode || generateCosmoCode(),
      p_max_uses: maxUses,
      p_note: note,
    });
    if (error) return toast("error", "Key creation failed", error.message);

    $("key-custom-code").value = "";
    $("key-note").value = "";
    try {
      await navigator.clipboard.writeText(data.code);
      toast("success", `Generated ${data.code}`, "Copied to clipboard.");
    } catch {
      toast("success", `Generated ${data.code}`, "Ready to share.");
    }
    loadAdminPanel();
  }

  async function handleAddVouch(e) {
    e.preventDefault();
    const displayUsername = $("vouch-username").value.trim();
    const roleLabel = $("vouch-role").value.trim() || "Member";
    const quote = $("vouch-quote").value.trim();
    const stars = Math.max(1, Math.min(5, Number(state.vouchStars) || 5));

    if (!displayUsername || !quote) {
      return toast("error", "Missing fields", "Enter a username and vouch message.");
    }

    const { error } = await supabase.from("vouches").insert([
      {
        display_username: displayUsername,
        role_label: roleLabel,
        quote,
        stars,
      },
    ]);
    if (error) return toast("error", "Failed to add vouch", error.message);

    $("vouch-username").value = "";
    $("vouch-quote").value = "";
    state.vouchStars = 5;
    toast("success", "Vouch published", `Displayed under ${displayUsername}.`);
    await loadPublicVouches();
    loadAdminPanel();
  }

  function renderAdminKeys() {
    const tbody = $("admin-keys-tbody");
    if (!tbody) return;
    if (state.adminKeys.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--subtle);padding:28px">No invite keys generated yet.</td></tr>`;
      return;
    }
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
        const { error } = await supabase.rpc("admin_set_key_revoked", {
          p_key_id: id,
          p_revoked: next,
        });
        if (error) return toast("error", "Action failed", error.message);
        toast("info", next ? "Key revoked" : "Key restored", item.code);
        loadAdminPanel();
      })
    );

    tbody.querySelectorAll("[data-del-key]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-del-key");
        const { error } = await supabase.rpc("admin_delete_key", { p_key_id: id });
        if (error) return toast("error", "Delete failed", error.message);
        toast("info", "Invite key removed");
        loadAdminPanel();
      })
    );
    refreshIcons();
  }

  function renderAdminTools() {
    const tbody = $("admin-tools-tbody");
    if (!tbody) return;
    if (state.adminTools.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--subtle);padding:28px">No utilities published yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.adminTools
      .map((t) => {
        const isWork = t.status === "working";
        const noBinary = t.storage_type === "demo" || !t.storage_path;
        return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:10px">
              <div class="tool-icon-box" style="width:32px;height:32px">
                <i data-lucide="${escapeHtml(t.icon || "cpu")}" style="width:15px;height:15px"></i>
              </div>
              <div>
                <div style="font-weight:500">${escapeHtml(t.name)}</div>
                <div class="font-mono" style="font-size:11px;color:var(--subtle)">
                  ${escapeHtml(t.original_filename)}
                  ${noBinary ? `<span class="badge badge-amber" style="margin-left:6px;padding:1px 5px;font-size:10px">No File</span>` : ""}
                </div>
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
        const { error } = await supabase
          .from("tools")
          .update({ status: nextStatus, updated_at: new Date().toISOString() })
          .eq("id", id);
        if (error) return toast("error", "Update failed", error.message);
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
        if (tool.storage_type === "bucket" && tool.storage_path) {
          await supabase.storage.from(STORAGE_BUCKET).remove([tool.storage_path]);
        }
        if (tool.image_type === "bucket" && tool.image_path) {
          await supabase.storage.from(STORAGE_BUCKET).remove([tool.image_path]);
        }
        const { error } = await supabase.from("tools").delete().eq("id", id);
        if (error) return toast("error", "Delete failed", error.message);
        toast("info", `Removed ${tool.name}`);
        loadAdminPanel();
      })
    );
    refreshIcons();
  }

  function renderAdminVouches() {
    const tbody = $("admin-vouches-tbody");
    if (!tbody) return;
    if (state.adminVouches.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--subtle);padding:28px">No vouches published yet.</td></tr>`;
      return;
    }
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
        const { error } = await supabase.from("vouches").delete().eq("id", id);
        if (error) return toast("error", "Delete failed", error.message);
        toast("info", "Vouch removed");
        await loadPublicVouches();
        loadAdminPanel();
      })
    );
  }

  function renderAdminMembers() {
    const tbody = $("admin-members-tbody");
    if (!tbody) return;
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
        if (!member || member.is_protected) {
          return toast("error", "Action blocked", "Protected root admin cannot be banned.");
        }
        const nextBanned = !member.is_banned;
        const { error } = await supabase.rpc("admin_update_user", {
          p_user_id: id,
          p_is_banned: nextBanned,
          p_role: member.role,
        });
        if (error) return toast("error", "Action failed", error.message);
        toast("info", nextBanned ? `Banned ${member.username}` : `Unbanned ${member.username}`);
        loadAdminPanel();
      })
    );

    tbody.querySelectorAll("[data-role-user]").forEach((b) =>
      b.addEventListener("click", async () => {
        const id = b.getAttribute("data-role-user");
        const member = state.adminMembers.find((m) => m.id === id);
        if (!member || member.is_protected) {
          return toast("error", "Action blocked", "Protected root admin cannot be demoted.");
        }
        const nextRole = member.role === "admin" ? "member" : "admin";
        const { error } = await supabase.rpc("admin_update_user", {
          p_user_id: id,
          p_is_banned: member.is_banned,
          p_role: nextRole,
        });
        if (error) return toast("error", "Role update failed", error.message);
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
    const passInput = $("auth-password");
    passInput.value = "";
    passInput.type = "password";
    const toggleBtn = $("btn-toggle-pass");
    if (toggleBtn) {
      toggleBtn.innerHTML = `<i data-lucide="eye" style="width:15px;height:15px"></i>`;
      refreshIcons();
    }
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

  function setImageSourceMode(mode) {
    state.imageSourceMode = mode;
    $("img-mode-upload").className = `btn btn-xs ${mode === "upload" ? "btn-primary" : "btn-secondary"}`;
    $("img-mode-url").className = `btn btn-xs ${mode === "url" ? "btn-primary" : "btn-secondary"}`;
    $("tool-img-upload-wrap").classList.toggle("hidden", mode !== "upload");
    $("tool-img-url-wrap").classList.toggle("hidden", mode !== "url");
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

    state.removeExistingImage = false;
    $("tool-image-file").value = "";
    $("tool-image-url").value = tool?.image_type === "external" ? tool.image_path : "";
    setImageSourceMode(tool?.image_type === "external" ? "url" : "upload");

    if (tool?._imageUrl) {
      $("tool-image-preview-img").src = tool._imageUrl;
      $("tool-image-preview").classList.remove("hidden");
      $("btn-remove-tool-image").classList.remove("hidden");
    } else {
      $("tool-image-preview-img").removeAttribute("src");
      $("tool-image-preview").classList.add("hidden");
      $("btn-remove-tool-image").classList.add("hidden");
    }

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
    const modal = $("tool-modal");
    if (modal) modal.classList.add("hidden");
  }

  async function handleSaveTool(e) {
    e.preventDefault();
    const saveBtn = $("btn-save-tool");
    if (saveBtn.disabled) return;

    const editId = $("tool-edit-id").value;
    const name = $("tool-name").value.trim();
    const version = $("tool-version").value.trim();
    const category = $("tool-category").value;
    const icon = $("tool-icon").value;
    const status = $("tool-status").value;
    const description = $("tool-description").value.trim();
    const file = $("tool-file").files[0] || null;
    const extUrl = $("tool-external-url").value.trim();
    const imageFile = $("tool-image-file").files[0] || null;
    const imageExtUrl = $("tool-image-url").value.trim();
    const customFilename = $("tool-filename").value.trim();
    const customSize = $("tool-size-label").value.trim();

    if (!editId && state.toolSourceMode === "upload" && !file) {
      return toast("error", "File required", "Select an .exe or archive file.");
    }
    if (!editId && state.toolSourceMode === "url" && !extUrl) {
      return toast("error", "URL required", "Provide a storage URL.");
    }

    saveBtn.disabled = true;
    saveBtn.textContent = file || imageFile ? "Uploading..." : "Saving...";

    try {
      const now = new Date().toISOString();
      const existing = editId ? state.adminTools.find((t) => t.id === editId) : null;

      let storageType = existing ? existing.storage_type : "bucket";
      let storagePath = existing ? existing.storage_path : "";
      let originalFilename = existing ? existing.original_filename : `${name.replace(/\s+/g, "_")}.exe`;
      let fileFormat = existing ? existing.file_format : ".exe";
      let fileSizeLabel = existing ? existing.file_size_label : customSize || "1.0 MB";

      let imageType = existing?.image_type || "none";
      let imagePath = existing?.image_path || "";

      if (state.toolSourceMode === "upload" && file) {
        originalFilename = file.name;
        const dotIdx = file.name.lastIndexOf(".");
        fileFormat = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : ".exe";
        fileSizeLabel = formatBytes(file.size);

        const objectPath = `${randomId()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: upErr } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(objectPath, file, { upsert: false });
        if (upErr) {
          toast("error", "Upload failed", upErr.message);
          return;
        }

        if (existing && existing.storage_type === "bucket" && existing.storage_path) {
          await supabase.storage.from(STORAGE_BUCKET).remove([existing.storage_path]);
        }
        storageType = "bucket";
        storagePath = objectPath;
      } else if (state.toolSourceMode === "url" && extUrl) {
        storageType = "external";
        storagePath = extUrl;
        originalFilename = customFilename || originalFilename;
        const dotIdx = originalFilename.lastIndexOf(".");
        fileFormat = dotIdx >= 0 ? originalFilename.slice(dotIdx).toLowerCase() : ".exe";
        fileSizeLabel = customSize || fileSizeLabel;
      }

      if (state.removeExistingImage) {
        if (existing && existing.image_type === "bucket" && existing.image_path) {
          await supabase.storage.from(STORAGE_BUCKET).remove([existing.image_path]);
        }
        imageType = "none";
        imagePath = "";
      } else if (state.imageSourceMode === "upload" && imageFile) {
        const imgObjectPath = `previews/${randomId()}-${imageFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: imgErr } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(imgObjectPath, imageFile, { upsert: false });
        if (imgErr) {
          toast("error", "Image upload failed", imgErr.message);
          return;
        }
        if (existing && existing.image_type === "bucket" && existing.image_path) {
          await supabase.storage.from(STORAGE_BUCKET).remove([existing.image_path]);
        }
        imageType = "bucket";
        imagePath = imgObjectPath;
      } else if (state.imageSourceMode === "url" && imageExtUrl) {
        if (existing && existing.image_type === "bucket" && existing.image_path) {
          await supabase.storage.from(STORAGE_BUCKET).remove([existing.image_path]);
        }
        imageType = "external";
        imagePath = imageExtUrl;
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
        image_type: imageType,
        image_path: imagePath,
        original_filename: originalFilename,
        file_format: fileFormat,
        file_size_label: fileSizeLabel,
        updated_at: now,
      };

      if (editId) {
        const { error } = await supabase.from("tools").update(payload).eq("id", editId);
        if (error) {
          toast("error", "Update failed", error.message);
          return;
        }
      } else {
        const { error } = await supabase.from("tools").insert([{ ...payload, download_count: 0 }]);
        if (error) {
          toast("error", "Publish failed", error.message);
          return;
        }
      }

      closeToolModal();
      toast("success", editId ? `Updated ${name}` : `Published ${name}`);
      loadAdminPanel();
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save Utility";
    }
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
      const nextShow = inp.type === "password";
      inp.type = nextShow ? "text" : "password";
      $("btn-toggle-pass").innerHTML = `<i data-lucide="${nextShow ? "eye-off" : "eye"}" style="width:15px;height:15px"></i>`;
      refreshIcons();
    });

    $("btn-verify-key").addEventListener("click", async () => {
      if (!checkClientRateLimit()) return;
      try {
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
      } catch (err) {
        toast("error", "Key validation failed", err.message);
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

    window.addEventListener("keydown", (e) => {
      const search = $("dash-search");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && state.user && search) {
        e.preventDefault();
        search.focus();
        search.select();
      } else if (e.key === "Escape") {
        closeAuthModal();
        closeToolModal();
        closeDetailModal();
      }
    });
  }

  async function init() {
    bindEvents();
    refreshIcons();
    try {
      const [, user] = await Promise.all([loadPublicVouches(), restoreSession()]);
      if (user) {
        state.user = user;
        if (window.location.hash === "#admin" && user.role === "admin") {
          await loadAdminPanel();
        } else {
          await loadDashboard();
        }
      } else {
        $("view-gateway").classList.remove("hidden");
      }
    } finally {
      if ($("boot-screen")) $("boot-screen").classList.add("hidden");
      refreshIcons();
    }
  }

  init();
})();
