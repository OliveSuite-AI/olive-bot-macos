#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define REQUEST_LIMIT 16384
#define STATE_LIMIT 4096

static char state[STATE_LIMIT] = "{}";
static char access_token[256] = "";

static int send_all(int socket_fd, const char *data, size_t length) {
  size_t sent = 0;
  while (sent < length) {
    ssize_t result = send(socket_fd, data + sent, length - sent, 0);
    if (result <= 0) return 0;
    sent += (size_t)result;
  }
  return 1;
}

static void respond(int client, int status, const char *reason, const char *body) {
  const char *payload = body ?: "";
  char header[512];
  int length = snprintf(header, sizeof(header),
                        "HTTP/1.1 %d %s\r\nContent-Type: application/json\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n",
                        status, reason, strlen(payload));
  if (length > 0) send_all(client, header, (size_t)length);
  send_all(client, payload, strlen(payload));
}

static int header_value(const char *request, const char *name, char *value, size_t capacity) {
  size_t name_length = strlen(name);
  const char *line = request;
  while (line && *line) {
    const char *end = strstr(line, "\r\n");
    size_t line_length = end ? (size_t)(end - line) : strlen(line);
    if (line_length > name_length && strncasecmp(line, name, name_length) == 0 && line[name_length] == ':') {
      const char *start = line + name_length + 1;
      while ((size_t)(start - line) < line_length && (*start == ' ' || *start == '\t')) start++;
      size_t value_length = line + line_length - start;
      while (value_length && (start[value_length - 1] == ' ' || start[value_length - 1] == '\t')) value_length--;
      if (value_length + 1 > capacity) return 0;
      memcpy(value, start, value_length);
      value[value_length] = '\0';
      return 1;
    }
    if (!end) break;
    line = end + 2;
  }
  return 0;
}

static int authorized(const char *request) {
  if (!access_token[0]) return 1;
  char authorization[sizeof(access_token) + 16];
  if (!header_value(request, "Authorization", authorization, sizeof(authorization))) return 0;
  return strncmp(authorization, "Bearer ", 7) == 0 && strcmp(authorization + 7, access_token) == 0;
}

static int parse_content_length(const char *request, size_t *length) {
  char value[32];
  if (!header_value(request, "Content-Length", value, sizeof(value))) {
    *length = 0;
    return 1;
  }
  char *end = NULL;
  unsigned long parsed = strtoul(value, &end, 10);
  if (!end || *end || parsed >= STATE_LIMIT) return 0;
  *length = (size_t)parsed;
  return 1;
}

static void serve(int client) {
  struct timeval timeout = {.tv_sec = 2, .tv_usec = 0};
  setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
  setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout));

  char request[REQUEST_LIMIT + 1];
  size_t received = 0;
  char *header_end = NULL;
  while (received < REQUEST_LIMIT) {
    ssize_t count = recv(client, request + received, REQUEST_LIMIT - received, 0);
    if (count <= 0) return;
    received += (size_t)count;
    request[received] = '\0';
    header_end = strstr(request, "\r\n\r\n");
    if (header_end) break;
  }
  if (!header_end) { respond(client, 431, "Request Header Fields Too Large", "{\"error\":\"request too large\"}"); return; }
  if (!authorized(request)) { respond(client, 401, "Unauthorized", "{\"error\":\"authorization required\"}"); return; }

  char method[8] = {0};
  char path[64] = {0};
  if (sscanf(request, "%7s %63s", method, path) != 2) { respond(client, 400, "Bad Request", "{\"error\":\"invalid request\"}"); return; }
  if (strcmp(method, "GET") == 0 && strcmp(path, "/health") == 0) { respond(client, 200, "OK", "{\"status\":\"ok\"}"); return; }
  if (strcmp(path, "/avatar") != 0 || strcmp(method, "POST") != 0) { respond(client, 404, "Not Found", "{\"error\":\"not found\"}"); return; }

  size_t content_length = 0;
  if (!parse_content_length(request, &content_length)) { respond(client, 413, "Payload Too Large", "{\"error\":\"payload too large\"}"); return; }
  size_t header_length = (size_t)(header_end + 4 - request);
  size_t body_received = received > header_length ? received - header_length : 0;
  while (body_received < content_length && received < REQUEST_LIMIT) {
    ssize_t count = recv(client, request + received, REQUEST_LIMIT - received, 0);
    if (count <= 0) { respond(client, 400, "Bad Request", "{\"error\":\"incomplete request body\"}"); return; }
    received += (size_t)count;
    body_received += (size_t)count;
  }
  if (body_received < content_length) { respond(client, 400, "Bad Request", "{\"error\":\"incomplete request body\"}"); return; }
  memcpy(state, request + header_length, content_length);
  state[content_length] = '\0';
  respond(client, 200, "OK", state);
}

int main(int argc, char **argv) {
  int port = 8082;
  const char *host = "127.0.0.1";
  for (int index = 1; index + 1 < argc; index++) {
    if (!strcmp(argv[index], "--port")) port = atoi(argv[++index]);
    else if (!strcmp(argv[index], "--host")) host = argv[++index];
    else if (!strcmp(argv[index], "--token")) strncpy(access_token, argv[++index], sizeof(access_token) - 1);
  }
  if (port < 1 || port > 65535 || (strcmp(host, "127.0.0.1") != 0 && !access_token[0])) {
    fprintf(stderr, "avatar-server requires a valid port and an auth token for non-loopback binding\n");
    return 2;
  }
  int socket_fd = socket(AF_INET, SOCK_STREAM, 0);
  if (socket_fd < 0) return 2;
  int reuse = 1;
  setsockopt(socket_fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
  struct sockaddr_in address = {0};
  address.sin_family = AF_INET;
  address.sin_port = htons((uint16_t)port);
  if (inet_pton(AF_INET, host, &address.sin_addr) != 1) { close(socket_fd); return 2; }
  if (bind(socket_fd, (struct sockaddr *)&address, sizeof(address)) < 0 || listen(socket_fd, 16) < 0) { close(socket_fd); return 2; }
  for (;;) {
    int client = accept(socket_fd, NULL, NULL);
    if (client < 0) { if (errno == EINTR) continue; break; }
    serve(client);
    close(client);
  }
  close(socket_fd);
  return 0;
}
