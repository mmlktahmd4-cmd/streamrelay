/** منفذ من صيغة نشر docker: «8080» أو «172.17.0.1:8095» أو «[::]:80» — المنفذ هو آخر جزء بعد «:». */
export function parsePortSpec(value, fallback = 80) {
  const last = String(value ?? '').trim().split(':').pop();
  const parsed = parseInt(last, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** منفذ النشر مربوط بعنوان داخلي (خلف عاكس) — إعداد يدوي مقصود لا يُعاد كتابته تلقائياً. */
export function isBoundPortSpec(value) {
  return String(value ?? '').trim().includes(':');
}

export function readHttpPort() {
  return parsePortSpec(process.env.STREAMRELAY_HTTP_PORT, 80);
}

export function buildPublicBaseUrl(host, httpPort = readHttpPort(), protocol = 'http') {
  const port = Number(httpPort) || 80;
  const defaultPort = protocol === 'https' ? 443 : 80;
  if (port === defaultPort) return `${protocol}://${host}`;
  return `${protocol}://${host}:${port}`;
}

/** يوحّد PUBLIC_BASE_URL مع STREAMRELAY_HTTP_PORT — مثال: :8080/login */
export function normalizeConfiguredBaseUrl(configured, host, httpPort = readHttpPort()) {
  const trimmed = configured?.trim();

  if (trimmed && !trimmed.includes('localhost') && !trimmed.includes('127.0.0.1')) {
    try {
      const url = new URL(trimmed);
      const protocol = url.protocol.replace(':', '') || 'http';
      const hostname = url.hostname || host;
      const explicitPort = url.port ? parseInt(url.port, 10) : null;
      // nginx اللوحة لا يخدم TLS: https بلا منفذ صريح = عاكس خارجي على 443، لا منفذ النشر الداخلي.
      const port = explicitPort || (protocol === 'https' ? 443 : httpPort);
      return buildPublicBaseUrl(hostname, port, protocol);
    } catch {
      /* fall through */
    }
  }

  return buildPublicBaseUrl(host, httpPort);
}
