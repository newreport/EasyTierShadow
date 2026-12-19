# EasyTier Shadow — Docker 镜像
#
# 构建：
#   docker build -f packaging/Dockerfile -t easytier-shadow:latest .
#
# 说明：
#   - easytier-core / easytier-cli 是随包分发的独立二进制（LGPL-3.0），
#     放在 third_party/easytier/ 下，镜像里保留原名与 LICENSE；没有放也能构建，
#     只是容器会以演示模式启动。
#   - GeoIP 库（qqwry.dat / GeoLite2-City.mmdb）由用户自行提供并挂载到 /data，
#     不打进镜像（MaxMind 许可不允许再分发原始库）。

# ---------- 1) 编译后端 ----------
# go.mod 声明 go 1.26.0，基础镜像版本需 >= 该版本
FROM golang:1.26-alpine AS backend
WORKDIR /src/backend
ENV CGO_ENABLED=0 GOFLAGS=-mod=mod
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN go build -trimpath -ldflags "-s -w" -o /out/shadow-serve ./cmd/shadow-serve

# ---------- 2) 打包前端（单文件 HTML） ----------
FROM python:3.12-slim AS frontend
WORKDIR /src
COPY prototype/ ./prototype/
COPY data/out/ ./data/out/
RUN python prototype/build.py && mkdir -p /out/web && cp prototype/index.html /out/web/

# ---------- 3) 运行时 ----------
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 10001 shadow
WORKDIR /app

COPY --from=backend /out/shadow-serve /app/shadow-serve
COPY --from=frontend /out/web /app/web
# 地名坐标表：findPlaces() 会在 <dataDir>/places.json、data/out/places.json 等处查找，
# 容器里 WORKDIR=/app，所以必须落在 /app/data/out/places.json 才找得到
COPY data/out/places.json /app/data/out/places.json

# easytier 二进制（可选）：third_party/easytier/{easytier-core,easytier-cli,LICENSE}
COPY third_party/ /app/third_party/

ENV SHADOW_LISTEN=0.0.0.0:8080 \
    SHADOW_DATA_DIR=/data \
    SHADOW_WEB_ROOT=/app/web \
    SHADOW_CORE_BIN=/app/third_party/easytier/easytier-core \
    SHADOW_CLI_BIN=/app/third_party/easytier/easytier-cli \
    TZ=Asia/Shanghai

VOLUME ["/data"]
EXPOSE 8080
USER shadow

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8080/api/auth/session || exit 1

ENTRYPOINT ["/app/shadow-serve"]
