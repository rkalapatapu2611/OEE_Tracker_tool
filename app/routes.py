"""HTTP routes for the Digital OEE Tool."""
from urllib.parse import urlparse

from flask import Blueprint, current_app, jsonify, render_template, request

from .database import InvalidSessionPayload, save_session, validate_session

bp = Blueprint("main", __name__)


def _origin_allowed() -> bool:
    """Light CSRF defense: reject cross-origin POSTs.

    Allowlist comes from ALLOWED_ORIGINS in config — list of scheme+host
    strings (e.g. "http://localhost:5000"). If the list is empty, fall
    back to same-host comparison against the Host header.
    """
    origin = request.headers.get("Origin")
    if origin is None:
        # Same-origin browsers may omit Origin on same-origin POSTs;
        # `fetch` with default mode does send it, so treat absence as OK
        # for non-fetch tooling (curl from localhost during ops).
        return True

    allow = current_app.config.get("ALLOWED_ORIGINS") or []
    if origin in allow:
        return True

    parsed = urlparse(origin)
    return parsed.netloc == request.host


@bp.route("/")
def index():
    return render_template("index.html")


@bp.route("/sync_session", methods=["POST"])
def sync_session():
    if not _origin_allowed():
        return jsonify({"status": "error", "message": "Origin not allowed"}), 403

    raw = request.get_json(silent=True)
    if not raw:
        return jsonify({"status": "error", "message": "Invalid payload"}), 400

    try:
        data = validate_session(raw)
    except InvalidSessionPayload as e:
        return jsonify({"status": "error", "message": str(e)}), 400

    if save_session(data):
        return jsonify({"status": "success", "message": "Session exported to SQLite"})
    return jsonify({"status": "error", "message": "Database write failed"}), 500
