"""Smoke tests for the Flask routes.

These do not hit SQL Server; they verify the app boots and the
sync_session endpoint validates input correctly.
"""
from app import create_app


def test_index_renders():
    app = create_app()
    client = app.test_client()
    response = client.get("/")
    assert response.status_code == 200
    assert b"Line 04 Terminal" in response.data


def test_sync_session_rejects_empty_body():
    app = create_app()
    client = app.test_client()
    response = client.post("/sync_session", json=None)
    assert response.status_code == 400
