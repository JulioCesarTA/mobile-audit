// Servidor de prueba deliberadamente vulnerable a SQLi y XSS, SOLO para validar el escáner.
// No usar como referencia de código de producción.
const http = require('http');
const url = require('url');

const users = [
  { id: 1, name: 'admin', secret: 'topsecret1' },
  { id: 2, name: 'juan', secret: 'topsecret2' },
];

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);

  if (parsed.pathname === '/user') {
    const id = parsed.query.id || '1';
    // Simula una query SQL armada por concatenación (vulnerable a error-based SQLi)
    const fakeQuery = `SELECT * FROM users WHERE id = ${id}`;
    if (/['"]/.test(id)) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`SQL syntax error near '${id}' in query: ${fakeQuery} - SQLite3.OperationalError`);
      return;
    }
    // boolean-based: si contiene "1'='1" devuelve todos, si "1'='2" no devuelve nada (simulando blind)
    if (id.includes("1'='1")) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(users));
      return;
    }
    if (id.includes("1'='2")) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }
    const found = users.filter((u) => String(u.id) === String(id));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(found));
    return;
  }

  if (parsed.pathname === '/search') {
    const q = parsed.query.q || '';
    // Vulnerable a XSS reflejado: devuelve el input sin escapar
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<html><body>Resultados para: ${q}</body></html>`);
    return;
  }

  res.writeHead(404);
  res.end('not found');
});

server.listen(4321, () => console.log('Servidor de prueba vulnerable en http://localhost:4321'));
