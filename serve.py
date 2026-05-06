"""Production WSGI entry point using waitress.

Use this in pilot/production rather than `run.py`. Waitress is a
pure-Python WSGI server that runs well on Windows and is the
recommended target for the NSSM service wrapper (see deploy/).
"""
import os

from dotenv import load_dotenv
from waitress import serve

load_dotenv()

from app import create_app

if __name__ == "__main__":
    flask_app = create_app()
    host = os.getenv("SERVE_HOST", "0.0.0.0")
    port = int(os.getenv("SERVE_PORT", "5000"))
    threads = int(os.getenv("SERVE_THREADS", "4"))
    print(f"Starting waitress on {host}:{port} (threads={threads})")
    serve(flask_app, host=host, port=port, threads=threads)
