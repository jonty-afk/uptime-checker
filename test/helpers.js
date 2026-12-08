import http from 'node:http';

// Starts a small local server with a few routes to check against.
export async function startServer() {
  let flips = 0;
  const server = http.createServer((req, res) => {
    switch (req.url) {
      case '/ok':
        res.end('fine');
        break;
      case '/error':
        res.statusCode = 500;
        res.end('broken');
        break;
      case '/missing':
        res.statusCode = 404;
        res.end('not here');
        break;
      case '/locked':
        res.statusCode = 401;
        res.end('sign in');
        break;
      case '/moved':
        res.statusCode = 302;
        res.setHeader('location', '/ok');
        res.end();
        break;
      case '/slow':
        setTimeout(() => res.end('late'), 1500);
        break;
      case '/page':
        res.setHeader('content-type', 'text/html');
        res.end('<html><body><h1>Staff Portal</h1><p>Welcome back</p></body></html>');
        break;
      case '/split':
        // The word "Portal" arrives in two separate pieces.
        res.write('<h1>Staff Por');
        setTimeout(() => res.end('tal</h1>'), 20);
        break;
      case '/huge':
        // 3 MB of filler, with the word at the very end.
        res.write('x'.repeat(3 * 1024 * 1024));
        res.end('needle');
        break;
      case '/stall':
        // Headers and the start of the page are sent, then nothing more.
        res.writeHead(200, { 'content-type': 'text/html' });
        res.write('<h1>Loading');
        break;
      case '/flip':
        // Up on the first request, down on the second, and so on.
        flips += 1;
        res.statusCode = flips % 2 === 1 ? 200 : 503;
        res.end();
        break;
      case '/slowish':
        setTimeout(() => res.end('a bit late'), 150);
        break;
      default:
        res.statusCode = 404;
        res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

// Returns a port number that nothing is listening on.
export async function closedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
