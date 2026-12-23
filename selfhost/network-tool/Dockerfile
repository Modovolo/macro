FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --gid 10001 network \
    && useradd --uid 10001 --gid 10001 --no-create-home network \
    && mkdir /data && chown 10001:10001 /data
COPY protocol.py server.py collector.py ./
USER 10001:10001
EXPOSE 8080
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "1", "--timeout", "30", "--preload", "server:create_app()"]
