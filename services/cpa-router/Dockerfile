FROM golang:1.26-alpine AS builder
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/cpa-router ./cmd/server

FROM alpine:3.22
RUN adduser -D -H -u 10001 cpa \
 && mkdir -p /var/lib/everyones-cpa/auth \
 && chown -R 10001:10001 /var/lib/everyones-cpa
WORKDIR /app
COPY --from=builder /out/cpa-router /app/cpa-router
USER 10001:10001
EXPOSE 8080
CMD ["/app/cpa-router"]
