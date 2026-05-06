# syntax=docker/dockerfile:1
# Image for running the Digital OEE Tool with the waitress WSGI server.
# SQLite ships with Python so no system DB driver is required.

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app/   ./app/
COPY serve.py run.py ./

# Mount a volume here to persist the SQLite file across container restarts.
VOLUME ["/app/data"]

EXPOSE 5000

CMD ["python", "serve.py"]
