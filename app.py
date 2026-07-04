"""
Coffee Rating Application - Flask Backend
==========================================
Serves the frontend SPA and exposes a REST API for:
  - User registration & login (session-based auth)
  - Coffee listing with images
  - Authenticated voting

Endpoints:
    POST /api/register           - Register a new user.
    POST /api/login              - Log in and create a session.
    POST /api/logout             - Log out and clear the session.
    GET  /api/me                 - Return the currently logged-in user.
    GET  /coffees                - Return all coffee items.
    POST /coffees/<id>/vote      - Increment the vote count (auth required).
"""

import os
import sqlite3
import hashlib
import secrets
from functools import wraps
from flask import Flask, g, jsonify, request, session, send_from_directory
from flask_cors import CORS

# ---------------------------------------------------------------------------
# App Configuration
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATABASE = os.path.join(BASE_DIR, "coffee.db")

app = Flask(__name__, static_folder="static", static_url_path="")
app.secret_key = secrets.token_hex(32)
CORS(app, supports_credentials=True)

# ---------------------------------------------------------------------------
# Database Helpers
# ---------------------------------------------------------------------------

SEED_COFFEES = [
    ("Espresso", "images/espresso.jpg"),
    ("Cappuccino", "images/cappuccino.jpg"),
    ("Latte", "images/latte.jpg"),
    ("Americano", "images/americano.jpg"),
    ("Mocha", "images/mocha.jpg"),
    ("Flat White", "images/flat_white.jpg"),
]


def get_db() -> sqlite3.Connection:
    """Open a per-request database connection stored on Flask's `g` object."""
    if "db" not in g:
        g.db = sqlite3.connect(DATABASE)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA journal_mode=WAL;")
        g.db.execute("PRAGMA foreign_keys=ON;")
    return g.db


@app.teardown_appcontext
def close_db(exception=None):
    """Close the database connection at the end of the request."""
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db() -> None:
    """Create tables and seed coffee data if not already present."""
    conn = sqlite3.connect(DATABASE)
    try:
        # Users table
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                username      VARCHAR(50)  NOT NULL UNIQUE,
                email         VARCHAR(120) NOT NULL UNIQUE,
                password_hash TEXT         NOT NULL,
                created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
            """
        )
        # Coffees table (now with image_url)
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS coffees (
                id        INTEGER PRIMARY KEY AUTOINCREMENT,
                name      VARCHAR(100) NOT NULL,
                image_url VARCHAR(255) NOT NULL DEFAULT '',
                votes     INTEGER NOT NULL DEFAULT 0
            );
            """
        )
        # Seed coffees if empty
        row = conn.execute("SELECT COUNT(*) FROM coffees").fetchone()
        if row[0] == 0:
            conn.executemany(
                "INSERT INTO coffees (name, image_url) VALUES (?, ?)", SEED_COFFEES
            )
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Auth Helpers
# ---------------------------------------------------------------------------

def hash_password(password: str) -> str:
    """Return a salted SHA-256 hash of the password."""
    salt = secrets.token_hex(16)
    h = hashlib.sha256((salt + password).encode()).hexdigest()
    return f"{salt}${h}"


def verify_password(password: str, stored: str) -> bool:
    """Verify a password against the stored salt$hash."""
    salt, h = stored.split("$", 1)
    return hashlib.sha256((salt + password).encode()).hexdigest() == h


def login_required(f):
    """Decorator that returns 401 if no user is logged in."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if "user_id" not in session:
            return jsonify({"error": "Authentication required. Please log in."}), 401
        return f(*args, **kwargs)
    return decorated


# ---------------------------------------------------------------------------
# Serve Frontend
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    """Serve the SPA entry point."""
    return send_from_directory(app.static_folder, "index.html")


# ---------------------------------------------------------------------------
# Auth API Routes
# ---------------------------------------------------------------------------

@app.route("/api/register", methods=["POST"])
def register():
    """Register a new user account."""
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "Invalid request body."}), 400

    username = (data.get("username") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    # Validation
    if not username or len(username) < 3:
        return jsonify({"error": "Username must be at least 3 characters."}), 400
    if not email or "@" not in email:
        return jsonify({"error": "Please provide a valid email address."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400

    db = get_db()

    # Check uniqueness
    existing = db.execute(
        "SELECT id FROM users WHERE username = ? OR email = ?", (username, email)
    ).fetchone()
    if existing:
        return jsonify({"error": "Username or email already exists."}), 409

    pw_hash = hash_password(password)
    cursor = db.execute(
        "INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)",
        (username, email, pw_hash),
    )
    db.commit()

    # Auto-login after registration
    session["user_id"] = cursor.lastrowid
    session["username"] = username

    return jsonify({"id": cursor.lastrowid, "username": username, "email": email}), 201


@app.route("/api/login", methods=["POST"])
def login():
    """Log in with username/email and password."""
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "Invalid request body."}), 400

    identifier = (data.get("identifier") or "").strip()
    password = data.get("password") or ""

    if not identifier or not password:
        return jsonify({"error": "Please provide your username/email and password."}), 400

    db = get_db()
    user = db.execute(
        "SELECT id, username, email, password_hash FROM users WHERE username = ? OR email = ?",
        (identifier, identifier.lower()),
    ).fetchone()

    if not user or not verify_password(password, user["password_hash"]):
        return jsonify({"error": "Invalid credentials."}), 401

    session["user_id"] = user["id"]
    session["username"] = user["username"]

    return jsonify({"id": user["id"], "username": user["username"], "email": user["email"]}), 200


@app.route("/api/logout", methods=["POST"])
def logout():
    """Log out and clear the session."""
    session.clear()
    return jsonify({"message": "Logged out successfully."}), 200


@app.route("/api/me", methods=["GET"])
def me():
    """Return the currently authenticated user, or 401."""
    if "user_id" not in session:
        return jsonify({"error": "Not authenticated."}), 401
    db = get_db()
    user = db.execute(
        "SELECT id, username, email FROM users WHERE id = ?", (session["user_id"],)
    ).fetchone()
    if not user:
        session.clear()
        return jsonify({"error": "User not found."}), 401
    return jsonify({"id": user["id"], "username": user["username"], "email": user["email"]}), 200


# ---------------------------------------------------------------------------
# Coffee API Routes
# ---------------------------------------------------------------------------

@app.route("/coffees", methods=["GET"])
def get_coffees():
    """Return every coffee item as a JSON array."""
    db = get_db()
    rows = db.execute("SELECT id, name, image_url, votes FROM coffees ORDER BY id").fetchall()
    coffees = [
        {"id": r["id"], "name": r["name"], "image_url": r["image_url"], "votes": r["votes"]}
        for r in rows
    ]
    return jsonify(coffees), 200


@app.route("/coffees/<int:coffee_id>/vote", methods=["POST"])
@login_required
def vote_coffee(coffee_id: int):
    """Increment the vote count for a single coffee item (auth required)."""
    db = get_db()

    # Validate the coffee exists.
    row = db.execute(
        "SELECT id, name, image_url, votes FROM coffees WHERE id = ?", (coffee_id,)
    ).fetchone()
    if row is None:
        return jsonify({"error": "Coffee item not found."}), 404

    # Increment and persist.
    new_votes = row["votes"] + 1
    db.execute("UPDATE coffees SET votes = ? WHERE id = ?", (new_votes, coffee_id))
    db.commit()

    return jsonify({
        "id": row["id"],
        "name": row["name"],
        "image_url": row["image_url"],
        "votes": new_votes,
    }), 200


# ---------------------------------------------------------------------------
# Error Handlers
# ---------------------------------------------------------------------------

@app.errorhandler(404)
def not_found(error):
    return jsonify({"error": "Resource not found."}), 404


@app.errorhandler(500)
def internal_error(error):
    return jsonify({"error": "Internal server error."}), 500


# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    init_db()
    print("  Coffee Rating Application running at http://localhost:5000")
    app.run(debug=True, port=5000)
