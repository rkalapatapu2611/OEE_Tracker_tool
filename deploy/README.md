# Deployment

Two paths are supported. Pick the one that matches your environment.

---

## Option A — Windows service (recommended for plant Windows host)

Uses [NSSM](https://nssm.cc/) to wrap `serve.py` (waitress) as a service that
starts on boot.

### Prerequisites
- Windows 10/11 or Server 2019+
- Python 3.10+ installed
- ODBC Driver 17 for SQL Server installed
- NSSM downloaded and on `PATH` (`nssm --version` should work)

### One-time setup
```powershell
# From the project root, in an elevated PowerShell:
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env   # then edit .env with SQL credentials
.\deploy\install-service.ps1
```

The script installs the service as `DigitalOEETool`, starts it, and writes
logs to `logs\service.out.log` and `logs\service.err.log`.

### Manage the service
```powershell
nssm status   DigitalOEETool
nssm restart  DigitalOEETool
nssm stop     DigitalOEETool
nssm remove   DigitalOEETool confirm
```

---

## Option B — Docker

Useful for non-Windows hosts or for CI testing.

### Build & run
```bash
docker build -t digital-oee-tool .
docker run -d --name oee \
  -p 5000:5000 \
  -e SQL_SERVER=<host> \
  -e SQL_DATABASE=ProductionDB \
  -e SQL_USERNAME=<user> \
  -e SQL_PASSWORD=<password> \
  digital-oee-tool
```

The container installs the Microsoft ODBC Driver 17 during build. Pass all
`SQL_*` credentials via `-e` (or `--env-file .env`) — never bake them into
the image.

---

## Operator-terminal browser

Once the server is up, point the line PC's browser at:
```
http://<host>:5000/
```
For kiosk mode (Chrome):
```
chrome.exe --kiosk --app=http://<host>:5000/
```
