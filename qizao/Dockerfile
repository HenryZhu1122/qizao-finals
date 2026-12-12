# Build from the workspace root with: docker build -f qizao/Dockerfile -t qizao .
FROM python:3.12-slim-trixie

RUN apt-get update \
    && apt-get install -y --no-install-recommends prusa-slicer xvfb xauth \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home qizao

WORKDIR /app
COPY qizao/server.py qizao/engine.py qizao/team.py qizao/campus.py qizao/pla-demo.ini qizao/resources.example.json ./qizao/
COPY qizao/web ./qizao/web/

USER qizao
EXPOSE 8796
CMD ["xvfb-run", "-a", "python", "-m", "qizao.server", "--host", "0.0.0.0"]
