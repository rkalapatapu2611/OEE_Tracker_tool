"""Entry point for the Digital OEE Tool Flask application (development).

For production use `serve.py` (waitress WSGI server) instead — `flask.run`
is single-threaded and not suitable for shop-floor deployment.
"""
import os

from dotenv import load_dotenv

load_dotenv()

from app import create_app

if __name__ == "__main__":
    flask_app = create_app()
    debug = os.getenv("FLASK_DEBUG", "0") == "1"
    port = int(os.getenv("FLASK_PORT", "5000"))
    flask_app.run(host="0.0.0.0", port=port, debug=debug)
