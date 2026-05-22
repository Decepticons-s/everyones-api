FROM golang:1.26-alpine AS builder
WORKDIR /src/services/cpa-router
COPY services/cpa-router/go.mod services/cpa-router/go.sum ./
COPY vendor/cliproxyapi /src/vendor/cliproxyapi
RUN go mod download
COPY services/cpa-router/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/cpa-router ./cmd/server

FROM alpine:3.22
RUN adduser -D -H -u 10001 cpa \
 && mkdir -p /var/lib/everyones-cpa/auth \
 && touch /var/lib/everyones-cpa/auth/config.yaml \
 && chmod 600 /var/lib/everyones-cpa/auth/config.yaml \
 && chown -R 10001:10001 /var/lib/everyones-cpa
WORKDIR /app
COPY --from=builder /out/cpa-router /app/cpa-router
USER 10001:10001
EXPOSE 8080
CMD ["/app/cpa-router"]
