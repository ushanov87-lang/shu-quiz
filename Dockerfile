FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 QUIZ_DATA=/app/data
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --create-home quiz
COPY app.py reset_password.py ./
COPY static ./static
COPY data ./data
RUN mkdir -p /app/data/media && chown -R quiz:quiz /app/data
USER quiz
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3000/api/health', timeout=3)" || exit 1
CMD ["gunicorn", "--bind", "0.0.0.0:3000", "--workers", "1", "--threads", "128", "--timeout", "30", "--access-logfile", "-", "app:app"]
