"""HTTP routes for the Digital OEE Tool."""
from flask import Blueprint, jsonify, render_template, request

from .database import save_session

bp = Blueprint("main", __name__)


@bp.route("/")
def index():
    return render_template("index.html")


@bp.route("/sync_session", methods=["POST"])
def sync_session():
    data = request.get_json(silent=True)
    if not data:
        return jsonify({"status": "error", "message": "Invalid payload"}), 400

    if save_session(data):
        return jsonify({"status": "success", "message": "Session exported to SQLite"})
    return jsonify({"status": "error", "message": "Database write failed"}), 500
