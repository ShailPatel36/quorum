# The public demo: sample data, no keys, no agents, no trading. See compose.yaml.
FROM node:22-slim AS site
WORKDIR /src/site
COPY site/package.json site/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY site/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt "redis>=5,<8"
COPY quorum/ quorum/
COPY --from=site /src/web web/
RUN useradd --no-create-home app && mkdir data && chown app data
USER app
ENV QUORUM_PUBLIC=1 PYTHONUNBUFFERED=1
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=90s CMD ["python", "-c", "import json, urllib.request as u; s=json.load(u.urlopen('http://localhost:8000/api/health', timeout=4)); raise SystemExit(0 if s['ready'] else 1)"]
CMD ["python", "-m", "quorum"]
