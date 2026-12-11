import http from 'node:http'

const host = '127.0.0.1'
const port = 43127
let result = { status: 'pending' }

const html = `<!doctype html>
<meta charset="utf-8">
<title>GeaWebView bridge E2E</title>
<body style="margin:0;background:red" data-status="pending">
<script>
  const report = async (status, detail) => {
    document.body.dataset.status = status;
    try {
      await fetch('/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status, detail }) });
    } catch (_) {}
  };
  window.addEventListener('geastack-message', (event) => {
    if (event.detail && event.detail.type === 'host-ack') report('passed', 'native-to-page acknowledgement received');
  });
  window.geastack.postMessage({ type: 'page-ready' });
  setTimeout(() => {
    if (document.body.dataset.status !== 'passed') report('failed', 'timed out waiting for native acknowledgement');
  }, 10000);
</script>
</body>`

const server = http.createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(html)
    return
  }
  if (request.method === 'GET' && request.url === '/result') {
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    response.end(JSON.stringify(result))
    return
  }
  if (request.method === 'POST' && request.url === '/result') {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', chunk => { body += chunk; if (body.length > 4096) request.destroy() })
    request.on('end', () => {
      try {
        const value = JSON.parse(body)
        if (value.status === 'passed' || value.status === 'failed') result = value
        response.writeHead(204)
        response.end()
      } catch {
        response.writeHead(400)
        response.end('invalid JSON')
      }
    })
    return
  }
  response.writeHead(404)
  response.end('not found')
})

server.listen(port, host, () => process.stdout.write(`bridge E2E server listening on http://${host}:${port}\\n`))
