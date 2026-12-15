import { spawn } from "child_process";
import http from "http";

const EXTERNAL_PORT = Number(process.env.PORT || 10000);

// 1. Start OpenFront's master (3000) and worker (3001) servers
const serverProc = spawn("npm", ["run", "start:server-dev"], {
  stdio: "inherit",
  shell: true,
  env: {
    ...process.env,
    GAME_ENV: "dev",
    NUM_WORKERS: "1",
    INSTANCE_LETTER: "a",
  },
});

serverProc.on("exit", (code) => process.exit(code ?? 1));

function resolveTarget(url) {
  if (url.startsWith("/w0/")) return { port: 3001, path: url.slice(3) || "/" };
  if (url.startsWith("/api/create_game")) return { port: 3001, path: url };
  return { port: 3000, path: url };
}

// 2. Proxy external HTTP + WebSocket requests from Render's PORT to 3000 / 3001
const proxyServer = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const { port, path } = resolveTarget(req.url || "/");
  const proxyReq = http.request(
    { hostname: "127.0.0.1", port, path, method: req.method, headers: req.headers },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", () => {
    res.writeHead(502);
    res.end("Server starting up, please retry in a few seconds...");
  });
  req.pipe(proxyReq);
});

proxyServer.on("upgrade", (req, socket, head) => {
  const { port, path } = resolveTarget(req.url || "/");
  const proxyReq = http.request({
    hostname: "127.0.0.1",
    port,
    path,
    method: "GET",
    headers: req.headers,
  });
  proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\n` +
        Object.entries(proxyRes.headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\r\n") +
        "\r\n\r\n",
    );
    if (proxyHead.length) socket.write(proxyHead);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
  });
  proxyReq.on("error", () => socket.destroy());
  proxyReq.end();
});

proxyServer.listen(EXTERNAL_PORT, "0.0.0.0", () => {
  console.log(`Render gateway listening on port ${EXTERNAL_PORT}`);
});
