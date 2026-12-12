import http from 'node:http'

const host = '127.0.0.1'
const trustedPort = 43127
const untrustedPort = 43128
let result = { status: 'pending', originVerified: false, navigationVerified: false, instances: { a: false, b: false } }

const reportScript = `
  const report = async (status, detail) => {
    try {
      await fetch('/result', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status, detail })
      });
    } catch (_) {}
  };
`

const trustedHtml = `<!doctype html>
<meta charset="utf-8">
<title>GeaWebView bridge E2E</title>
<body style="margin:0;background:red" data-status="pending">
<script>
${reportScript}
  window.addEventListener('geastack-message', (event) => {
    if (event.detail && event.detail.type === 'host-ack') {
      document.body.dataset.status = 'origin-verified';
      report('origin-verified', 'native-to-page acknowledgement received; untrusted origin was rejected');
    } else if (event.detail && event.detail.type === 'unexpected-untrusted-delivery') {
      document.body.dataset.status = 'failed';
      report('failed', 'native accepted a message from an untrusted origin');
    }
  });
  window.geastack.postMessage({ type: 'page-ready' });
  setTimeout(() => {
    if (document.body.dataset.status !== 'origin-verified' && document.body.dataset.status !== 'failed') {
      report('failed', 'timed out waiting for native acknowledgement');
    }
  }, 10000);
</script>
</body>`

const instanceHtml = (id) => `<!doctype html>
<meta charset="utf-8">
<title>WebView instance ${id}</title>
<body style="margin:0;background:red">
<script>
${reportScript}
  const id = '${id}';
  window.addEventListener('geastack-message', (event) => {
    const type = event.detail && event.detail.type;
    if (type === 'instance-ack-' + id) {
      report('instance-ack', id);
    } else if (type === 'navigation-verified' && id === 'a') {
      report('navigation-verified', 'back, forward, reload, stop, lifecycle callbacks and listener removal verified');
    } else if (type && (type.startsWith('instance-ack-') || type === 'instance-error')) {
      report('failed', 'WebView instance ' + id + ' received an unexpected message: ' + JSON.stringify(event.detail));
    }
  });
  window.geastack.postMessage({ type: 'instance-ready', id });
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
  if (request.method === 'GET' && request.url === '/instance-a' && request.socket.localPort === trustedPort) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(instanceHtml('a'))
    return
  }
  if (request.method === 'GET' && request.url === '/instance-b' && request.socket.localPort === trustedPort) {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(instanceHtml('b'))
    return
  }
  if (request.method === 'GET' && (request.url === '/navigation-one' || request.url === '/navigation-two') && request.socket.localPort === trustedPort) {
    const page = request.url === '/navigation-one' ? 'one' : 'two'
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    response.end(`<!doctype html><meta charset="utf-8"><title>Navigation ${page}</title><body style="margin:0;background:red">${page}</body>`)
    return
  }
  if (request.method === 'GET' && request.url === '/navigation-fail' && request.socket.localPort === trustedPort) {
    response.writeHead(302, { location: 'http://127.0.0.1:43129/unreachable', 'cache-control': 'no-store' })
    response.end()
    return
  }
  if (request.method === 'GET' && request.url === '/navigation-slow' && request.socket.localPort === trustedPort) {
    setTimeout(() => {
      if (response.destroyed) return
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      response.end('<!doctype html><title>Slow navigation</title><body>slow</body>')
    }, 10000)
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
        if (value.status === 'failed') {
          result = { ...result, status: 'failed', detail: value.detail || 'bridge test failed' }
        } else if (value.status === 'origin-verified') {
          result = { ...result, originVerified: true }
        } else if (value.status === 'instance-ack' && (value.detail === 'a' || value.detail === 'b')) {
          result = { ...result, instances: { ...result.instances, [value.detail]: true } }
        } else if (value.status === 'navigation-verified') {
          result = { ...result, navigationVerified: true, navigationDetail: value.detail }
        }
        if (result.status !== 'failed' && result.originVerified && result.instances.a && result.instances.b && result.navigationVerified) {
          result = { ...result, status: 'passed', detail: 'bidirectional messaging, origin isolation, two-WebView instance isolation, navigation lifecycle and browser controls verified' }
        }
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
