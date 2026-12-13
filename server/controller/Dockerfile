FROM golang:1.26-alpine@sha256:d8fb4fff81351d1107e8cf6e1e542e556dcb78bb55e70631c65813e4a4e685dd AS build
WORKDIR /src
ENV CGO_ENABLED=0
COPY main.go main_test.go ./
RUN gofmt -w *.go && go test main.go main_test.go && \
    go build -trimpath -ldflags="-s -w" -o /controller main.go && mkdir /wake

FROM scratch
COPY --from=build --chown=1000:1000 /wake /wake
COPY --from=build /controller /controller
ENTRYPOINT ["/controller"]
