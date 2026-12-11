import http from 'node:http'

const host = '127.0.0.1'
const trustedPort = 43127
const untrustedPort = 43128
let result = { status: 'pending' }

const trustedHtml = `<!doctype html>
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
    if (event.detail && event.detail.type === 'host-ack') {
      report('passed', 'native-to-page acknowledgement received; untrusted origin was rejected');
    } else if (event.detail && event.detail.type === 'unexpected-untrusted-delivery') {
      report('failed', 'native accepted a message from an untrusted origin');
    }
  });
  window.geastack.postMessage({ type: 'page-ready' });
  setTimeout(() => {
    if (document.body.dataset.status !== 'passed' && document.body.dataset.status !== 'failed') {
      report('failed', 'timed out waiting for native acknowledgement');
    }
  }, 10000);
</script>
</body>`

const untrustedHtml = `<!doctype html>
<meta charset="utf-8">
<title>Untrusted origin probe</title>
<script>
  window.geastack.postMessage({ type: 'untrusted-origin-probe' });
  setTimeout(() => {
    window.location.replace('http://127.0.0.1:43127/');
  }, 750);
</script>`

const handleRequest = (request, response) => {
  if (request.method === 'GET' && request.url === '/' && request.socket.localPort === trustedPort) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(trustedHtml)
    return
  }
  if (request.method === 'GET' && request.url === '/untrusted' && request.socket.localPort === untrustedPort) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(untrustedHtml)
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
}

const trustedServer = http.createServer(handleRequest)
const untrustedServer = http.createServer(handleRequest)

trustedServer.listen(trustedPort, host, () => {
  process.stdout.write(`trusted bridge E2E server listening on http://${host}:${trustedPort}\\n`)
})
untrustedServer.listen(untrustedPort, host, () => {
  process.stdout.write(`untrusted bridge E2E server listening on http://${host}:${untrustedPort}\\n`)
})
