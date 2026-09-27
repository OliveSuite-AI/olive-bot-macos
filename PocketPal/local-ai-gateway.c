#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define REQUEST_LIMIT 65536
#define TOKEN_LIMIT 256

static int gateway_port = 8090, llm_port = 8080, tts_port = 8091;
static char bind_host[64] = "127.0.0.1";
static char token[TOKEN_LIMIT] = "";

static int send_all(int socket_fd, const char *data, size_t length) {
  size_t sent = 0;
  while (sent < length) {
    ssize_t result = send(socket_fd, data + sent, length - sent, 0);
    if (result <= 0) return 0;
    sent += (size_t)result;
  }
  return 1;
}

static void send_gateway_error(int client, int status, const char *reason, const char *message) {
  char body[512];
  int body_length = snprintf(body, sizeof(body), "{\"error\":\"%s\"}", message ?: reason);
  char response[768];
  int length = snprintf(response, sizeof(response), "HTTP/1.1 %d %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", status, reason, body_length, body);
  if (length > 0) send_all(client, response, (size_t)length);
}

static const char *find_header_end(const char *request, size_t length) {
  for (size_t index = 0; index + 3 < length; index++) if (!memcmp(request + index, "\r\n\r\n", 4)) return request + index;
  return NULL;
}

static int header_value(const char *request, const char *end, const char *name, char *value, size_t capacity) {
  size_t name_length = strlen(name);
  const char *line = request;
  while (line < end) {
    const char *line_end = strstr(line, "\r\n");
    if (!line_end || line_end > end) break;
    size_t line_length = (size_t)(line_end - line);
    if (line_length > name_length && strncasecmp(line, name, name_length) == 0 && line[name_length] == ':') {
      const char *start = line + name_length + 1;
      while (start < line_end && (*start == ' ' || *start == '\t')) start++;
      size_t value_length = (size_t)(line_end - start);
      while (value_length && (start[value_length - 1] == ' ' || start[value_length - 1] == '\t')) value_length--;
      if (value_length + 1 > capacity) return 0;
      memcpy(value, start, value_length);
      value[value_length] = '\0';
      return 1;
    }
    line = line_end + 2;
  }
  return 0;
}

static int authorized(const char *request, const char *header_end) {
  if (!token[0]) return 1;
  char authorization[TOKEN_LIMIT + 16];
  if (!header_value(request, header_end, "Authorization", authorization, sizeof(authorization))) return 0;
  return strncmp(authorization, "Bearer ", 7) == 0 && strcmp(authorization + 7, token) == 0;
}

static int content_length(const char *request, const char *header_end, size_t *length) {
  char value[32];
  if (!header_value(request, header_end, "Content-Length", value, sizeof(value))) { *length = 0; return 1; }
  char *end = NULL;
  unsigned long parsed = strtoul(value, &end, 10);
  if (!end || *end || parsed > REQUEST_LIMIT * 16UL) return 0;
  *length = (size_t)parsed;
  return 1;
}

static int serve(int client) {
  struct timeval timeout = {.tv_sec = 10, .tv_usec = 0};
  setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
  setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
  char request[REQUEST_LIMIT + 1];
  size_t received = 0;
  const char *header_end = NULL;
  while (received < sizeof(request)) {
    ssize_t count = recv(client, request + received, sizeof(request) - received - 1, 0);
    if (count <= 0) return 0;
    received += (size_t)count;
    request[received] = '\0';
    header_end = find_header_end(request, received);
    if (header_end) break;
  }
  if (!header_end) { send_gateway_error(client, 431, "Request Header Fields Too Large", "request too large"); return 0; }
  if (!authorized(request, header_end)) { send_gateway_error(client, 401, "Unauthorized", "authorization required"); return 0; }
  char transfer_encoding[64];
  if (header_value(request, header_end, "Transfer-Encoding", transfer_encoding, sizeof(transfer_encoding)) && strcasestr(transfer_encoding, "chunked")) { send_gateway_error(client, 400, "Bad Request", "chunked requests are not supported"); return 0; }

  char method[8] = {0};
  char path[256] = {0};
  if (sscanf(request, "%7s %255s", method, path) != 2) { send_gateway_error(client, 400, "Bad Request", "invalid request"); return 0; }
  int port = (strstr(path, "/v1/audio/speech") || strstr(path, "/v1/audio/transcriptions")) ? tts_port : llm_port;
  size_t expected = 0;
  if (!content_length(request, header_end, &expected)) { send_gateway_error(client, 413, "Payload Too Large", "invalid request body"); return 0; }
  size_t header_length = (size_t)(header_end - request);
  size_t initial_body = received - header_length - 4;
  const char close_header[] = "Connection: close\r\n";
  size_t close_length = sizeof(close_header) - 1;
  size_t upstream_length = header_length + close_length + initial_body + 4;
  if (upstream_length > sizeof(request)) { send_gateway_error(client, 431, "Request Header Fields Too Large", "request too large"); return 0; }
  char upstream_request[REQUEST_LIMIT];
  memcpy(upstream_request, request, header_length);
  memcpy(upstream_request + header_length, close_header, close_length);
  memcpy(upstream_request + header_length + close_length, "\r\n", 2);
  memcpy(upstream_request + header_length + close_length + 2, request + header_length + 4, initial_body);

  int upstream = socket(AF_INET, SOCK_STREAM, 0);
  if (upstream < 0) { send_gateway_error(client, 502, "Bad Gateway", "upstream socket failed"); return 0; }
  setsockopt(upstream, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
  setsockopt(upstream, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));
  struct sockaddr_in address = {0};
  address.sin_family = AF_INET;
  address.sin_port = htons((uint16_t)port);
  inet_pton(AF_INET, "127.0.0.1", &address.sin_addr);
  if (connect(upstream, (struct sockaddr *)&address, sizeof(address)) < 0) { close(upstream); send_gateway_error(client, 502, "Bad Gateway", "upstream unavailable"); return 0; }
  if (!send_all(upstream, upstream_request, upstream_length)) { close(upstream); return 0; }

  size_t body_received = initial_body;
  while (body_received < expected) {
    char body[8192];
    ssize_t count = recv(client, body, sizeof(body), 0);
    if (count <= 0 || !send_all(upstream, body, (size_t)count)) { close(upstream); return 0; }
    body_received += (size_t)count;
  }
  char response[8192];
  ssize_t count;
  while ((count = recv(upstream, response, sizeof(response), 0)) > 0) if (!send_all(client, response, (size_t)count)) break;
  close(upstream);
  return 0;
}

static void *serve_thread(void *argument) {
  int client = *(int *)argument;
  free(argument);
  serve(client);
  close(client);
  return NULL;
}

int main(int argc, char **argv) {
  for (int index = 1; index + 1 < argc; index++) {
    if (!strcmp(argv[index], "--port")) gateway_port = atoi(argv[++index]);
    else if (!strcmp(argv[index], "--llm-port")) llm_port = atoi(argv[++index]);
    else if (!strcmp(argv[index], "--tts-port")) tts_port = atoi(argv[++index]);
    else if (!strcmp(argv[index], "--host")) strncpy(bind_host, argv[++index], sizeof(bind_host) - 1);
    else if (!strcmp(argv[index], "--token")) strncpy(token, argv[++index], sizeof(token) - 1);
  }
  if (gateway_port < 1 || gateway_port > 65535 || (strcmp(bind_host, "127.0.0.1") != 0 && !token[0])) {
    fprintf(stderr, "local-ai-gateway requires a valid port and an auth token for non-loopback binding\n");
    return 2;
  }
  int socket_fd = socket(AF_INET, SOCK_STREAM, 0);
  if (socket_fd < 0) return 2;
  int reuse = 1;
  setsockopt(socket_fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
  struct sockaddr_in address = {0};
  address.sin_family = AF_INET;
  address.sin_port = htons((uint16_t)gateway_port);
  if (inet_pton(AF_INET, bind_host, &address.sin_addr) != 1) { close(socket_fd); return 2; }
  if (bind(socket_fd, (struct sockaddr *)&address, sizeof(address)) < 0) { fprintf(stderr, "gateway bind failed on port %d: %s\n", gateway_port, strerror(errno)); close(socket_fd); return 2; }
  if (listen(socket_fd, 32) < 0) { fprintf(stderr, "gateway listen failed: %s\n", strerror(errno)); close(socket_fd); return 2; }
  for (;;) {
    int *client = malloc(sizeof(int));
    if (!client) continue;
    *client = accept(socket_fd, NULL, NULL);
    if (*client < 0) { free(client); if (errno == EINTR) continue; break; }
    pthread_t thread;
    if (pthread_create(&thread, NULL, serve_thread, client) == 0) pthread_detach(thread);
    else { close(*client); free(client); }
  }
  close(socket_fd);
  return 0;
}
