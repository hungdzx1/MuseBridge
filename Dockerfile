# Multi-stage Dockerfile for Muse Bridge Server (deployable on Railway, Render, Fly.io, VPS)
FROM rust:1-slim AS builder

WORKDIR /app
COPY Cargo.toml ./
COPY crates ./crates

# Exclude desktop Tauri crate when building the headless server container
RUN sed -i '/apps\/desktop\/src-tauri/d' Cargo.toml && \
    cargo build --release -p muse-bridge-server

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/target/release/muse-bridge-server /usr/local/bin/muse-bridge-server

ENV HOST=0.0.0.0
ENV PORT=8080
ENV DATABASE_PATH=/data/bridge.db
ENV LOCAL_STORAGE_DIR=/data/files

VOLUME ["/data"]
EXPOSE 8080

CMD ["muse-bridge-server"]
