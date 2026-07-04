/**
 * Coffee Rating Application — Frontend Logic
 * ============================================
 * Handles user authentication (login/register), fetches the coffee list,
 * renders interactive cards with images, and manages voting via the REST API.
 */

(() => {
    "use strict";

    // ── Constants ──────────────────────────────────────────────────────────
    const API_BASE = window.location.origin;
    const ENDPOINTS = {
        coffees: () => `${API_BASE}/coffees`,
        vote: (id) => `${API_BASE}/coffees/${id}/vote`,
        register: () => `${API_BASE}/api/register`,
        login: () => `${API_BASE}/api/login`,
        logout: () => `${API_BASE}/api/logout`,
        me: () => `${API_BASE}/api/me`,
    };

    // ── DOM References — Auth ─────────────────────────────────────────────
    const $authOverlay = document.getElementById("auth-overlay");
    const $tabLogin = document.getElementById("tab-login");
    const $tabRegister = document.getElementById("tab-register");
    const $tabIndicator = document.getElementById("tab-indicator");
    const $loginForm = document.getElementById("login-form");
    const $registerForm = document.getElementById("register-form");
    const $loginError = document.getElementById("login-error");
    const $registerError = document.getElementById("register-error");
    const $loginBtn = document.getElementById("login-btn");
    const $registerBtn = document.getElementById("register-btn");
    const $switchToRegister = document.getElementById("switch-to-register");
    const $switchToLogin = document.getElementById("switch-to-login");

    // ── DOM References — App ──────────────────────────────────────────────
    const $grid = document.getElementById("coffee-grid");
    const $loader = document.getElementById("loader");
    const $errorBanner = document.getElementById("error-banner");
    const $errorText = document.getElementById("error-text");
    const $errorClose = document.getElementById("error-close");
    const $userBadge = document.getElementById("user-badge");
    const $userAvatar = document.getElementById("user-avatar");
    const $userName = document.getElementById("user-name");
    const $logoutBtn = document.getElementById("logout-btn");

    // ── State ─────────────────────────────────────────────────────────────
    let coffees = [];
    let currentUser = null;

    // =====================================================================
    //  HELPERS
    // =====================================================================

    /** Show the global error banner with a message. */
    function showError(message) {
        $errorText.textContent = message;
        $errorBanner.classList.remove("hidden");
    }

    /** Hide the global error banner. */
    function hideError() {
        $errorBanner.classList.add("hidden");
    }

    /** Show a temporary toast at the bottom of the viewport. */
    function showToast(message, type = "error") {
        const existing = document.querySelector(".toast");
        if (existing) existing.remove();

        const toast = document.createElement("div");
        toast.className = `toast ${type}`;
        toast.textContent = message;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 3200);
    }

    /** Animate the vote-count number with a "pop" scale effect. */
    function animateCount(el) {
        el.classList.add("pop");
        setTimeout(() => el.classList.remove("pop"), 300);
    }

    /**
     * Basic HTML-entity escaping to prevent XSS when inserting user-facing
     * strings via innerHTML.
     */
    function escapeHtml(str) {
        const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" };
        return String(str).replace(/[&<>"']/g, (m) => map[m]);
    }

    /** Set a button into or out of loading state. */
    function setLoading(btn, loading) {
        btn.disabled = loading;
        btn.classList.toggle("loading", loading);
    }

    // =====================================================================
    //  AUTH — Tab Switching
    // =====================================================================

    function showLoginTab() {
        $tabLogin.classList.add("active");
        $tabRegister.classList.remove("active");
        $tabIndicator.classList.remove("right");
        $loginForm.classList.remove("hidden");
        $registerForm.classList.add("hidden");
        $loginError.classList.add("hidden");
        $registerError.classList.add("hidden");
    }

    function showRegisterTab() {
        $tabRegister.classList.add("active");
        $tabLogin.classList.remove("active");
        $tabIndicator.classList.add("right");
        $registerForm.classList.remove("hidden");
        $loginForm.classList.add("hidden");
        $loginError.classList.add("hidden");
        $registerError.classList.add("hidden");
    }

    $tabLogin.addEventListener("click", showLoginTab);
    $tabRegister.addEventListener("click", showRegisterTab);
    $switchToRegister.addEventListener("click", (e) => { e.preventDefault(); showRegisterTab(); });
    $switchToLogin.addEventListener("click", (e) => { e.preventDefault(); showLoginTab(); });

    // =====================================================================
    //  AUTH — Login
    // =====================================================================

    $loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        $loginError.classList.add("hidden");

        const identifier = document.getElementById("login-identifier").value.trim();
        const password = document.getElementById("login-password").value;

        if (!identifier || !password) {
            $loginError.textContent = "Please fill in all fields.";
            $loginError.classList.remove("hidden");
            return;
        }

        setLoading($loginBtn, true);

        try {
            const res = await fetch(ENDPOINTS.login(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ identifier, password }),
            });
            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Login failed.");
            }

            currentUser = data;
            onAuthSuccess();
        } catch (err) {
            $loginError.textContent = err.message;
            $loginError.classList.remove("hidden");
        } finally {
            setLoading($loginBtn, false);
        }
    });

    // =====================================================================
    //  AUTH — Register
    // =====================================================================

    $registerForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        $registerError.classList.add("hidden");

        const username = document.getElementById("reg-username").value.trim();
        const email = document.getElementById("reg-email").value.trim();
        const password = document.getElementById("reg-password").value;

        if (!username || !email || !password) {
            $registerError.textContent = "Please fill in all fields.";
            $registerError.classList.remove("hidden");
            return;
        }

        setLoading($registerBtn, true);

        try {
            const res = await fetch(ENDPOINTS.register(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ username, email, password }),
            });
            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Registration failed.");
            }

            currentUser = data;
            showToast(`Welcome, ${data.username}!`, "success");
            onAuthSuccess();
        } catch (err) {
            $registerError.textContent = err.message;
            $registerError.classList.remove("hidden");
        } finally {
            setLoading($registerBtn, false);
        }
    });

    // =====================================================================
    //  AUTH — Session Check & Logout
    // =====================================================================

    async function checkSession() {
        try {
            const res = await fetch(ENDPOINTS.me(), { credentials: "include" });
            if (res.ok) {
                currentUser = await res.json();
                onAuthSuccess();
                return;
            }
        } catch (_) { /* not logged in */ }

        // Show the auth modal
        $authOverlay.classList.remove("hidden");
    }

    function onAuthSuccess() {
        $authOverlay.classList.add("hidden");
        // Show user badge
        $userBadge.classList.remove("hidden");
        $userName.textContent = currentUser.username;
        $userAvatar.textContent = currentUser.username.charAt(0).toUpperCase();
        // Load coffees
        loadCoffees();
    }

    $logoutBtn.addEventListener("click", async () => {
        try {
            await fetch(ENDPOINTS.logout(), { method: "POST", credentials: "include" });
        } catch (_) { /* ignore */ }
        currentUser = null;
        $userBadge.classList.add("hidden");
        $grid.innerHTML = "";
        $authOverlay.classList.remove("hidden");
        showLoginTab();
    });

    // =====================================================================
    //  COFFEE CARDS — Render
    // =====================================================================

    /**
     * Build the HTML for a single coffee card with image.
     * @param {{ id: number, name: string, image_url: string, votes: number }} coffee
     * @returns {HTMLElement}
     */
    function createCard(coffee) {
        const card = document.createElement("article");
        card.className = "coffee-card";
        card.id = `coffee-card-${coffee.id}`;
        card.innerHTML = `
            <div class="coffee-card__image-wrapper">
                <img
                    class="coffee-card__image"
                    src="${escapeHtml(coffee.image_url)}"
                    alt="${escapeHtml(coffee.name)}"
                    loading="lazy"
                />
            </div>
            <div class="coffee-card__body">
                <h2 class="coffee-card__name">${escapeHtml(coffee.name)}</h2>
                <div class="coffee-card__votes-wrapper">
                    <span class="coffee-card__votes-label">Votes</span>
                    <span class="coffee-card__votes-count" id="votes-${coffee.id}">${coffee.votes}</span>
                </div>
                <button
                    class="coffee-card__vote-btn"
                    id="vote-btn-${coffee.id}"
                    aria-label="Vote for ${escapeHtml(coffee.name)}"
                >
                    <span class="btn-label">Vote</span>
                    <span class="btn-spinner"></span>
                </button>
            </div>
        `;

        const btn = card.querySelector(".coffee-card__vote-btn");
        btn.addEventListener("click", () => handleVote(coffee.id, btn));

        return card;
    }

    /** Render the full list of coffee cards into the grid. */
    function renderCoffees() {
        $grid.innerHTML = "";
        coffees.forEach((c) => $grid.appendChild(createCard(c)));
    }

    // =====================================================================
    //  COFFEE — Data Fetching
    // =====================================================================

    /** Load all coffees from the API and render them. */
    async function loadCoffees() {
        $loader.classList.remove("hidden");
        hideError();

        try {
            const res = await fetch(ENDPOINTS.coffees(), { credentials: "include" });

            if (!res.ok) {
                throw new Error(`Server returned ${res.status}`);
            }

            coffees = await res.json();
            renderCoffees();
        } catch (err) {
            console.error("Failed to load coffees:", err);
            showError("Unable to load the coffee list. Please check your connection and try again.");
        } finally {
            $loader.classList.add("hidden");
        }
    }

    /**
     * Send a vote for the given coffee and update the UI.
     * @param {number} id  — Coffee ID.
     * @param {HTMLButtonElement} btn — The vote button element.
     */
    async function handleVote(id, btn) {
        btn.disabled = true;
        btn.classList.add("loading");

        try {
            const res = await fetch(ENDPOINTS.vote(id), {
                method: "POST",
                credentials: "include",
            });

            if (res.status === 401) {
                // Session expired — show login again
                currentUser = null;
                $userBadge.classList.add("hidden");
                $authOverlay.classList.remove("hidden");
                showLoginTab();
                showToast("Session expired. Please log in again.");
                return;
            }

            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.error || `Server returned ${res.status}`);
            }

            const updated = await res.json();

            // Update local state.
            const coffee = coffees.find((c) => c.id === id);
            if (coffee) coffee.votes = updated.votes;

            // Update UI count with animation.
            const countEl = document.getElementById(`votes-${id}`);
            if (countEl) {
                countEl.textContent = updated.votes;
                animateCount(countEl);
            }
        } catch (err) {
            console.error(`Vote failed for coffee ${id}:`, err);
            showToast(err.message || "Vote failed -- please try again.");
        } finally {
            btn.disabled = false;
            btn.classList.remove("loading");
        }
    }

    // =====================================================================
    //  INIT
    // =====================================================================

    $errorClose.addEventListener("click", hideError);

    // On load, check if user already has a session
    document.addEventListener("DOMContentLoaded", checkSession);
})();
