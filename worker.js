// Cloudflare Email Worker: route bank alerts -> Celebrare API with HMAC-SHA256 + timestamp replay guard.
export default {
  async email(message, env) {
    const raw = await new Response(message.raw).text();

    // Extract plain/HTML body after blank header separator if full RFC822 MIME was passed
    const headerSep = raw.search(/\r?\n\r?\n/);
    const bodyText = headerSep >= 0 ? raw.slice(headerSep).trim() : raw;

    const payload = JSON.stringify({
      from: message.from,
      to: message.to,
      subject: message.headers.get('subject') ?? '',
      emailDate: message.headers.get('date') ?? '',
      authResults: message.headers.get('authentication-results') ?? '',
      body: bodyText,
      simulated: false,
    });

    const timestamp = String(Date.now());
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.INBOUND_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const signedData = `${timestamp}.${payload}`;
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedData));
    const sig = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');

    const resp = await fetch(`${env.API_URL.replace(/\/$/, '')}/api/inbound-email`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-timestamp': timestamp,
        'x-signature': sig,
      },
      body: payload,
    });

    if (!resp.ok) {
      console.error(`Celebrare inbound webhook failed: ${resp.status} ${await resp.text()}`);
    }
  },
};
