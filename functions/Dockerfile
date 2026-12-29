FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -o /functions .

FROM alpine
COPY --from=build /functions /functions
EXPOSE 8002
CMD ["/functions"]
