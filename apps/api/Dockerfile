FROM python:3.13-slim
WORKDIR /srv/soul
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --gid 10001 soul \
    && useradd --system --uid 10001 --gid 10001 soul
COPY app/ app/
# COPY can preserve restrictive modes from a VM checkout. Application code is
# root-owned, readable/traversable by the non-root service, and never writable.
RUN chmod 0755 /srv/soul \
    && find app -type d -exec chmod 0755 '{}' + \
    && find app -type f -exec chmod 0644 '{}' +
USER 10001:10001
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
