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


def test_sync_session_rejects_missing_fields():
    app = create_app()
    client = app.test_client()
    response = client.post("/sync_session", json={"sessionId": "X"})
    assert response.status_code == 400
    assert b"missing" in response.data.lower()


def test_sync_session_rejects_non_list_stops():
    app = create_app()
    client = app.test_client()
    payload = {
        "sessionId": "ABC", "cat": "Pattern", "run": "1", "order": "1",
        "style": "1", "duration": "00:00:01", "stops": "not-a-list",
    }
    response = client.post("/sync_session", json=payload)
    assert response.status_code == 400


def test_sync_session_rejects_cross_origin():
    app = create_app()
    client = app.test_client()
    payload = {
        "sessionId": "ABC", "cat": "Pattern", "run": "1", "order": "1",
        "style": "1", "duration": "00:00:01", "stops": [],
    }
    response = client.post(
        "/sync_session", json=payload,
        headers={"Origin": "http://evil.example.com"},
    )
    assert response.status_code == 403
